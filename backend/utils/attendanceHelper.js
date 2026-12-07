const { pool } = require('../config/db');

/**
 * Shared Attendance Calculation Engine
 * Formula:
 *   Attendance Percentage = (Classes Attended / Eligible Classes Conducted) * 100
 *
 * Rules enforced consistently across Teacher, Student, Parent, and AI modules:
 * 1. Eligible Classes Conducted = sessions for (subject, section) with status = 'conducted'
 *    AND class_date >= student's official_enrollment_date.
 * 2. Cancelled sessions (status = 'cancelled') are NEVER counted.
 * 3. Classes conducted before a student's official_enrollment_date are NEVER counted.
 * 4. Classes conducted on/after official_enrollment_date count even if the student
 *    has not activated/logged in yet.
 * 5. If Eligible Classes Conducted === 0, percentage is null and display is 'Not Available'
 *    (never defaults to 100%).
 */

async function getStudentAttendanceMetrics(studentId, subjectIdsFilter = null) {
  const [stuRows] = await pool.execute(
    `SELECT id, section_id, DATE_FORMAT(official_enrollment_date, '%Y-%m-%d') as official_enrollment_date
     FROM Students WHERE id = ?`,
    [studentId]
  );

  if (stuRows.length === 0) {
    return {
      overall: { totalConducted: 0, totalPresent: 0, percentage: null, displayPercentage: 'Not Available' },
      subjects: []
    };
  }

  const student = stuRows[0];
  let sql = `
    SELECT sub.id as subject_id,
           sub.subject_code,
           sub.subject_name,
           COUNT(DISTINCT ses.id) as total_conducted,
           COUNT(DISTINCT CASE WHEN att.status = 'Present' THEN ses.id END) as total_present
    FROM AttendanceSessions ses
    JOIN Subjects sub ON ses.subject_id = sub.id
    LEFT JOIN Attendance att ON att.session_id = ses.id AND att.student_id = ?
    WHERE ses.section_id = ?
      AND ses.status = 'conducted'
      AND ses.class_date >= ?
  `;
  const params = [studentId, student.section_id, student.official_enrollment_date];

  if (Array.isArray(subjectIdsFilter) && subjectIdsFilter.length > 0) {
    const placeholders = subjectIdsFilter.map(() => '?').join(',');
    sql += ` AND ses.subject_id IN (${placeholders})`;
    params.push(...subjectIdsFilter);
  }

  sql += ' GROUP BY sub.id, sub.subject_code, sub.subject_name ORDER BY sub.subject_code ASC';

  const [rows] = await pool.execute(sql, params);

  let overallConducted = 0;
  let overallPresent = 0;

  const subjects = rows.map(r => {
    const conducted = parseInt(r.total_conducted || 0, 10);
    const present = parseInt(r.total_present || 0, 10);
    const absent = Math.max(0, conducted - present);
    const percentage = conducted > 0 ? parseFloat(((present / conducted) * 100).toFixed(2)) : null;

    overallConducted += conducted;
    overallPresent += present;

    return {
      subject_id: r.subject_id,
      subject_code: r.subject_code,
      subject_name: r.subject_name,
      total_conducted: conducted,
      total_present: present,
      total_absent: absent,
      percentage,
      display_percentage: percentage !== null ? `${percentage}%` : 'Not Available',
      shortage_alert: conducted > 0 && percentage < 75.0
    };
  });

  const overallPercentage = overallConducted > 0
    ? parseFloat(((overallPresent / overallConducted) * 100).toFixed(2))
    : null;

  return {
    overall: {
      totalConducted: overallConducted,
      totalPresent: overallPresent,
      percentage: overallPercentage,
      displayPercentage: overallPercentage !== null ? `${overallPercentage}%` : 'Not Available'
    },
    subjects
  };
}

async function getSingleSubjectAttendance(studentId, subjectId) {
  const result = await getStudentAttendanceMetrics(studentId, [subjectId]);
  if (result.subjects.length > 0) {
    return result.subjects[0];
  }
  return {
    subject_id: subjectId,
    total_conducted: 0,
    total_present: 0,
    total_absent: 0,
    percentage: null,
    display_percentage: 'Not Available',
    shortage_alert: false
  };
}

async function getSectionSubjectAttendanceSummary(subjectId, sectionId) {
  const [rows] = await pool.execute(`
    SELECT s.id as student_id,
           s.enrollment_number,
           u.full_name,
           s.account_status,
           DATE_FORMAT(s.official_enrollment_date, '%Y-%m-%d') as official_enrollment_date,
           COUNT(DISTINCT ses.id) as total_conducted,
           COUNT(DISTINCT CASE WHEN att.status = 'Present' THEN ses.id END) as total_present
    FROM Students s
    JOIN Users u ON s.user_id = u.id
    LEFT JOIN AttendanceSessions ses
      ON ses.section_id = s.section_id
      AND ses.subject_id = ?
      AND ses.status = 'conducted'
      AND ses.class_date >= s.official_enrollment_date
    LEFT JOIN Attendance att
      ON att.session_id = ses.id
      AND att.student_id = s.id
    WHERE s.section_id = ?
    GROUP BY s.id, s.enrollment_number, u.full_name, s.account_status, s.official_enrollment_date
    ORDER BY s.enrollment_number ASC
  `, [subjectId, sectionId]);

  return rows.map(r => {
    const conducted = parseInt(r.total_conducted || 0, 10);
    const present = parseInt(r.total_present || 0, 10);
    const absent = Math.max(0, conducted - present);
    const percentage = conducted > 0 ? parseFloat(((present / conducted) * 100).toFixed(2)) : null;

    return {
      student_id: r.student_id,
      enrollment_number: r.enrollment_number,
      full_name: r.full_name,
      account_status: r.account_status,
      official_enrollment_date: r.official_enrollment_date,
      total_conducted: conducted,
      total_present: present,
      total_absent: absent,
      percentage,
      display_percentage: percentage !== null ? `${percentage}%` : 'Not Available',
      shortage_alert: conducted > 0 && percentage < 75.0
    };
  });
}

async function getSectionReportAttendanceMap(sectionId, subjectIdsFilter) {
  if (!Array.isArray(subjectIdsFilter) || subjectIdsFilter.length === 0) {
    return {};
  }
  const placeholders = subjectIdsFilter.map(() => '?').join(',');
  const [rows] = await pool.execute(`
    SELECT s.id as student_id,
           COUNT(DISTINCT ses.id) as total_conducted,
           COUNT(DISTINCT CASE WHEN att.status = 'Present' THEN ses.id END) as total_present
    FROM Students s
    LEFT JOIN AttendanceSessions ses
      ON ses.section_id = s.section_id
      AND ses.subject_id IN (${placeholders})
      AND ses.status = 'conducted'
      AND ses.class_date >= s.official_enrollment_date
    LEFT JOIN Attendance att
      ON att.session_id = ses.id
      AND att.student_id = s.id
    WHERE s.section_id = ?
    GROUP BY s.id
  `, [...subjectIdsFilter, sectionId]);

  const map = {};
  rows.forEach(r => {
    const conducted = parseInt(r.total_conducted || 0, 10);
    const present = parseInt(r.total_present || 0, 10);
    const percentage = conducted > 0 ? parseFloat(((present / conducted) * 100).toFixed(2)) : null;
    map[r.student_id] = {
      conducted,
      present,
      percentage,
      displayPercentage: percentage !== null ? `${percentage}%` : 'Not Available'
    };
  });
  return map;
}

module.exports = {
  getStudentAttendanceMetrics,
  getSingleSubjectAttendance,
  getSectionSubjectAttendanceSummary,
  getSectionReportAttendanceMap
};
