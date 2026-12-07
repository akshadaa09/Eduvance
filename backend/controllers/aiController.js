const { spawn } = require('child_process');
const path = require('path');
const { pool } = require('../config/db');
const { getStudentAttendanceMetrics } = require('../utils/attendanceHelper');

// Python Script Path
const PYTHON_SCRIPT_PATH = path.join(__dirname, '../../python-analysis/analysis.py');
const PYTHON_EXEC = process.env.PYTHON_PATH || 'python';

// Fallback Javascript Academic Analyzer (implements the exact same explainable formulas)
function analyzeInJS(data) {
  const marksList = data.marks || [];
  const attendanceList = data.attendance || [];
  const assignmentsList = data.assignments || [];

  if (marksList.length === 0 && attendanceList.length === 0 && assignmentsList.length === 0) {
    return {
      status: 'insufficient_data',
      message: 'No academic records available yet. AI insights will automatically generate once attendance or marks are recorded.',
      weak_subjects: [],
      performance_trends: [],
      attendance_analysis: { overall_percentage: null, total_conducted: 0, total_present: 0, shortage_alerts: [] },
      suggestions: ['No records have been entered for this student yet.'],
      summary: 'No academic data available.'
    };
  }

  const insights = {
    status: 'success',
    weak_subjects: [],
    performance_trends: [],
    attendance_analysis: {
      overall_percentage: null,
      total_conducted: 0,
      total_present: 0,
      shortage_alerts: []
    },
    suggestions: [],
    summary: ''
  };

  // 1. Attendance Analysis
  let totalConducted = 0;
  let totalPresent = 0;
  attendanceList.forEach(a => {
    const cond = parseInt(a.total_classes || 0, 10);
    const pres = parseInt(a.present_classes || 0, 10);
    const pct = cond > 0 ? parseFloat(((pres / cond) * 100).toFixed(2)) : 0;
    totalConducted += cond;
    totalPresent += pres;

    if (pct < 75.0 && cond > 0) {
      insights.attendance_analysis.shortage_alerts.push({
        subject_name: a.subject_name,
        percentage: pct,
        present_classes: pres,
        total_classes: cond
      });
      insights.suggestions.push(
        `Attendance in ${a.subject_name} is ${pct}%, which is below the mandatory 75% requirement. Attend consecutive classes to restore eligibility.`
      );
    }
  });

  const overallAtt = totalConducted > 0 ? parseFloat(((totalPresent / totalConducted) * 100).toFixed(2)) : null;
  insights.attendance_analysis.overall_percentage = overallAtt;
  insights.attendance_analysis.total_conducted = totalConducted;
  insights.attendance_analysis.total_present = totalPresent;

  if (overallAtt !== null && overallAtt < 75.0) {
    insights.suggestions.push(`Overall attendance is critically low at ${overallAtt}%. Immediate attendance regularisation is necessary.`);
  } else if (overallAtt !== null && overallAtt >= 85.0) {
    insights.suggestions.push(`Commendable attendance discipline (${overallAtt}% overall). Maintain this consistency.`);
  }

  // 2. Marks & Performance Trends
  const subjectMarksMap = {};
  marksList.forEach(m => {
    if (!subjectMarksMap[m.subject_name]) {
      subjectMarksMap[m.subject_name] = [];
    }
    subjectMarksMap[m.subject_name].push(m);
  });

  Object.keys(subjectMarksMap).forEach(subj => {
    const list = subjectMarksMap[subj];
    const avgPct = list.reduce((acc, cur) => {
      const maxM = parseFloat(cur.max_marks || 40);
      return acc + (maxM > 0 ? (parseFloat(cur.marks_obtained) / maxM) * 100 : 0);
    }, 0) / list.length;
    const avgScore = list.reduce((acc, cur) => acc + parseFloat(cur.marks_obtained), 0) / list.length;
    const avgMax = list.reduce((acc, cur) => acc + parseFloat(cur.max_marks || 40), 0) / list.length;

    if (avgPct < 50.0) {
      insights.weak_subjects.push({
        subject_name: subj,
        average_percentage: parseFloat(avgPct.toFixed(2)),
        average_marks: parseFloat(avgScore.toFixed(2)),
        average_max: parseFloat(avgMax.toFixed(2))
      });
      insights.suggestions.push(
        `Your performance in ${subj} is comparatively low (Average: ${avgScore.toFixed(1)}/${avgMax.toFixed(0)}, ${avgPct.toFixed(1)}%). Dedicated practice and faculty doubt clearing are advised.`
      );
    }

    const mst1 = list.find(x => x.exam_type === 'MST-1');
    const mst2 = list.find(x => x.exam_type === 'MST-2');
    if (mst1 && mst2) {
      const m1 = parseFloat(mst1.marks_obtained);
      const m2 = parseFloat(mst2.marks_obtained);
      const diff = parseFloat((m2 - m1).toFixed(2));
      let trend = 'Stable';
      let desc = `Consistent performance between MST-1 (${m1}) and MST-2 (${m2}).`;

      if (diff > 1.5) {
        trend = 'Improving';
        desc = `Improved by +${diff} marks from MST-1 (${m1}) to MST-2 (${m2}).`;
      } else if (diff < -1.5) {
        trend = 'Declining';
        desc = `Declined by ${diff} marks from MST-1 (${m1}) to MST-2 (${m2}). Needs attention.`;
        insights.suggestions.push(`Performance in ${subj} declined in MST-2 compared to MST-1. Review topics covered in recent units.`);
      }

      insights.performance_trends.push({
        subject_name: subj,
        mst1_marks: m1,
        mst2_marks: m2,
        difference: diff,
        trend,
        description: desc
      });
    }
  });

  // 3. Assignments
  const pendingCount = assignmentsList.filter(a => a.status === 'pending').length;
  if (pendingCount > 0) {
    insights.suggestions.push(`You have ${pendingCount} pending assignment submission(s). Ensure timely submission to secure internal marks.`);
  }

  // 4. Performance Summary
  const summaryParts = [];
  if (overallAtt !== null) {
    summaryParts.push(`Overall attendance stands at ${overallAtt}%.`);
    summaryParts.push(overallAtt >= 75.0 ? 'Attendance meets college criteria.' : 'Attendance is below the mandatory 75% threshold.');
  }
  if (insights.weak_subjects.length > 0) {
    const weakList = insights.weak_subjects.map(w => w.subject_name).join(', ');
    summaryParts.push(`Identified improvement focus areas: ${weakList}.`);
  } else if (marksList.length > 0) {
    summaryParts.push('Satisfactory performance across all evaluated subjects.');
  }

  insights.summary = summaryParts.join(' ') || 'Academic records are currently being collected.';
  return insights;
}

// Spawns Python analysis script with JSON input
function runPythonAnalysis(payload) {
  return new Promise((resolve, reject) => {
    const pyProcess = spawn(PYTHON_EXEC, [PYTHON_SCRIPT_PATH]);

    let stdoutData = '';
    let stderrData = '';

    pyProcess.stdout.on('data', data => {
      stdoutData += data.toString();
    });

    pyProcess.stderr.on('data', data => {
      stderrData += data.toString();
    });

    pyProcess.on('error', err => {
      // Python executable not found or failed to spawn
      return reject(err);
    });

    pyProcess.on('close', code => {
      if (code !== 0) {
        return reject(new Error(`Python script exited with code ${code}: ${stderrData}`));
      }
      try {
        const result = JSON.parse(stdoutData.trim());
        return resolve(result);
      } catch (err) {
        return reject(new Error(`Failed to parse Python JSON output: ${err.message}`));
      }
    });

    // Send payload via stdin
    pyProcess.stdin.write(JSON.stringify(payload));
    pyProcess.stdin.end();
  });
}

// Main AI Insights Controller
async function getStudentInsights(req, res) {
  try {
    let studentId;

    // Determine target student based on requester role
    if (req.user.role === 'student') {
      const [stu] = await pool.execute('SELECT id, section_id FROM Students WHERE user_id = ?', [req.user.id]);
      if (stu.length === 0) return res.status(404).json({ success: false, message: 'Student record not found.' });
      studentId = stu[0].id;
    } else if (req.user.role === 'parent') {
      const [par] = await pool.execute(`
        SELECT ps.student_id 
        FROM Parents p 
        JOIN ParentStudent ps ON p.id = ps.parent_id 
        WHERE p.user_id = ?
      `, [req.user.id]);
      if (par.length === 0) return res.status(404).json({ success: false, message: 'No linked child record found.' });
      studentId = par[0].student_id;
    } else if (req.user.role === 'teacher') {
      studentId = req.query.student_id;
      if (!studentId) {
        return res.status(400).json({ success: false, message: 'Student ID is required for teacher query.' });
      }
    }

    // 1. Fetch student info
    const [stuRows] = await pool.execute(`
      SELECT s.id, s.enrollment_number, s.section_id, u.full_name
      FROM Students s
      JOIN Users u ON s.user_id = u.id
      WHERE s.id = ?
    `, [studentId]);

    if (stuRows.length === 0) {
      return res.status(404).json({ success: false, message: 'Student not found.' });
    }
    const student = stuRows[0];

    // 2. Fetch published MST marks
    const [marks] = await pool.execute(`
      SELECT sub.subject_name, ass.exam_type, m.marks_obtained, ass.max_marks
      FROM Marks m
      JOIN Assessments ass ON m.assessment_id = ass.id
      JOIN Subjects sub ON ass.subject_id = sub.id
      WHERE m.student_id = ? AND m.status = 'published'
    `, [studentId]);

    // 3. Fetch attendance records using official_enrollment_date & conducted sessions only
    const attMetrics = await getStudentAttendanceMetrics(studentId);
    const attendance = attMetrics.subjects
      .filter(s => s.total_conducted > 0)
      .map(s => ({
        subject_name: s.subject_name,
        total_classes: s.total_conducted,
        present_classes: s.total_present
      }));

    // 4. Fetch assignments
    const [assignments] = await pool.execute(`
      SELECT 
        act.title,
        CASE WHEN sub.id IS NULL THEN 'pending' ELSE sub.status END as status,
        sub.marks_obtained,
        act.max_marks
      FROM Activities act
      LEFT JOIN ActivitySubmissions sub ON act.id = sub.activity_id AND sub.student_id = ?
      WHERE act.section_id = ?
    `, [studentId, student.section_id]);

    const payload = {
      student_name: student.full_name,
      enrollment_number: student.enrollment_number,
      marks,
      attendance,
      assignments
    };

    // Try Python analysis first; if Python executable isn't available, use JS fallback
    let analysisResult;
    try {
      analysisResult = await runPythonAnalysis(payload);
    } catch (pyErr) {
      console.warn('Python analysis engine unavailable, executing reliable JS fallback:', pyErr.message);
      analysisResult = analyzeInJS(payload);
    }

    return res.json({
      success: true,
      insights: analysisResult
    });
  } catch (error) {
    console.error('AI Insights Error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
}

module.exports = {
  getStudentInsights
};
