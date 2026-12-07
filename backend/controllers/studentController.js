const { pool } = require('../config/db');
const { getStudentAttendanceMetrics, getSingleSubjectAttendance } = require('../utils/attendanceHelper');

// Helper to get Student record for authenticated user
async function getStudentRecord(userId) {
  const [rows] = await pool.execute(`
    SELECT s.*, DATE_FORMAT(s.official_enrollment_date, '%Y-%m-%d') as official_enrollment_date,
           u.full_name, u.email, u.phone,
           sec.section_name, sem.semester_number, sem.semester_name,
           sess.session_name
    FROM Students s
    JOIN Users u ON s.user_id = u.id
    JOIN Sections sec ON s.section_id = sec.id
    JOIN Semesters sem ON s.semester_id = sem.id
    JOIN AcademicSessions sess ON s.academic_session_id = sess.id
    WHERE s.user_id = ?
  `, [userId]);

  if (rows.length === 0) {
    throw new Error('Student record not found.');
  }
  return rows[0];
}

// Helper to get student's assigned subjects (Class -> Section -> Subjects -> Teachers)
async function getStudentAssignedSubjectsList(student) {
  const [subjects] = await pool.execute(`
    SELECT DISTINCT sub.id as subject_id, sub.subject_code, sub.subject_name,
           t.id as teacher_id, t.faculty_id, t.department,
           tu.full_name as teacher_name, tu.email as teacher_email
    FROM Subjects sub
    LEFT JOIN TeachingAssignments ta ON ta.subject_id = sub.id AND ta.section_id = ? AND ta.academic_session_id = ?
    LEFT JOIN Teachers t ON ta.teacher_id = t.id
    LEFT JOIN Users tu ON t.user_id = tu.id
    WHERE sub.semester_id = ? OR ta.section_id = ?
    ORDER BY sub.subject_code ASC
  `, [student.section_id, student.academic_session_id, student.semester_id, student.section_id]);

  return subjects;
}

// 1. Student Dashboard Stats & Overview
async function getStudentDashboard(req, res) {
  try {
    const student = await getStudentRecord(req.user.id);
    const studentId = student.id;

    // Overall Attendance using official_enrollment_date & conducted-only sessions
    const attMetrics = await getStudentAttendanceMetrics(studentId);
    const { totalConducted, totalPresent, overallPercentage: overallAttendance, displayPercentage } = {
      totalConducted: attMetrics.overall.totalConducted,
      totalPresent: attMetrics.overall.totalPresent,
      overallPercentage: attMetrics.overall.percentage,
      displayPercentage: attMetrics.overall.displayPercentage
    };

    // Assigned Subjects with Teachers
    const assignedSubjects = await getStudentAssignedSubjectsList(student);

    // Pending Assignments count
    const [pendingRows] = await pool.execute(`
      SELECT COUNT(act.id) as pending_count
      FROM Activities act
      LEFT JOIN ActivitySubmissions sub ON act.id = sub.activity_id AND sub.student_id = ?
      WHERE act.section_id = ? AND sub.id IS NULL AND act.activity_type NOT IN ('Notes', 'Study Material') AND act.deadline >= NOW()
    `, [studentId, student.section_id]);

    // Published MST Marks Summary
    const [marksRows] = await pool.execute(`
      SELECT m.marks_obtained, ass.max_marks, ass.exam_type, sub.subject_code, sub.subject_name
      FROM Marks m
      JOIN Assessments ass ON m.assessment_id = ass.id
      JOIN Subjects sub ON ass.subject_id = sub.id
      WHERE m.student_id = ? AND m.status = 'published'
      ORDER BY ass.published_at DESC, sub.subject_code ASC
    `, [studentId]);

    // Upcoming Examinations (from SyllabusDocuments or Assessments with future/today exam_date)
    const [upcomingFromSyllabus] = await pool.execute(`
      SELECT syl.exam_name as exam_type, syl.exam_date, sub.subject_code, sub.subject_name
      FROM SyllabusDocuments syl
      JOIN Subjects sub ON syl.subject_id = sub.id
      WHERE sub.semester_id = ? AND syl.exam_date IS NOT NULL AND syl.exam_date >= CURDATE()
      ORDER BY syl.exam_date ASC
    `, [student.semester_id]);

    const [upcomingFromAssessments] = await pool.execute(`
      SELECT ass.exam_type, ass.exam_date, sub.subject_code, sub.subject_name
      FROM Assessments ass
      JOIN Subjects sub ON ass.subject_id = sub.id
      WHERE ass.section_id = ? AND ass.exam_date IS NOT NULL AND ass.exam_date >= CURDATE()
      ORDER BY ass.exam_date ASC
    `, [student.section_id]);

    // Merge and deduplicate upcoming exams
    const examMap = {};
    [...upcomingFromAssessments, ...upcomingFromSyllabus].forEach(ex => {
      const key = `${ex.subject_code}_${ex.exam_type}`;
      if (!examMap[key]) examMap[key] = ex;
    });
    const upcomingExams = Object.values(examMap).sort((a, b) => new Date(a.exam_date) - new Date(b.exam_date));

    // Timetable
    const [timetable] = await pool.execute(`
      SELECT tt.*, sub.subject_code, sub.subject_name, u.full_name as teacher_name
      FROM ClassTimetables tt
      JOIN Subjects sub ON tt.subject_id = sub.id
      JOIN Teachers t ON tt.teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      WHERE tt.section_id = ?
      ORDER BY FIELD(tt.day_of_week, 'Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'), tt.start_time ASC
    `, [student.section_id]);

    // Recent Notifications
    const [notifications] = await pool.execute(`
      SELECT * FROM Notifications 
      WHERE user_id = ? 
      ORDER BY created_at DESC 
      LIMIT 8
    `, [req.user.id]);

    return res.json({
      success: true,
      data: {
        profile: student,
        assignedSubjects,
        attendance: {
          totalConducted,
          totalPresent,
          overallPercentage: overallAttendance,
          displayPercentage
        },
        pendingAssignmentsCount: pendingRows[0].pending_count,
        publishedMarks: marksRows,
        upcomingExams,
        timetable,
        notifications
      }
    });
  } catch (error) {
    console.error('Student Dashboard Error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 2. Student Attendance View (Subject-wise, Overall & Daily History)
async function getStudentAttendance(req, res) {
  try {
    const student = await getStudentRecord(req.user.id);
    const studentId = student.id;

    const attMetrics = await getStudentAttendanceMetrics(studentId);

    // Daily attendance history (only conducted sessions on/after official enrollment date)
    const [dailyHistory] = await pool.execute(`
      SELECT ses.class_date, sub.subject_code, sub.subject_name,
             COALESCE(att.status, 'Absent') as status, att.remarks
      FROM AttendanceSessions ses
      JOIN Subjects sub ON ses.subject_id = sub.id
      LEFT JOIN Attendance att ON att.session_id = ses.id AND att.student_id = ?
      WHERE ses.section_id = ?
        AND ses.status = 'conducted'
        AND ses.class_date >= ?
      ORDER BY ses.class_date DESC, sub.subject_code ASC
      LIMIT 60
    `, [studentId, student.section_id, student.official_enrollment_date]);

    // Calculate real data-driven Attendance Insights & Classes Needed to Reach 75%
    const attendanceInsights = {
      status: attMetrics.overall.totalConducted > 0 ? 'available' : 'no_classes',
      summary: '',
      overallClassesNeeded: 0,
      subjectSuggestions: []
    };

    if (attMetrics.overall.totalConducted === 0) {
      attendanceInsights.summary = `No eligible classes have been conducted yet since your official enrollment date (${student.official_enrollment_date}). Attendance insights will appear once classes are conducted.`;
    } else {
      const ovPct = attMetrics.overall.percentage;
      const ovCond = attMetrics.overall.totalConducted;
      const ovPres = attMetrics.overall.totalPresent;

      if (ovPct < 75.0) {
        const needed = Math.max(0, Math.ceil(3 * ovCond - 4 * ovPres));
        attendanceInsights.overallClassesNeeded = needed;
        attendanceInsights.summary = `Overall attendance is ${ovPct}% (${ovPres}/${ovCond} classes), which is below the 75% eligibility requirement. Attend the next ${needed} consecutive class(es) without absence to reach 75%.`;
      } else {
        const buffer = Math.max(0, Math.floor((4 * ovPres - 3 * ovCond) / 3));
        attendanceInsights.summary = `Overall attendance is healthy at ${ovPct}% (${ovPres}/${ovCond} classes), meeting the 75% eligibility requirement (safe margin: ${buffer} class(es)).`;
      }

      attMetrics.subjects.forEach(sub => {
        if (sub.total_conducted === 0) return;
        if (sub.percentage < 75.0) {
          const needed = Math.max(0, Math.ceil(3 * sub.total_conducted - 4 * sub.total_present));
          attendanceInsights.subjectSuggestions.push({
            subject_code: sub.subject_code,
            subject_name: sub.subject_name,
            percentage: sub.percentage,
            status: 'shortage',
            classes_needed: needed,
            message: `${sub.subject_code} (${sub.subject_name}) is at ${sub.percentage}% (${sub.total_present}/${sub.total_conducted}). Attend the next ${needed} consecutive class(es) to reach 75%.`
          });
        } else {
          const buffer = Math.max(0, Math.floor((4 * sub.total_present - 3 * sub.total_conducted) / 3));
          attendanceInsights.subjectSuggestions.push({
            subject_code: sub.subject_code,
            subject_name: sub.subject_name,
            percentage: sub.percentage,
            status: 'eligible',
            classes_needed: 0,
            message: `${sub.subject_code} (${sub.subject_name}) is at ${sub.percentage}% (${sub.total_present}/${sub.total_conducted}) — on track (${buffer} class safe buffer).`
          });
        }
      });
    }

    return res.json({
      success: true,
      data: {
        official_enrollment_date: student.official_enrollment_date,
        overall: attMetrics.overall,
        subjects: attMetrics.subjects,
        dailyHistory,
        attendanceInsights
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 3. Subject-Wise Explorer: List Subjects & Single Subject Unified Records
async function getStudentSubjects(req, res) {
  try {
    const student = await getStudentRecord(req.user.id);
    const subjects = await getStudentAssignedSubjectsList(student);
    return res.json({ success: true, subjects });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function getStudentSubjectRecords(req, res) {
  try {
    const student = await getStudentRecord(req.user.id);
    const { subject_id } = req.params;

    // Verify subject belongs to student's semester or section teaching assignment
    const subjects = await getStudentAssignedSubjectsList(student);
    const subjectInfo = subjects.find(s => String(s.subject_id) === String(subject_id));
    if (!subjectInfo) {
      return res.status(403).json({ success: false, message: 'Forbidden: You are not enrolled in this subject.' });
    }

    // 1. Attendance for this subject (using shared official_enrollment_date helper)
    const subjAtt = await getSingleSubjectAttendance(student.id, subject_id);

    // 2. Published MST marks for this subject
    const [marks] = await pool.execute(`
      SELECT m.marks_obtained, m.remarks, ass.exam_type, ass.max_marks, ass.exam_date, ass.published_at
      FROM Marks m
      JOIN Assessments ass ON m.assessment_id = ass.id
      WHERE m.student_id = ? AND ass.subject_id = ? AND m.status = 'published'
      ORDER BY ass.exam_type ASC
    `, [student.id, subject_id]);

    // 3. Syllabus documents & topics for this subject
    const [syllabusDocs] = await pool.execute(`
      SELECT syl.*, u.full_name as teacher_name
      FROM SyllabusDocuments syl
      JOIN Teachers t ON syl.uploaded_by_teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      WHERE syl.subject_id = ? AND syl.is_published = 1
      ORDER BY syl.created_at DESC
    `, [subject_id]);

    const [syllabusTopics] = await pool.execute(`
      SELECT * FROM SyllabusTopics WHERE subject_id = ? ORDER BY exam_type ASC, unit_name ASC, id ASC
    `, [subject_id]);

    // 4. Assignments, PPTs, Notes for this subject & section
    const [activities] = await pool.execute(`
      SELECT act.*, u.full_name as teacher_name,
             s.id as submission_id, s.file_path as submission_file, s.original_filename as submission_filename,
             s.submission_text, s.submitted_at, s.marks_obtained as evaluated_marks,
             s.teacher_feedback, s.status as submission_status
      FROM Activities act
      JOIN Teachers t ON act.teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      LEFT JOIN ActivitySubmissions s ON act.id = s.activity_id AND s.student_id = ?
      WHERE act.subject_id = ? AND act.section_id = ?
      ORDER BY act.deadline DESC
    `, [student.id, subject_id, student.section_id]);

    // 5. Teacher Remarks for this subject
    const [remarks] = await pool.execute(`
      SELECT tr.*, u.full_name as teacher_name
      FROM TeacherRemarks tr
      JOIN Teachers t ON tr.teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      WHERE tr.student_id = ? AND tr.subject_id = ? AND tr.is_published = 1
      ORDER BY tr.created_at DESC
    `, [student.id, subject_id]);

    return res.json({
      success: true,
      data: {
        subject: subjectInfo,
        attendance: subjAtt,
        marks,
        syllabusDocs,
        syllabusTopics,
        activities,
        remarks
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 4. Student MST Marks (Published Only)
async function getStudentMarks(req, res) {
  try {
    const student = await getStudentRecord(req.user.id);

    const [marks] = await pool.execute(`
      SELECT m.id, m.marks_obtained, m.remarks, m.updated_at,
             ass.exam_type, ass.max_marks, ass.exam_date, ass.published_at,
             sub.id as subject_id, sub.subject_code, sub.subject_name
      FROM Marks m
      JOIN Assessments ass ON m.assessment_id = ass.id
      JOIN Subjects sub ON ass.subject_id = sub.id
      WHERE m.student_id = ? AND m.status = 'published'
      ORDER BY sub.subject_code ASC, ass.exam_type ASC
    `, [student.id]);

    return res.json({ success: true, marks });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 5. Student MST Syllabus Documents & Topics
async function getStudentSyllabus(req, res) {
  try {
    const student = await getStudentRecord(req.user.id);

    const [syllabusList] = await pool.execute(`
      SELECT syl.*, sub.subject_code, sub.subject_name, u.full_name as teacher_name
      FROM SyllabusDocuments syl
      JOIN Subjects sub ON syl.subject_id = sub.id
      JOIN Teachers t ON syl.uploaded_by_teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      WHERE sub.semester_id = ? AND syl.is_published = 1
      ORDER BY syl.created_at DESC
    `, [student.semester_id]);

    const [topics] = await pool.execute(`
      SELECT st.*, sub.subject_code, sub.subject_name
      FROM SyllabusTopics st
      JOIN Subjects sub ON st.subject_id = sub.id
      WHERE sub.semester_id = ?
      ORDER BY sub.subject_code ASC, st.exam_type ASC, st.unit_name ASC, st.id ASC
    `, [student.semester_id]);

    return res.json({ success: true, syllabus: syllabusList, topics });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 6. Student Assignments and Activities
async function getStudentActivities(req, res) {
  try {
    const student = await getStudentRecord(req.user.id);

    const [activities] = await pool.execute(`
      SELECT act.*, sub.subject_code, sub.subject_name, u.full_name as teacher_name,
             s.id as submission_id, s.file_path as submission_file, s.original_filename as submission_filename,
             s.submission_text, s.submitted_at, s.marks_obtained as evaluated_marks,
             s.teacher_feedback, s.status as submission_status
      FROM Activities act
      JOIN Subjects sub ON act.subject_id = sub.id
      JOIN Teachers t ON act.teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      LEFT JOIN ActivitySubmissions s ON act.id = s.activity_id AND s.student_id = ?
      WHERE act.section_id = ?
      ORDER BY act.deadline ASC
    `, [student.id, student.section_id]);

    return res.json({ success: true, activities });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 7. Submit Assignment/Activity
async function submitActivity(req, res) {
  try {
    const student = await getStudentRecord(req.user.id);
    const { activity_id } = req.params;
    const { submission_text } = req.body;

    // Verify activity belongs to student's section
    const [actCheck] = await pool.execute('SELECT section_id FROM Activities WHERE id = ?', [activity_id]);
    if (actCheck.length === 0) return res.status(404).json({ success: false, message: 'Activity not found.' });
    if (actCheck[0].section_id !== student.section_id) {
      return res.status(403).json({ success: false, message: 'Forbidden: Activity does not belong to your section.' });
    }

    if (!req.file && (!submission_text || !submission_text.trim())) {
      return res.status(400).json({ success: false, message: 'Please upload a file or enter submission text.' });
    }

    const filePath = req.file ? 'uploads/submissions/' + req.file.filename : null;
    const originalName = req.file ? req.file.originalname : null;

    await pool.execute(`
      INSERT INTO ActivitySubmissions (activity_id, student_id, file_path, original_filename, submission_text, status)
      VALUES (?, ?, ?, ?, ?, 'submitted')
      ON DUPLICATE KEY UPDATE
        file_path = COALESCE(VALUES(file_path), file_path),
        original_filename = COALESCE(VALUES(original_filename), original_filename),
        submission_text = COALESCE(VALUES(submission_text), submission_text),
        submitted_at = CURRENT_TIMESTAMP,
        status = 'submitted'
    `, [activity_id, student.id, filePath, originalName, submission_text ? submission_text.trim() : null]);

    return res.json({
      success: true,
      message: 'Assignment submitted successfully.'
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 8. Student Teacher Remarks
async function getStudentRemarks(req, res) {
  try {
    const student = await getStudentRecord(req.user.id);

    const [remarks] = await pool.execute(`
      SELECT tr.*, sub.subject_name, sub.subject_code, u.full_name as teacher_name
      FROM TeacherRemarks tr
      JOIN Subjects sub ON tr.subject_id = sub.id
      JOIN Teachers t ON tr.teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      WHERE tr.student_id = ? AND tr.is_published = 1
      ORDER BY tr.created_at DESC
    `, [student.id]);

    return res.json({ success: true, remarks });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 9. Notifications
async function getStudentNotifications(req, res) {
  try {
    const [notifications] = await pool.execute(`
      SELECT * FROM Notifications 
      WHERE user_id = ? 
      ORDER BY created_at DESC 
      LIMIT 30
    `, [req.user.id]);

    return res.json({ success: true, notifications });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function markNotificationRead(req, res) {
  try {
    const { id } = req.params;
    await pool.execute('UPDATE Notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [id, req.user.id]);
    return res.json({ success: true, message: 'Notification marked as read.' });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

module.exports = {
  getStudentDashboard,
  getStudentAttendance,
  getStudentSubjects,
  getStudentSubjectRecords,
  getStudentMarks,
  getStudentSyllabus,
  getStudentActivities,
  submitActivity,
  getStudentRemarks,
  getStudentNotifications,
  markNotificationRead
};
