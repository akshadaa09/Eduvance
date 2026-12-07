const { pool } = require('../config/db');
const { getStudentAttendanceMetrics, getSingleSubjectAttendance } = require('../utils/attendanceHelper');

// Helper to get Parent and their linked Child record
async function getParentWithChild(userId) {
  const [rows] = await pool.execute(`
    SELECT p.id as parent_id, p.mobile_number, u.full_name as parent_name, u.email as parent_email,
           s.id as student_id, s.enrollment_number, s.section_id, s.semester_id, s.academic_session_id,
           DATE_FORMAT(s.official_enrollment_date, '%Y-%m-%d') as official_enrollment_date,
           su.full_name as student_name, su.email as student_email,
           sec.section_name, sem.semester_number, sem.semester_name, sess.session_name
    FROM Parents p
    JOIN Users u ON p.user_id = u.id
    JOIN ParentStudent ps ON p.id = ps.parent_id
    JOIN Students s ON ps.student_id = s.id
    JOIN Users su ON s.user_id = su.id
    JOIN Sections sec ON s.section_id = sec.id
    JOIN Semesters sem ON s.semester_id = sem.id
    JOIN AcademicSessions sess ON s.academic_session_id = sess.id
    WHERE p.user_id = ?
  `, [userId]);

  if (rows.length === 0) {
    throw new Error('No linked student found for this parent account.');
  }
  return rows[0];
}

// Helper to get child's assigned subjects & teachers
async function getChildAssignedSubjects(childInfo) {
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
  `, [childInfo.section_id, childInfo.academic_session_id, childInfo.semester_id, childInfo.section_id]);

  return subjects;
}

// 1. Parent Dashboard (Read-Only)
async function getParentDashboard(req, res) {
  try {
    const childInfo = await getParentWithChild(req.user.id);
    const studentId = childInfo.student_id;

    const attMetrics = await getStudentAttendanceMetrics(studentId);
    const totalConducted = attMetrics.overall.totalConducted;
    const totalPresent = attMetrics.overall.totalPresent;
    const overallAttendance = attMetrics.overall.percentage;
    const displayPercentage = attMetrics.overall.displayPercentage;

    // Assigned Subjects
    const assignedSubjects = await getChildAssignedSubjects(childInfo);

    // Published MST Marks
    const [marksRows] = await pool.execute(`
      SELECT m.marks_obtained, ass.max_marks, ass.exam_type, sub.subject_code, sub.subject_name
      FROM Marks m
      JOIN Assessments ass ON m.assessment_id = ass.id
      JOIN Subjects sub ON ass.subject_id = sub.id
      WHERE m.student_id = ? AND m.status = 'published'
      ORDER BY sub.subject_code ASC, ass.exam_type ASC
    `, [studentId]);

    // Pending Assignments count
    const [pendingRows] = await pool.execute(`
      SELECT COUNT(act.id) as pending_count
      FROM Activities act
      LEFT JOIN ActivitySubmissions sub ON act.id = sub.activity_id AND sub.student_id = ?
      WHERE act.section_id = ? AND sub.id IS NULL AND act.activity_type NOT IN ('Notes', 'Study Material') AND act.deadline >= NOW()
    `, [studentId, childInfo.section_id]);

    // Teacher Remarks
    const [remarks] = await pool.execute(`
      SELECT tr.*, sub.subject_name, sub.subject_code, u.full_name as teacher_name
      FROM TeacherRemarks tr
      JOIN Subjects sub ON tr.subject_id = sub.id
      JOIN Teachers t ON tr.teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      WHERE tr.student_id = ? AND tr.is_published = 1
      ORDER BY tr.created_at DESC
      LIMIT 5
    `, [studentId]);

    return res.json({
      success: true,
      data: {
        child: childInfo,
        assignedSubjects,
        attendance: {
          totalConducted,
          totalPresent,
          overallPercentage: overallAttendance,
          displayPercentage
        },
        publishedMarks: marksRows,
        pendingAssignmentsCount: pendingRows[0].pending_count,
        remarks
      }
    });
  } catch (error) {
    console.error('Parent Dashboard Error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 2. Child Attendance Details (Read-Only)
async function getChildAttendance(req, res) {
  try {
    const childInfo = await getParentWithChild(req.user.id);
    const attMetrics = await getStudentAttendanceMetrics(childInfo.student_id);

    return res.json({
      success: true,
      data: {
        official_enrollment_date: childInfo.official_enrollment_date,
        overall: attMetrics.overall,
        subjects: attMetrics.subjects
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 3. Child MST Marks (Published Only, Read-Only)
async function getChildMarks(req, res) {
  try {
    const childInfo = await getParentWithChild(req.user.id);

    const [marks] = await pool.execute(`
      SELECT m.id, m.marks_obtained, m.remarks,
             ass.exam_type, ass.max_marks, ass.exam_date, ass.published_at,
             sub.id as subject_id, sub.subject_code, sub.subject_name
      FROM Marks m
      JOIN Assessments ass ON m.assessment_id = ass.id
      JOIN Subjects sub ON ass.subject_id = sub.id
      WHERE m.student_id = ? AND m.status = 'published'
      ORDER BY sub.subject_code ASC, ass.exam_type ASC
    `, [childInfo.student_id]);

    return res.json({ success: true, marks });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 4. Child Syllabus (Read-Only)
async function getChildSyllabus(req, res) {
  try {
    const childInfo = await getParentWithChild(req.user.id);

    const [syllabus] = await pool.execute(`
      SELECT syl.*, sub.subject_code, sub.subject_name, u.full_name as teacher_name
      FROM SyllabusDocuments syl
      JOIN Subjects sub ON syl.subject_id = sub.id
      JOIN Teachers t ON syl.uploaded_by_teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      WHERE sub.semester_id = ? AND syl.is_published = 1
      ORDER BY syl.created_at DESC
    `, [childInfo.semester_id]);

    const [topics] = await pool.execute(`
      SELECT st.*, sub.subject_code, sub.subject_name
      FROM SyllabusTopics st
      JOIN Subjects sub ON st.subject_id = sub.id
      WHERE sub.semester_id = ?
      ORDER BY sub.subject_code ASC, st.exam_type ASC, st.unit_name ASC
    `, [childInfo.semester_id]);

    return res.json({ success: true, syllabus, topics });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 5. Child Assignments & PPTs Status (Read-Only)
async function getChildActivities(req, res) {
  try {
    const childInfo = await getParentWithChild(req.user.id);

    const [activities] = await pool.execute(`
      SELECT act.*, sub.subject_code, sub.subject_name, u.full_name as teacher_name,
             s.id as submission_id, s.submitted_at, s.marks_obtained as evaluated_marks,
             s.teacher_feedback, s.status as submission_status
      FROM Activities act
      JOIN Subjects sub ON act.subject_id = sub.id
      JOIN Teachers t ON act.teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      LEFT JOIN ActivitySubmissions s ON act.id = s.activity_id AND s.student_id = ?
      WHERE act.section_id = ?
      ORDER BY act.deadline DESC
    `, [childInfo.student_id, childInfo.section_id]);

    return res.json({ success: true, activities });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 6. Subject-Wise Academic Records for Linked Child (Read-Only)
async function getChildSubjectRecords(req, res) {
  try {
    const childInfo = await getParentWithChild(req.user.id);
    const { subject_id } = req.params;

    const subjects = await getChildAssignedSubjects(childInfo);
    const subjectInfo = subjects.find(s => String(s.subject_id) === String(subject_id));
    if (!subjectInfo) {
      return res.status(403).json({ success: false, message: 'Subject does not belong to your linked child.' });
    }

    const subjAtt = await getSingleSubjectAttendance(childInfo.student_id, subject_id);

    const [marks] = await pool.execute(`
      SELECT m.marks_obtained, m.remarks, ass.exam_type, ass.max_marks, ass.exam_date
      FROM Marks m
      JOIN Assessments ass ON m.assessment_id = ass.id
      WHERE m.student_id = ? AND ass.subject_id = ? AND m.status = 'published'
      ORDER BY ass.exam_type ASC
    `, [childInfo.student_id, subject_id]);

    const [syllabusDocs] = await pool.execute(`
      SELECT syl.*, u.full_name as teacher_name
      FROM SyllabusDocuments syl
      JOIN Teachers t ON syl.uploaded_by_teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      WHERE syl.subject_id = ? AND syl.is_published = 1
      ORDER BY syl.created_at DESC
    `, [subject_id]);

    const [syllabusTopics] = await pool.execute(
      'SELECT * FROM SyllabusTopics WHERE subject_id = ? ORDER BY exam_type ASC, unit_name ASC',
      [subject_id]
    );

    const [activities] = await pool.execute(`
      SELECT act.*, u.full_name as teacher_name,
             s.submitted_at, s.marks_obtained as evaluated_marks,
             s.teacher_feedback, s.status as submission_status
      FROM Activities act
      JOIN Teachers t ON act.teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      LEFT JOIN ActivitySubmissions s ON act.id = s.activity_id AND s.student_id = ?
      WHERE act.subject_id = ? AND act.section_id = ?
      ORDER BY act.deadline DESC
    `, [childInfo.student_id, subject_id, childInfo.section_id]);

    const [remarks] = await pool.execute(`
      SELECT tr.*, u.full_name as teacher_name
      FROM TeacherRemarks tr
      JOIN Teachers t ON tr.teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      WHERE tr.student_id = ? AND tr.subject_id = ? AND tr.is_published = 1
      ORDER BY tr.created_at DESC
    `, [childInfo.student_id, subject_id]);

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

// 7. Child Teacher Remarks (Read-Only)
async function getChildRemarks(req, res) {
  try {
    const childInfo = await getParentWithChild(req.user.id);

    const [remarks] = await pool.execute(`
      SELECT tr.*, sub.subject_name, sub.subject_code, u.full_name as teacher_name
      FROM TeacherRemarks tr
      JOIN Subjects sub ON tr.subject_id = sub.id
      JOIN Teachers t ON tr.teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      WHERE tr.student_id = ? AND tr.is_published = 1
      ORDER BY tr.created_at DESC
    `, [childInfo.student_id]);

    return res.json({ success: true, remarks });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

module.exports = {
  getParentDashboard,
  getChildAttendance,
  getChildMarks,
  getChildSyllabus,
  getChildActivities,
  getChildSubjectRecords,
  getChildRemarks
};
