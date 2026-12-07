const { pool } = require('../config/db');
const { getStudentAttendanceMetrics } = require('../utils/attendanceHelper');
const {
  detectActiveProvider,
  generateRoadmapWithLLM,
  reviseRoadmapWithLLM,
  askMentorWithLLM
} = require('../utils/llmService');

async function getStudentRow(userId) {
  const [rows] = await pool.execute(
    `SELECT s.*, DATE_FORMAT(s.official_enrollment_date, '%Y-%m-%d') as official_enrollment_date, u.full_name
     FROM Students s JOIN Users u ON s.user_id = u.id WHERE s.user_id = ?`,
    [userId]
  );
  if (rows.length === 0) {
    const err = new Error('Student record not found.');
    err.status = 404;
    throw err;
  }
  return rows[0];
}

function formatDateLocal(d) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(dateStr, daysOffset) {
  const base = dateStr ? new Date(dateStr + 'T00:00:00') : new Date();
  base.setDate(base.getDate() + daysOffset);
  return formatDateLocal(base);
}

// Helper: Collect verified student academic context from MySQL (never invents records)
async function buildAcademicContext(student) {
  const [subjects] = await pool.execute(`
    SELECT DISTINCT sub.id, sub.subject_code, sub.subject_name
    FROM Subjects sub
    LEFT JOIN TeachingAssignments ta ON ta.subject_id = sub.id AND ta.section_id = ?
    WHERE sub.semester_id = ? OR ta.section_id = ?
    ORDER BY sub.subject_code ASC
  `, [student.section_id, student.semester_id, student.section_id]);

  const [marks] = await pool.execute(`
    SELECT ass.subject_id, sub.subject_code, sub.subject_name, ass.exam_type, m.marks_obtained, ass.max_marks
    FROM Marks m
    JOIN Assessments ass ON m.assessment_id = ass.id
    JOIN Subjects sub ON ass.subject_id = sub.id
    WHERE m.student_id = ? AND m.status = 'published'
  `, [student.id]);

  const attMetrics = await getStudentAttendanceMetrics(student.id);

  const [upcomingExams] = await pool.execute(`
    SELECT DISTINCT sub.id as subject_id, sub.subject_code, sub.subject_name, syl.exam_name as exam_type,
           DATE_FORMAT(syl.exam_date, '%Y-%m-%d') as exam_date
    FROM SyllabusDocuments syl
    JOIN Subjects sub ON syl.subject_id = sub.id
    WHERE sub.semester_id = ? AND syl.exam_date IS NOT NULL AND syl.exam_date >= CURDATE()
    ORDER BY exam_date ASC
  `, [student.semester_id]);

  const [syllabusTopics] = await pool.execute(`
    SELECT st.id, st.subject_id, sub.subject_code, sub.subject_name, st.exam_type, st.unit_name, st.topic_title
    FROM SyllabusTopics st
    JOIN Subjects sub ON st.subject_id = sub.id
    WHERE sub.semester_id = ?
    ORDER BY sub.subject_code ASC, st.exam_type ASC, st.unit_name ASC
  `, [student.semester_id]);

  const [pendingAssignments] = await pool.execute(`
    SELECT act.id, act.subject_id, sub.subject_code, act.activity_type, act.title,
           DATE_FORMAT(act.deadline, '%Y-%m-%d') as deadline
    FROM Activities act
    JOIN Subjects sub ON act.subject_id = sub.id
    LEFT JOIN ActivitySubmissions s ON act.id = s.activity_id AND s.student_id = ?
    WHERE act.section_id = ? AND s.id IS NULL AND act.activity_type NOT IN ('Notes', 'Study Material') AND act.deadline >= NOW()
  `, [student.id, student.section_id]);

  const [previousRoadmaps] = await pool.execute(`
    SELECT title, category, status,
           (SELECT COUNT(*) FROM StudyTasks t WHERE t.goal_id = g.id AND t.status = 'completed') as completed_tasks,
           (SELECT COUNT(*) FROM StudyTasks t WHERE t.goal_id = g.id) as total_tasks
    FROM StudyGoals g
    WHERE g.student_id = ? AND g.is_roadmap = 1
    ORDER BY g.created_at DESC
    LIMIT 5
  `, [student.id]);

  return {
    assigned_subjects: subjects,
    published_mst_marks: marks,
    attendance_overview: attMetrics.overall,
    subject_attendance: attMetrics.subjects.filter(s => s.total_conducted > 0),
    upcoming_exams: upcomingExams,
    available_syllabus_topics: syllabusTopics,
    pending_assignments: pendingAssignments,
    previous_roadmaps: previousRoadmaps
  };
}

// =====================================================================
// 1. AI PROVIDER STATUS (Never exposes keys)
// =====================================================================
async function getAiStatus(req, res) {
  const status = await detectActiveProvider();
  return res.json({ success: true, ai: status });
}

// =====================================================================
// 2. STUDY PLANNER OVERVIEW (Roadmaps, Phases, Goals, Tasks, Progress)
// =====================================================================
async function getPlannerOverview(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const aiStatus = await detectActiveProvider();

    const [goals] = await pool.execute(`
      SELECT g.*, DATE_FORMAT(g.target_date, '%Y-%m-%d') as target_date, sub.subject_code, sub.subject_name
      FROM StudyGoals g
      LEFT JOIN Subjects sub ON g.subject_id = sub.id
      WHERE g.student_id = ?
      ORDER BY FIELD(g.status, 'active', 'paused', 'completed'), g.is_roadmap DESC, g.created_at DESC
    `, [student.id]);

    const [phases] = await pool.execute(`
      SELECT rp.*
      FROM RoadmapPhases rp
      JOIN StudyGoals g ON rp.goal_id = g.id
      WHERE g.student_id = ?
      ORDER BY rp.goal_id ASC, rp.phase_number ASC
    `, [student.id]);

    const [tasks] = await pool.execute(`
      SELECT t.*, DATE_FORMAT(t.scheduled_date, '%Y-%m-%d') as scheduled_date,
             sub.subject_code, sub.subject_name, st.unit_name, st.exam_type as syllabus_exam_type
      FROM StudyTasks t
      LEFT JOIN Subjects sub ON t.subject_id = sub.id
      LEFT JOIN SyllabusTopics st ON t.syllabus_topic_id = st.id
      WHERE t.student_id = ?
      ORDER BY FIELD(t.status, 'pending', 'completed'), t.day_number ASC, t.scheduled_date ASC, t.scheduled_time ASC, t.id ASC
    `, [student.id]);

    const [syllabusTopics] = await pool.execute(`
      SELECT st.*, sub.subject_code, sub.subject_name,
             EXISTS(SELECT 1 FROM StudyTasks t WHERE t.student_id = ? AND t.syllabus_topic_id = st.id AND t.status = 'completed') as is_topic_completed,
             EXISTS(SELECT 1 FROM StudyTasks t WHERE t.student_id = ? AND t.syllabus_topic_id = st.id) as is_in_planner
      FROM SyllabusTopics st
      JOIN Subjects sub ON st.subject_id = sub.id
      WHERE sub.semester_id = ?
      ORDER BY sub.subject_code ASC, st.exam_type ASC, st.unit_name ASC, st.id ASC
    `, [student.id, student.id, student.semester_id]);

    const [subjects] = await pool.execute(`
      SELECT DISTINCT sub.id, sub.subject_code, sub.subject_name
      FROM Subjects sub
      LEFT JOIN TeachingAssignments ta ON ta.subject_id = sub.id AND ta.section_id = ?
      WHERE sub.semester_id = ? OR ta.section_id = ?
      ORDER BY sub.subject_code ASC
    `, [student.section_id, student.semester_id, student.section_id]);

    const [sessions] = await pool.execute(`
      SELECT ss.*, DATE_FORMAT(ss.session_date, '%Y-%m-%d') as session_date, sub.subject_code, sub.subject_name
      FROM StudySessions ss
      LEFT JOIN Subjects sub ON ss.subject_id = sub.id
      WHERE ss.student_id = ?
      ORDER BY ss.ended_at DESC
      LIMIT 50
    `, [student.id]);

    // Assemble structured roadmaps with phases and tasks
    const tasksByGoal = {};
    tasks.forEach(t => {
      if (t.goal_id) {
        if (!tasksByGoal[t.goal_id]) tasksByGoal[t.goal_id] = [];
        tasksByGoal[t.goal_id].push(t);
      }
    });

    const phasesByGoal = {};
    phases.forEach(p => {
      if (!phasesByGoal[p.goal_id]) phasesByGoal[p.goal_id] = [];
      const phaseTasks = (tasksByGoal[p.goal_id] || []).filter(t => t.phase_id === p.id);
      const pDone = phaseTasks.filter(t => t.status === 'completed').length;
      phasesByGoal[p.goal_id].push({
        ...p,
        tasks: phaseTasks,
        completed_count: pDone,
        total_count: phaseTasks.length,
        progress_pct: phaseTasks.length > 0 ? Math.round((pDone / phaseTasks.length) * 100) : 0
      });
    });

    const enrichedGoals = goals.map(g => {
      const gTasks = tasksByGoal[g.id] || [];
      const done = gTasks.filter(t => t.status === 'completed').length;
      const gPhases = phasesByGoal[g.id] || [];
      const completedPhases = gPhases.filter(p => p.total_count > 0 && p.completed_count === p.total_count).length;
      return {
        ...g,
        phases: gPhases,
        tasks: gTasks,
        completed_tasks: done,
        total_tasks: gTasks.length,
        completed_phases: completedPhases,
        total_phases: gPhases.length,
        progress_pct: gTasks.length > 0 ? Math.round((done / gTasks.length) * 100) : (g.status === 'completed' ? 100 : 0)
      };
    });

    // Progress metrics
    const today = new Date();
    const todayStr = formatDateLocal(today);
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const yesterdayStr = formatDateLocal(yesterday);
    const weekStart = new Date(today);
    weekStart.setDate(today.getDate() - 6);
    const weekStartStr = formatDateLocal(weekStart);

    const [dailyTotals] = await pool.execute(`
      SELECT DATE_FORMAT(session_date, '%Y-%m-%d') as d, SUM(actual_minutes) as total_mins
      FROM StudySessions
      WHERE student_id = ?
      GROUP BY session_date
      ORDER BY session_date DESC
    `, [student.id]);

    const minsByDate = {};
    dailyTotals.forEach(r => { minsByDate[r.d] = parseInt(r.total_mins || 0, 10); });

    const todayMinutes = minsByDate[todayStr] || 0;
    const yesterdayMinutes = minsByDate[yesterdayStr] || 0;

    const weeklyChart = [];
    let weeklyMinutes = 0;
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const dStr = formatDateLocal(d);
      const mins = minsByDate[dStr] || 0;
      weeklyMinutes += mins;
      weeklyChart.push({
        date: dStr,
        label: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
        hours: parseFloat((mins / 60).toFixed(2)),
        minutes: mins
      });
    }

    let streakDays = 0;
    const checkDate = new Date(today);
    if (!minsByDate[todayStr] && minsByDate[yesterdayStr]) checkDate.setDate(checkDate.getDate() - 1);
    while (true) {
      const key = formatDateLocal(checkDate);
      if (minsByDate[key] && minsByDate[key] > 0) {
        streakDays++;
        checkDate.setDate(checkDate.getDate() - 1);
      } else {
        break;
      }
    }

    const todayTasks = tasks.filter(t => t.scheduled_date === todayStr);
    const todayCompleted = todayTasks.filter(t => t.status === 'completed').length;
    const dailyCompletionPct = todayTasks.length > 0 ? Math.round((todayCompleted / todayTasks.length) * 100) : 0;

    const weekTasks = tasks.filter(t => t.scheduled_date >= weekStartStr && t.scheduled_date <= todayStr);
    const weekCompleted = weekTasks.filter(t => t.status === 'completed').length;
    const weeklyCompletionPct = weekTasks.length > 0 ? Math.round((weekCompleted / weekTasks.length) * 100) : 0;

    return res.json({
      success: true,
      data: {
        aiStatus,
        goals: enrichedGoals,
        tasks,
        syllabusTopics,
        subjects,
        sessions,
        progress: {
          todayMinutes,
          todayHours: parseFloat((todayMinutes / 60).toFixed(2)),
          yesterdayMinutes,
          yesterdayHours: parseFloat((yesterdayMinutes / 60).toFixed(2)),
          weeklyMinutes,
          weeklyHours: parseFloat((weeklyMinutes / 60).toFixed(2)),
          streakDays,
          totalCompletedTasks: tasks.filter(t => t.status === 'completed').length,
          totalPendingTasks: tasks.filter(t => t.status === 'pending').length,
          missedTasksCount: tasks.filter(t => t.status === 'pending' && t.scheduled_date < todayStr).length,
          dailyCompletionPct,
          weeklyCompletionPct,
          weeklyChart
        }
      }
    });
  } catch (error) {
    console.error('Planner Overview Error:', error);
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

// =====================================================================
// 3. AI PERSONALIZED ROADMAP GENERATION, ACCEPTANCE & REVISION
// =====================================================================
async function generateRoadmap(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const {
      title, description, category, custom_category, knowledge_level,
      duration_days, target_date, daily_study_hours, specific_requirements,
      include_academic_context
    } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Please enter your learning goal title.' });
    }

    const finalCategory = (category === 'Other' && custom_category && custom_category.trim())
      ? custom_category.trim()
      : (category || 'Custom');

    let computedDays = duration_days ? parseInt(duration_days, 10) : null;
    if (!computedDays && target_date) {
      const diffMs = new Date(target_date + 'T00:00:00') - new Date(formatDateLocal(new Date()) + 'T00:00:00');
      computedDays = Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)) + 1);
    }
    if (!computedDays) computedDays = 14;

    const finalTargetDate = target_date || addDays(formatDateLocal(new Date()), computedDays - 1);
    const dailyHours = Math.max(0.5, parseFloat(daily_study_hours || 2));

    const academicContext = include_academic_context === false
      ? { note: 'Personal learning goal focused independently of academic subjects.' }
      : await buildAcademicContext(student);

    const goalInput = {
      title: title.trim(),
      description: description ? description.trim() : '',
      category: finalCategory,
      knowledge_level: knowledge_level || 'Beginner',
      duration_days: computedDays,
      target_date: finalTargetDate,
      daily_study_hours: dailyHours,
      specific_requirements: specific_requirements ? specific_requirements.trim() : ''
    };

    const llmResult = await generateRoadmapWithLLM({ goalInput, academicContext });

    return res.json({
      success: true,
      goalInput,
      roadmap: llmResult
    });
  } catch (error) {
    console.error('Generate Roadmap Error:', error);
    return res.status(error.status || 500).json({
      success: false,
      code: error.code || 'ROADMAP_ERROR',
      message: error.message
    });
  }
}

// Accept & Save Complete AI Learning Roadmap to MySQL
async function acceptRoadmap(req, res) {
  const connection = await pool.getConnection();
  try {
    const student = await getStudentRow(req.user.id);
    const { goalInput, roadmap, start_date } = req.body;

    if (!goalInput || !goalInput.title || !roadmap || !Array.isArray(roadmap.phases)) {
      return res.status(400).json({ success: false, message: 'Complete roadmap data is required to save.' });
    }

    const baseDate = start_date || formatDateLocal(new Date());
    const durationDays = parseInt(goalInput.duration_days || 14, 10);
    const targetDate = goalInput.target_date || addDays(baseDate, Math.max(0, durationDays - 1));

    await connection.beginTransaction();

    const [goalRes] = await connection.execute(`
      INSERT INTO StudyGoals (
        student_id, goal_type, category, subject_id, title, description,
        knowledge_level, duration_days, daily_study_hours, specific_requirements,
        ai_summary, is_roadmap, target_hours, target_date, priority, status
      )
      VALUES (?, 'weekly', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'High', 'active')
    `, [
      student.id,
      goalInput.category || 'Custom',
      goalInput.subject_id || null,
      goalInput.title.trim(),
      goalInput.description || null,
      goalInput.knowledge_level || 'Beginner',
      durationDays,
      parseFloat(goalInput.daily_study_hours || 2),
      goalInput.specific_requirements || null,
      [roadmap.goal_summary, roadmap.deadline_assessment].filter(Boolean).join(' '),
      parseFloat(goalInput.daily_study_hours || 2) * durationDays,
      targetDate
    ]);
    const goalId = goalRes.insertId;

    for (const phase of roadmap.phases) {
      const [phaseRes] = await connection.execute(`
        INSERT INTO RoadmapPhases (goal_id, phase_number, title, description, milestone_summary, estimated_hours)
        VALUES (?, ?, ?, ?, ?, ?)
      `, [
        goalId,
        parseInt(phase.phase_number || 1, 10),
        String(phase.title || 'Learning Phase').slice(0, 200),
        phase.description || null,
        phase.milestone_summary ? String(phase.milestone_summary).slice(0, 255) : null,
        parseFloat(phase.estimated_hours || 0)
      ]);
      const phaseId = phaseRes.insertId;

      if (Array.isArray(phase.tasks)) {
        for (const t of phase.tasks) {
          const dayNum = Math.max(1, parseInt(t.day_number || 1, 10));
          const schedDate = addDays(baseDate, dayNum - 1);
          await connection.execute(`
            INSERT INTO StudyTasks (
              student_id, goal_id, phase_id, subject_id, category, title, notes,
              day_number, task_type, importance_level, why_included,
              scheduled_date, planned_duration_minutes, status, is_ai_suggested
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1)
          `, [
            student.id,
            goalId,
            phaseId,
            goalInput.subject_id || null,
            goalInput.category || 'Custom',
            String(t.title || 'Study Task').slice(0, 255),
            t.notes || null,
            dayNum,
            t.task_type || 'Concept',
            t.importance_level || 'Core',
            t.why_included || null,
            schedDate,
            Math.max(10, parseInt(t.duration_minutes || 45, 10))
          ]);
        }
      }
    }

    await connection.commit();
    return res.status(201).json({
      success: true,
      message: 'Learning roadmap saved and activated!',
      goal_id: goalId
    });
  } catch (error) {
    await connection.rollback();
    console.error('Accept Roadmap Error:', error);
    return res.status(error.status || 500).json({ success: false, message: error.message });
  } finally {
    connection.release();
  }
}

// Revise an existing Roadmap using AI (preserves completed tasks, updates pending schedule)
async function reviseRoadmap(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const { goal_id } = req.params;
    const { daily_study_hours, duration_days, target_date, revision_reason, apply_immediately } = req.body;

    const [goalRows] = await pool.execute('SELECT * FROM StudyGoals WHERE id = ? AND student_id = ?', [goal_id, student.id]);
    if (goalRows.length === 0) return res.status(404).json({ success: false, message: 'Learning goal not found.' });
    const goal = goalRows[0];

    const [tasks] = await pool.execute(
      'SELECT * FROM StudyTasks WHERE goal_id = ? AND student_id = ? ORDER BY day_number ASC, id ASC',
      [goal_id, student.id]
    );
    const completedTasks = tasks.filter(t => t.status === 'completed');
    const pendingTasks = tasks.filter(t => t.status === 'pending');

    const updatedGoalContext = {
      ...goal,
      daily_study_hours: daily_study_hours ? parseFloat(daily_study_hours) : parseFloat(goal.daily_study_hours || 2),
      duration_days: duration_days ? parseInt(duration_days, 10) : (goal.duration_days || 14),
      target_date: target_date || (goal.target_date ? formatDateLocal(new Date(goal.target_date)) : null)
    };

    const academicContext = await buildAcademicContext(student);
    const revised = await reviseRoadmapWithLLM({
      goal: updatedGoalContext,
      completedTasks: completedTasks.map(t => ({ title: t.title, day_number: t.day_number, task_type: t.task_type })),
      pendingTasks: pendingTasks.map(t => ({ title: t.title, day_number: t.day_number, task_type: t.task_type, duration_minutes: t.planned_duration_minutes })),
      revisionReason: revision_reason,
      academicContext
    });

    if (apply_immediately && Array.isArray(revised.phases)) {
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const baseDate = formatDateLocal(new Date());

        await connection.execute(`
          UPDATE StudyGoals
          SET daily_study_hours = ?, duration_days = ?, target_date = COALESCE(?, target_date), ai_summary = ?
          WHERE id = ? AND student_id = ?
        `, [
          updatedGoalContext.daily_study_hours,
          updatedGoalContext.duration_days,
          updatedGoalContext.target_date,
          [revised.goal_summary, revised.deadline_assessment].filter(Boolean).join(' '),
          goal_id,
          student.id
        ]);

        // Delete ONLY pending tasks; preserve completed tasks & history
        await connection.execute('DELETE FROM StudyTasks WHERE goal_id = ? AND student_id = ? AND status = "pending"', [goal_id, student.id]);

        // Clean up empty phases (phases with no completed tasks)
        await connection.execute(`
          DELETE FROM RoadmapPhases WHERE goal_id = ? AND id NOT IN (
            SELECT DISTINCT phase_id FROM StudyTasks WHERE goal_id = ? AND phase_id IS NOT NULL
          )
        `, [goal_id, goal_id]);

        const [maxPhaseRow] = await connection.execute('SELECT COALESCE(MAX(phase_number), 0) as mp FROM RoadmapPhases WHERE goal_id = ?', [goal_id]);
        let nextPhaseNum = parseInt(maxPhaseRow[0].mp || 0, 10) + 1;

        for (const phase of revised.phases) {
          const [pRes] = await connection.execute(`
            INSERT INTO RoadmapPhases (goal_id, phase_number, title, description, milestone_summary, estimated_hours)
            VALUES (?, ?, ?, ?, ?, ?)
          `, [
            goal_id,
            nextPhaseNum++,
            String(phase.title || 'Revised Phase').slice(0, 200),
            phase.description || null,
            phase.milestone_summary ? String(phase.milestone_summary).slice(0, 255) : null,
            parseFloat(phase.estimated_hours || 0)
          ]);

          if (Array.isArray(phase.tasks)) {
            for (const t of phase.tasks) {
              const dayNum = Math.max(1, parseInt(t.day_number || 1, 10));
              await connection.execute(`
                INSERT INTO StudyTasks (
                  student_id, goal_id, phase_id, subject_id, category, title, notes,
                  day_number, task_type, importance_level, why_included,
                  scheduled_date, planned_duration_minutes, status, is_ai_suggested
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1)
              `, [
                student.id, goal_id, pRes.insertId, goal.subject_id, goal.category,
                String(t.title || 'Revised Task').slice(0, 255), t.notes || null,
                dayNum, t.task_type || 'Concept', t.importance_level || 'Core',
                t.why_included || null, addDays(baseDate, dayNum - 1),
                Math.max(10, parseInt(t.duration_minutes || 45, 10))
              ]);
            }
          }
        }
        await connection.commit();
      } catch (txErr) {
        await connection.rollback();
        throw txErr;
      } finally {
        connection.release();
      }
    }

    return res.json({
      success: true,
      revised,
      applied: Boolean(apply_immediately)
    });
  } catch (error) {
    console.error('Revise Roadmap Error:', error);
    return res.status(error.status || 500).json({
      success: false,
      code: error.code || 'REVISE_ERROR',
      message: error.message
    });
  }
}

// =====================================================================
// 4. IN-GOAL AI LEARNING MENTOR (Contextual Help, Quizzes, Examples)
// =====================================================================
async function getMentorChats(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const { goal_id } = req.params;

    const [chats] = await pool.execute(
      `SELECT * FROM RoadmapMentorChats WHERE student_id = ? AND goal_id = ? ORDER BY created_at ASC LIMIT 40`,
      [student.id, goal_id]
    );
    return res.json({ success: true, chats });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function askGoalMentor(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const { goal_id } = req.params;
    const { task_id, prompt_type, message } = req.body;

    const [goalRows] = await pool.execute('SELECT * FROM StudyGoals WHERE id = ? AND student_id = ?', [goal_id, student.id]);
    if (goalRows.length === 0) return res.status(404).json({ success: false, message: 'Goal not found.' });
    const goal = goalRows[0];

    let task = null;
    if (task_id) {
      const [tRows] = await pool.execute('SELECT * FROM StudyTasks WHERE id = ? AND student_id = ?', [task_id, student.id]);
      if (tRows.length > 0) task = tRows[0];
    }

    const presetPrompts = {
      explain_simple: `Explain this topic in simple, beginner-friendly language: ${task ? task.title : goal.title}`,
      examples: `Give me 2-3 clear, real-world examples of this concept: ${task ? task.title : goal.title}`,
      prerequisites: `What prerequisites should I learn before starting this topic: ${task ? task.title : goal.title}?`,
      practice_questions: `Give me 5 practice questions (ranging from easy to medium) for: ${task ? task.title : goal.title}`,
      quiz: `Create a short 4-question multiple-choice quiz to test my understanding of: ${task ? task.title : goal.title}. Include an answer key at the bottom.`,
      mini_project: `Suggest a practical mini-project or hands-on coding/application exercise related to: ${task ? task.title : goal.title}`,
      reschedule_missed: `I could not complete today's task (${task ? task.title : goal.title}). How should I catch up and reschedule my plan realistically?`,
      explain_differently: `I am struggling with this concept (${task ? task.title : goal.title}). Please explain it differently using a simple analogy and step-by-step breakdown.`
    };

    const userMessage = (message && message.trim()) || presetPrompts[prompt_type] || `Help me with ${goal.title}`;

    const [recentHistory] = await pool.execute(
      `SELECT user_message, assistant_reply FROM RoadmapMentorChats WHERE student_id = ? AND goal_id = ? ORDER BY created_at DESC LIMIT 6`,
      [student.id, goal_id]
    );

    const academicContext = await buildAcademicContext(student);
    const reply = await askMentorWithLLM({
      goal: {
        title: goal.title,
        description: goal.description,
        category: goal.category,
        knowledge_level: goal.knowledge_level
      },
      task: task ? { title: task.title, task_type: task.task_type, notes: task.notes, why_included: task.why_included } : null,
      recentHistory: recentHistory.reverse(),
      academicContext,
      promptType: prompt_type || 'custom',
      userMessage
    });

    await pool.execute(`
      INSERT INTO RoadmapMentorChats (student_id, goal_id, task_id, prompt_type, user_message, assistant_reply)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [student.id, goal_id, task ? task.id : null, prompt_type || 'custom', userMessage, reply]);

    return res.json({
      success: true,
      user_message: userMessage,
      reply
    });
  } catch (error) {
    console.error('Goal Mentor Error:', error);
    return res.status(error.status || 500).json({
      success: false,
      code: error.code || 'MENTOR_ERROR',
      message: error.message
    });
  }
}

// =====================================================================
// 5. GOALS, TASKS, RESCHEDULING & TIMER SESSIONS CRUD
// =====================================================================
async function createGoal(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const {
      goal_type, category, custom_category, subject_id, title, description,
      knowledge_level, duration_days, daily_study_hours, target_hours, target_date,
      priority, specific_requirements
    } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Goal title is required.' });
    }

    const finalCategory = (category === 'Other' && custom_category && custom_category.trim())
      ? custom_category.trim()
      : (category || 'Custom');

    const [result] = await pool.execute(`
      INSERT INTO StudyGoals (
        student_id, goal_type, category, subject_id, title, description,
        knowledge_level, duration_days, daily_study_hours, specific_requirements,
        target_hours, target_date, priority, status, is_roadmap
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1)
    `, [
      student.id,
      goal_type || 'daily',
      finalCategory,
      subject_id || null,
      title.trim(),
      description ? description.trim() : null,
      knowledge_level || 'Beginner',
      duration_days ? parseInt(duration_days, 10) : null,
      daily_study_hours ? parseFloat(daily_study_hours) : 2.0,
      specific_requirements ? specific_requirements.trim() : null,
      target_hours ? parseFloat(target_hours) : 2.0,
      target_date || null,
      priority || 'Medium'
    ]);

    return res.status(201).json({ success: true, message: 'Learning goal created.', id: result.insertId });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function updateGoal(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const { id } = req.params;
    const { status, title, description, target_hours, target_date, duration_days, daily_study_hours, priority } = req.body;

    const [existing] = await pool.execute('SELECT id FROM StudyGoals WHERE id = ? AND student_id = ?', [id, student.id]);
    if (existing.length === 0) return res.status(404).json({ success: false, message: 'Goal not found.' });

    await pool.execute(`
      UPDATE StudyGoals
      SET status = COALESCE(?, status),
          title = COALESCE(?, title),
          description = COALESCE(?, description),
          target_hours = COALESCE(?, target_hours),
          target_date = COALESCE(?, target_date),
          duration_days = COALESCE(?, duration_days),
          daily_study_hours = COALESCE(?, daily_study_hours),
          priority = COALESCE(?, priority)
      WHERE id = ? AND student_id = ?
    `, [
      status || null,
      title ? title.trim() : null,
      description !== undefined ? description : null,
      target_hours || null,
      target_date || null,
      duration_days || null,
      daily_study_hours || null,
      priority || null,
      id,
      student.id
    ]);

    return res.json({ success: true, message: 'Learning goal updated.' });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function deleteGoal(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const { id } = req.params;
    await pool.execute('DELETE FROM StudyTasks WHERE goal_id = ? AND student_id = ?', [id, student.id]);
    await pool.execute('DELETE FROM StudyGoals WHERE id = ? AND student_id = ?', [id, student.id]);
    return res.json({ success: true, message: 'Learning goal removed.' });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function createTask(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const {
      goal_id, phase_id, subject_id, syllabus_topic_id, category,
      title, notes, day_number, task_type, importance_level, why_included,
      scheduled_date, scheduled_time, planned_duration_minutes, is_ai_suggested
    } = req.body;

    if (!title || !title.trim() || !scheduled_date) {
      return res.status(400).json({ success: false, message: 'Task title and scheduled date are required.' });
    }

    // If goal_id is provided without phase_id, ensure goal belongs to student (and create default phase if goal has phases)
    let resolvedPhaseId = phase_id || null;
    if (goal_id && !resolvedPhaseId) {
      const [gPhases] = await pool.execute('SELECT id FROM RoadmapPhases WHERE goal_id = ? ORDER BY phase_number ASC LIMIT 1', [goal_id]);
      if (gPhases.length > 0) resolvedPhaseId = gPhases[0].id;
    }

    const [result] = await pool.execute(`
      INSERT INTO StudyTasks (
        student_id, goal_id, phase_id, subject_id, syllabus_topic_id, category,
        title, notes, day_number, task_type, importance_level, why_included,
        scheduled_date, scheduled_time, planned_duration_minutes, is_ai_suggested
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      student.id,
      goal_id || null,
      resolvedPhaseId,
      subject_id || null,
      syllabus_topic_id || null,
      category || 'Academic Subject',
      title.trim(),
      notes ? notes.trim() : null,
      day_number ? parseInt(day_number, 10) : null,
      task_type || 'Concept',
      importance_level || 'Core',
      why_included || null,
      scheduled_date,
      scheduled_time || null,
      planned_duration_minutes ? parseInt(planned_duration_minutes, 10) : 45,
      is_ai_suggested ? 1 : 0
    ]);

    return res.status(201).json({ success: true, message: 'Study task added.', id: result.insertId });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function updateTask(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const { id } = req.params;
    const { status, scheduled_date, scheduled_time, planned_duration_minutes, title, notes } = req.body;

    const [existing] = await pool.execute('SELECT * FROM StudyTasks WHERE id = ? AND student_id = ?', [id, student.id]);
    if (existing.length === 0) return res.status(404).json({ success: false, message: 'Task not found.' });

    const completedAt = status === 'completed' ? new Date() : (status === 'pending' ? null : existing[0].completed_at);

    await pool.execute(`
      UPDATE StudyTasks
      SET status = COALESCE(?, status),
          scheduled_date = COALESCE(?, scheduled_date),
          scheduled_time = ?,
          planned_duration_minutes = COALESCE(?, planned_duration_minutes),
          title = COALESCE(?, title),
          notes = ?,
          completed_at = ?
      WHERE id = ? AND student_id = ?
    `, [
      status || null,
      scheduled_date || null,
      scheduled_time !== undefined ? (scheduled_time || null) : existing[0].scheduled_time,
      planned_duration_minutes ? parseInt(planned_duration_minutes, 10) : null,
      title ? title.trim() : null,
      notes !== undefined ? (notes || null) : existing[0].notes,
      completedAt,
      id,
      student.id
    ]);

    // Auto-complete goal if all its roadmap tasks are now completed
    if (existing[0].goal_id) {
      const [counts] = await pool.execute(
        'SELECT COUNT(*) as total, SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) as done FROM StudyTasks WHERE goal_id = ?',
        [existing[0].goal_id]
      );
      if (counts[0].total > 0 && parseInt(counts[0].done, 10) === parseInt(counts[0].total, 10)) {
        await pool.execute('UPDATE StudyGoals SET status = "completed" WHERE id = ? AND status = "active"', [existing[0].goal_id]);
      } else if (status === 'pending') {
        await pool.execute('UPDATE StudyGoals SET status = "active" WHERE id = ? AND status = "completed"', [existing[0].goal_id]);
      }
    }

    return res.json({ success: true, message: 'Study task updated.' });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function deleteTask(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const { id } = req.params;
    await pool.execute('DELETE FROM StudyTasks WHERE id = ? AND student_id = ?', [id, student.id]);
    return res.json({ success: true, message: 'Study task deleted.' });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

// Reschedule all incomplete past tasks forward starting today
async function rescheduleMissedTasks(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const { goal_id, daily_hours } = req.body;
    const todayStr = formatDateLocal(new Date());

    let sql = 'SELECT * FROM StudyTasks WHERE student_id = ? AND status = "pending" AND scheduled_date < ?';
    const params = [student.id, todayStr];
    if (goal_id) {
      sql += ' AND goal_id = ?';
      params.push(goal_id);
    }
    sql += ' ORDER BY scheduled_date ASC, id ASC';

    const [missed] = await pool.execute(sql, params);
    if (missed.length === 0) {
      return res.json({ success: true, rescheduledCount: 0, message: 'No overdue missed tasks found.' });
    }

    const dailyCapMins = Math.max(45, Math.round(parseFloat(daily_hours || 2.5) * 60));
    let dayOffset = 0;
    let usedMins = 0;

    for (const t of missed) {
      const dur = parseInt(t.planned_duration_minutes || 45, 10);
      if (usedMins + dur > dailyCapMins) {
        dayOffset++;
        usedMins = 0;
      }
      const targetDate = addDays(todayStr, dayOffset);
      usedMins += dur;
      await pool.execute('UPDATE StudyTasks SET scheduled_date = ? WHERE id = ? AND student_id = ?', [targetDate, t.id, student.id]);
    }

    return res.json({
      success: true,
      rescheduledCount: missed.length,
      message: `Rescheduled ${missed.length} incomplete task(s) across upcoming days starting today.`
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function logStudySession(req, res) {
  try {
    const student = await getStudentRow(req.user.id);
    const { task_id, subject_id, topic_title, planned_minutes, actual_minutes, notes, mark_completed } = req.body;

    const actualMins = parseInt(actual_minutes || 0, 10);
    if (isNaN(actualMins) || actualMins <= 0) {
      return res.status(400).json({ success: false, message: 'Actual study duration must be at least 1 minute.' });
    }

    const todayStr = formatDateLocal(new Date());
    let resolvedSubjectId = subject_id || null;
    let resolvedTopic = topic_title || null;
    let goalId = null;

    if (task_id) {
      const [taskRows] = await pool.execute('SELECT * FROM StudyTasks WHERE id = ? AND student_id = ?', [task_id, student.id]);
      if (taskRows.length > 0) {
        resolvedSubjectId = resolvedSubjectId || taskRows[0].subject_id;
        resolvedTopic = resolvedTopic || taskRows[0].title;
        goalId = taskRows[0].goal_id;

        await pool.execute(`
          UPDATE StudyTasks
          SET actual_duration_minutes = actual_duration_minutes + ?,
              status = CASE WHEN ? = 1 THEN 'completed' ELSE status END,
              completed_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE completed_at END
          WHERE id = ? AND student_id = ?
        `, [actualMins, mark_completed ? 1 : 0, mark_completed ? 1 : 0, task_id, student.id]);

        if (mark_completed && goalId) {
          const [counts] = await pool.execute(
            'SELECT COUNT(*) as total, SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) as done FROM StudyTasks WHERE goal_id = ?',
            [goalId]
          );
          if (counts[0].total > 0 && parseInt(counts[0].done, 10) === parseInt(counts[0].total, 10)) {
            await pool.execute('UPDATE StudyGoals SET status = "completed" WHERE id = ? AND status = "active"', [goalId]);
          }
        }
      }
    }

    await pool.execute(`
      INSERT INTO StudySessions (student_id, task_id, subject_id, topic_title, planned_minutes, actual_minutes, session_date, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      student.id,
      task_id || null,
      resolvedSubjectId,
      resolvedTopic || 'Focused Self-Study',
      parseInt(planned_minutes || actualMins, 10),
      actualMins,
      todayStr,
      notes || null
    ]);

    return res.status(201).json({
      success: true,
      message: `Recorded ${actualMins} minute(s) of focused study.`
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

module.exports = {
  getAiStatus,
  getPlannerOverview,
  generateRoadmap,
  acceptRoadmap,
  reviseRoadmap,
  getMentorChats,
  askGoalMentor,
  createGoal,
  updateGoal,
  deleteGoal,
  createTask,
  updateTask,
  deleteTask,
  rescheduleMissedTasks,
  logStudySession
};
