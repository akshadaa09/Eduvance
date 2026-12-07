const { pool } = require('../config/db');
const bcrypt = require('bcryptjs');
const XLSX = require('xlsx');
const { logActivity } = require('./authController');
const {
  getStudentAttendanceMetrics,
  getSectionSubjectAttendanceSummary,
  getSectionReportAttendanceMap
} = require('../utils/attendanceHelper');

// Helper to get Teacher record for current authenticated user
async function getTeacherRecord(userId) {
  const [rows] = await pool.execute('SELECT * FROM Teachers WHERE user_id = ?', [userId]);
  if (rows.length === 0) {
    const err = new Error('Teacher record not found for this user account.');
    err.status = 404;
    throw err;
  }
  return rows[0];
}

// Helper to enforce teacher-class-subject permissions via TeachingAssignments
async function assertTeacherAccess(teacherId, { subjectId = null, sectionId = null } = {}) {
  let sql = 'SELECT id FROM TeachingAssignments WHERE teacher_id = ?';
  const params = [teacherId];

  if (subjectId) {
    sql += ' AND subject_id = ?';
    params.push(subjectId);
  }
  if (sectionId) {
    sql += ' AND section_id = ?';
    params.push(sectionId);
  }

  const [rows] = await pool.execute(sql, params);
  if (rows.length === 0) {
    const err = new Error('Forbidden: You are not assigned to teach this subject/class section.');
    err.status = 403;
    throw err;
  }
  return true;
}

// =====================================================================
// 1. TEACHER DASHBOARD STATS
// =====================================================================
async function getDashboardStats(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const teacherId = teacher.id;

    // 1. Assigned subjects and sections
    const [assignments] = await pool.execute(`
      SELECT ta.id, ta.subject_id, ta.section_id, ta.academic_session_id,
             s.subject_code, s.subject_name,
             sec.section_name, sem.semester_number, sem.semester_name,
             sess.session_name
      FROM TeachingAssignments ta
      JOIN Subjects s ON ta.subject_id = s.id
      JOIN Sections sec ON ta.section_id = sec.id
      JOIN Semesters sem ON sec.semester_id = sem.id
      JOIN AcademicSessions sess ON ta.academic_session_id = sess.id
      WHERE ta.teacher_id = ?
      ORDER BY sess.session_name DESC, sem.semester_number ASC, sec.section_name ASC
    `, [teacherId]);

    const sectionIds = [...new Set(assignments.map(a => a.section_id))];
    const subjectIds = [...new Set(assignments.map(a => a.subject_id))];

    let totalStudents = 0;
    if (sectionIds.length > 0) {
      const placeholders = sectionIds.map(() => '?').join(',');
      const [stuCount] = await pool.execute(
        `SELECT COUNT(DISTINCT id) as count FROM Students WHERE section_id IN (${placeholders})`,
        sectionIds
      );
      totalStudents = stuCount[0].count;
    }

    // 2. Pending assignment submissions to evaluate
    const [pendingSubmissions] = await pool.execute(`
      SELECT COUNT(sub.id) as count
      FROM ActivitySubmissions sub
      JOIN Activities act ON sub.activity_id = act.id
      WHERE act.teacher_id = ? AND sub.status = 'submitted'
    `, [teacherId]);

    // 3. Attendance overview across teacher's assigned classes/subjects (respecting conducted status & official_enrollment_date)
    let attendanceOverview = { avgPercentage: null, displayAvg: 'Not Available', totalSessions: 0, shortageCount: 0 };
    if (assignments.length > 0) {
      const pairClauses = assignments.map(() => '(ses.subject_id = ? AND ses.section_id = ?)').join(' OR ');
      const pairParams = [];
      assignments.forEach(a => pairParams.push(a.subject_id, a.section_id));

      const [sessStats] = await pool.execute(
        `SELECT COUNT(DISTINCT ses.id) as total_sessions
         FROM AttendanceSessions ses
         WHERE ses.status = 'conducted' AND (${pairClauses})`,
        pairParams
      );

      let totalConductedAll = 0;
      let totalPresentAll = 0;
      let shortageCount = 0;

      for (const a of assignments) {
        const sumRows = await getSectionSubjectAttendanceSummary(a.subject_id, a.section_id);
        sumRows.forEach(r => {
          totalConductedAll += r.total_conducted;
          totalPresentAll += r.total_present;
          if (r.shortage_alert) shortageCount++;
        });
      }

      const avgPercentage = totalConductedAll > 0
        ? parseFloat(((totalPresentAll / totalConductedAll) * 100).toFixed(2))
        : null;

      attendanceOverview = {
        totalSessions: parseInt(sessStats[0].total_sessions || 0, 10),
        avgPercentage,
        displayAvg: avgPercentage !== null ? `${avgPercentage}%` : 'Not Available',
        shortageCount
      };
    }

    // 4. Recent activity logs
    const [recentActivities] = await pool.execute(`
      SELECT action, details, created_at
      FROM ActivityLogs
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT 10
    `, [req.user.id]);

    // 5. Important notifications
    const notifications = [];
    if (pendingSubmissions[0].count > 0) {
      notifications.push({
        type: 'warning',
        title: 'Pending Submission Evaluations',
        message: `You have ${pendingSubmissions[0].count} student submission(s) awaiting evaluation.`
      });
    }
    if (attendanceOverview.shortageCount > 0) {
      notifications.push({
        type: 'danger',
        title: 'Attendance Shortage Alerts',
        message: `${attendanceOverview.shortageCount} student-subject record(s) are currently below the 75% attendance threshold.`
      });
    }
    if (assignments.length === 0) {
      notifications.push({
        type: 'info',
        title: 'Complete Class Allocation',
        message: 'Assign yourself to at least one subject and section in "Class & Subject Setup" to manage students and records.'
      });
    }

    return res.json({
      success: true,
      stats: {
        totalSubjects: subjectIds.length,
        totalSections: sectionIds.length,
        totalStudents,
        pendingSubmissions: pendingSubmissions[0].count,
        attendanceOverview,
        notifications,
        assignments,
        recentActivities
      }
    });
  } catch (error) {
    console.error('Teacher Dashboard Stats Error:', error);
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

// =====================================================================
// 2. CLASS & SUBJECT MANAGEMENT (Including Timetable & Allocations)
// =====================================================================

async function createAcademicSession(req, res) {
  try {
    const { session_name } = req.body;
    if (!session_name || !session_name.trim()) {
      return res.status(400).json({ success: false, message: 'Session name is required (e.g., 2024-2025).' });
    }

    const [existing] = await pool.execute('SELECT id FROM AcademicSessions WHERE session_name = ?', [session_name.trim()]);
    if (existing.length > 0) {
      return res.status(400).json({ success: false, message: 'Academic session already exists.' });
    }

    const [result] = await pool.execute('INSERT INTO AcademicSessions (session_name) VALUES (?)', [session_name.trim()]);
    await logActivity(req.user.id, 'CREATE_SESSION', `Created academic session: ${session_name}`, req.ip);

    return res.status(201).json({
      success: true,
      message: 'Academic session created successfully.',
      session: { id: result.insertId, session_name: session_name.trim() }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function createSemester(req, res) {
  try {
    const { semester_number, semester_name } = req.body;
    if (!semester_number) {
      return res.status(400).json({ success: false, message: 'Semester number (1-8) is required.' });
    }

    const semNum = parseInt(semester_number, 10);
    const semName = semester_name || `Semester ${semNum}`;

    const [existing] = await pool.execute('SELECT id FROM Semesters WHERE semester_number = ?', [semNum]);
    if (existing.length > 0) {
      return res.status(400).json({ success: false, message: `Semester ${semNum} already exists.` });
    }

    const [result] = await pool.execute('INSERT INTO Semesters (semester_number, semester_name) VALUES (?, ?)', [semNum, semName]);
    return res.status(201).json({
      success: true,
      message: 'Semester created successfully.',
      semester: { id: result.insertId, semester_number: semNum, semester_name: semName }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function createSection(req, res) {
  try {
    const { academic_session_id, semester_id, section_name } = req.body;
    if (!academic_session_id || !semester_id || !section_name) {
      return res.status(400).json({ success: false, message: 'Session, semester, and section name (e.g., A, B, CSE-1) are required.' });
    }

    const secName = section_name.trim().toUpperCase();

    const [existing] = await pool.execute(
      'SELECT id FROM Sections WHERE academic_session_id = ? AND semester_id = ? AND section_name = ?',
      [academic_session_id, semester_id, secName]
    );

    if (existing.length > 0) {
      return res.status(400).json({ success: false, message: 'This section already exists for the chosen session and semester.' });
    }

    const [result] = await pool.execute(
      'INSERT INTO Sections (academic_session_id, semester_id, section_name) VALUES (?, ?, ?)',
      [academic_session_id, semester_id, secName]
    );

    await logActivity(req.user.id, 'CREATE_SECTION', `Created section ${secName}`, req.ip);

    return res.status(201).json({
      success: true,
      message: 'Section created successfully.',
      section: { id: result.insertId, section_name: secName }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function createSubject(req, res) {
  try {
    const { subject_code, subject_name, semester_id } = req.body;
    if (!subject_code || !subject_name || !semester_id) {
      return res.status(400).json({ success: false, message: 'Subject code, name, and semester are required.' });
    }

    const code = subject_code.trim().toUpperCase();

    const [existing] = await pool.execute('SELECT id FROM Subjects WHERE subject_code = ?', [code]);
    if (existing.length > 0) {
      return res.status(400).json({ success: false, message: `Subject code '${code}' is already registered.` });
    }

    const [result] = await pool.execute(
      'INSERT INTO Subjects (subject_code, subject_name, semester_id) VALUES (?, ?, ?)',
      [code, subject_name.trim(), semester_id]
    );

    await logActivity(req.user.id, 'CREATE_SUBJECT', `Created subject: ${code} - ${subject_name}`, req.ip);

    return res.status(201).json({
      success: true,
      message: 'Subject added successfully.',
      subject: { id: result.insertId, subject_code: code, subject_name }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function assignSubjectToSection(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { subject_id, section_id, academic_session_id } = req.body;

    if (!subject_id || !section_id || !academic_session_id) {
      return res.status(400).json({ success: false, message: 'Subject, Section, and Academic Session are required.' });
    }

    const [existing] = await pool.execute(
      'SELECT id FROM TeachingAssignments WHERE teacher_id = ? AND subject_id = ? AND section_id = ? AND academic_session_id = ?',
      [teacher.id, subject_id, section_id, academic_session_id]
    );

    if (existing.length > 0) {
      return res.status(400).json({ success: false, message: 'You have already assigned this subject to this section.' });
    }

    const [result] = await pool.execute(
      'INSERT INTO TeachingAssignments (teacher_id, subject_id, section_id, academic_session_id) VALUES (?, ?, ?, ?)',
      [teacher.id, subject_id, section_id, academic_session_id]
    );

    // Auto-enroll all existing students in this section into this subject
    const [students] = await pool.execute('SELECT id FROM Students WHERE section_id = ?', [section_id]);
    for (const student of students) {
      await pool.execute(
        'INSERT IGNORE INTO Enrollments (student_id, subject_id, academic_session_id) VALUES (?, ?, ?)',
        [student.id, subject_id, academic_session_id]
      );
    }

    await logActivity(req.user.id, 'ASSIGN_TEACHING', `Assigned subject ${subject_id} to section ${section_id}`, req.ip);

    return res.status(201).json({
      success: true,
      message: 'Teaching assignment created successfully.',
      assignment_id: result.insertId
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function getClassesAndSubjects(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);

    const [myAssignments] = await pool.execute(`
      SELECT ta.id, ta.subject_id, ta.section_id, ta.academic_session_id,
             s.subject_code, s.subject_name,
             sec.section_name, sem.semester_number, sem.semester_name,
             sess.session_name
      FROM TeachingAssignments ta
      JOIN Subjects s ON ta.subject_id = s.id
      JOIN Sections sec ON ta.section_id = sec.id
      JOIN Semesters sem ON sec.semester_id = sem.id
      JOIN AcademicSessions sess ON ta.academic_session_id = sess.id
      WHERE ta.teacher_id = ?
      ORDER BY sess.session_name DESC, sem.semester_number ASC, sec.section_name ASC
    `, [teacher.id]);

    const [allSessions] = await pool.execute('SELECT * FROM AcademicSessions ORDER BY id DESC');
    const [allSemesters] = await pool.execute('SELECT * FROM Semesters ORDER BY semester_number ASC');
    const [allSections] = await pool.execute(`
      SELECT sec.*, sem.semester_number, sem.semester_name, sess.session_name
      FROM Sections sec
      JOIN Semesters sem ON sec.semester_id = sem.id
      JOIN AcademicSessions sess ON sec.academic_session_id = sess.id
      ORDER BY sess.session_name DESC, sem.semester_number ASC, sec.section_name ASC
    `);
    const [allSubjects] = await pool.execute(`
      SELECT s.*, sem.semester_number, sem.semester_name
      FROM Subjects s
      JOIN Semesters sem ON s.semester_id = sem.id
      ORDER BY sem.semester_number ASC, s.subject_code ASC
    `);

    // Subject-wise teacher allocations across sections
    const [allocations] = await pool.execute(`
      SELECT ta.id, ta.subject_id, ta.section_id, s.subject_code, s.subject_name,
             sec.section_name, sem.semester_number, sess.session_name,
             u.full_name as teacher_name, t.faculty_id
      FROM TeachingAssignments ta
      JOIN Subjects s ON ta.subject_id = s.id
      JOIN Sections sec ON ta.section_id = sec.id
      JOIN Semesters sem ON sec.semester_id = sem.id
      JOIN AcademicSessions sess ON ta.academic_session_id = sess.id
      JOIN Teachers t ON ta.teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      ORDER BY sess.session_name DESC, sem.semester_number ASC, sec.section_name ASC, s.subject_code ASC
    `);

    // Teacher's assigned class timetables
    const [timetables] = await pool.execute(`
      SELECT tt.*, s.subject_code, s.subject_name, sec.section_name, sem.semester_number,
             u.full_name as teacher_name
      FROM ClassTimetables tt
      JOIN Subjects s ON tt.subject_id = s.id
      JOIN Sections sec ON tt.section_id = sec.id
      JOIN Semesters sem ON sec.semester_id = sem.id
      JOIN Teachers t ON tt.teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      WHERE tt.teacher_id = ?
         OR tt.section_id IN (SELECT section_id FROM TeachingAssignments WHERE teacher_id = ?)
      ORDER BY FIELD(tt.day_of_week, 'Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'), tt.start_time ASC
    `, [teacher.id, teacher.id]);

    return res.json({
      success: true,
      data: {
        myAssignments,
        allSessions,
        allSemesters,
        allSections,
        allSubjects,
        allocations,
        timetables
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// Add Class Timetable Entry
async function addTimetableEntry(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { subject_id, section_id, day_of_week, start_time, end_time, room_number } = req.body;

    if (!subject_id || !section_id || !day_of_week || !start_time || !end_time) {
      return res.status(400).json({ success: false, message: 'Subject, Section, Day, Start Time, and End Time are required.' });
    }

    await assertTeacherAccess(teacher.id, { subjectId: subject_id, sectionId: section_id });

    const [result] = await pool.execute(`
      INSERT INTO ClassTimetables (section_id, subject_id, teacher_id, day_of_week, start_time, end_time, room_number)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [section_id, subject_id, teacher.id, day_of_week, start_time, end_time, room_number ? room_number.trim() : null]);

    await logActivity(req.user.id, 'ADD_TIMETABLE', `Added ${day_of_week} timetable slot (${start_time}-${end_time})`, req.ip);

    return res.status(201).json({
      success: true,
      message: 'Timetable slot added successfully.',
      id: result.insertId
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

// Delete Timetable Entry (Only creator teacher)
async function deleteTimetableEntry(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { id } = req.params;

    const [existing] = await pool.execute('SELECT id FROM ClassTimetables WHERE id = ? AND teacher_id = ?', [id, teacher.id]);
    if (existing.length === 0) {
      return res.status(403).json({ success: false, message: 'You can only delete your own timetable slots.' });
    }

    await pool.execute('DELETE FROM ClassTimetables WHERE id = ?', [id]);
    return res.json({ success: true, message: 'Timetable slot removed.' });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// =====================================================================
// 3. STUDENT MANAGEMENT (Scoped to Teacher's Assigned Sections)
// =====================================================================

// Add a Student (from Teacher Portal - single pre-enrollment)
async function addStudent(req, res) {
  const connection = await pool.getConnection();
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const {
      full_name, enrollment_number, email, academic_session_id,
      semester_id, section_id, official_enrollment_date
    } = req.body;

    if (!full_name || !enrollment_number || !email || !academic_session_id || !semester_id || !section_id) {
      return res.status(400).json({ success: false, message: 'Name, enrollment number, email, session, semester, and section are required.' });
    }

    await assertTeacherAccess(teacher.id, { sectionId: section_id });

    const cleanEmail = email.trim().toLowerCase();
    const cleanEnroll = enrollment_number.trim().toUpperCase();
    const enrollDate = official_enrollment_date || new Date().toISOString().slice(0, 10);

    await connection.beginTransaction();

    const [existingUsers] = await connection.execute('SELECT id FROM Users WHERE LOWER(email) = ?', [cleanEmail]);
    if (existingUsers.length > 0) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'A user with this email already exists.' });
    }

    const [existingEnrollment] = await connection.execute('SELECT id FROM Students WHERE UPPER(enrollment_number) = ?', [cleanEnroll]);
    if (existingEnrollment.length > 0) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'This enrollment number is already registered.' });
    }

    const [validSection] = await connection.execute(
      'SELECT id FROM Sections WHERE id = ? AND academic_session_id = ? AND semester_id = ?',
      [section_id, academic_session_id, semester_id]
    );
    if (validSection.length === 0) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'Section does not match the chosen session and semester.' });
    }

    const [userRes] = await connection.execute(
      'INSERT INTO Users (email, password_hash, role, full_name) VALUES (?, NULL, ?, ?)',
      [cleanEmail, 'student', full_name.trim()]
    );
    const userId = userRes.insertId;

    const [stuRes] = await connection.execute(
      `INSERT INTO Students (user_id, enrollment_number, academic_session_id, semester_id, section_id, official_enrollment_date, account_status)
       VALUES (?, ?, ?, ?, ?, ?, 'Pending Activation')`,
      [userId, cleanEnroll, academic_session_id, semester_id, section_id, enrollDate]
    );
    const studentId = stuRes.insertId;

    const [subjs] = await connection.execute('SELECT id FROM Subjects WHERE semester_id = ?', [semester_id]);
    for (const sub of subjs) {
      await connection.execute(
        'INSERT IGNORE INTO Enrollments (student_id, subject_id, academic_session_id) VALUES (?, ?, ?)',
        [studentId, sub.id, academic_session_id]
      );
    }

    await connection.commit();

    await logActivity(req.user.id, 'ADD_STUDENT', `Enrolled student: ${full_name} (${cleanEnroll}) joined ${enrollDate}`, req.ip);

    return res.status(201).json({
      success: true,
      message: `Student ${full_name} (${cleanEnroll}) added with Pending Activation status. They can activate their account using their Enrollment Number and Email ID.`
    });
  } catch (error) {
    await connection.rollback();
    return res.status(error.status || 500).json({ success: false, message: error.message });
  } finally {
    connection.release();
  }
}

// Helper: Extract the 3 required columns flexibly from Excel/CSV row
function parseStudentExcelRow(rawRow) {
  const normalized = {};
  Object.keys(rawRow).forEach(k => {
    const cleanKey = String(k).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    normalized[cleanKey] = rawRow[k];
  });

  const enrollRaw = normalized.enrollmentnumber || normalized.rollnumber || normalized.enrollmentno || normalized.rollno || '';
  const nameRaw = normalized.studentname || normalized.fullname || normalized.name || '';
  const emailRaw = normalized.emailid || normalized.email || normalized.studentemail || '';

  return {
    enrollment_number: String(enrollRaw).trim().toUpperCase(),
    full_name: String(nameRaw).trim(),
    email: String(emailRaw).trim().toLowerCase()
  };
}

// Step 1 of Bulk Import: Parse & Validate Excel/CSV and return preview
async function previewStudentImport(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { section_id } = req.body;

    if (!section_id) {
      return res.status(400).json({ success: false, message: 'Please select a target Section before uploading.' });
    }
    await assertTeacherAccess(teacher.id, { sectionId: section_id });

    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please upload an Excel (.xlsx, .xls) or CSV (.csv) file.' });
    }

    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return res.status(400).json({ success: false, message: 'The uploaded spreadsheet has no sheets.' });
    }

    const sheet = workbook.Sheets[firstSheetName];
    const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

    if (!rawRows || rawRows.length === 0) {
      return res.status(400).json({ success: false, message: 'The uploaded spreadsheet is empty.' });
    }

    // Verify required columns exist in header
    const sampleKeys = Object.keys(rawRows[0]).map(k => k.trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
    const hasEnrollCol = sampleKeys.some(k => ['enrollmentnumber', 'rollnumber', 'enrollmentno', 'rollno'].includes(k));
    const hasNameCol = sampleKeys.some(k => ['studentname', 'fullname', 'name'].includes(k));
    const hasEmailCol = sampleKeys.some(k => ['emailid', 'email', 'studentemail'].includes(k));

    if (!hasEnrollCol || !hasNameCol || !hasEmailCol) {
      return res.status(400).json({
        success: false,
        message: 'Invalid columns. The Excel/CSV file must contain these three columns: Enrollment Number, Student Name, Email ID.'
      });
    }

    // Fetch existing enrollment numbers & emails from MySQL
    const [existingStudents] = await pool.execute('SELECT UPPER(enrollment_number) as en FROM Students');
    const [existingUsers] = await pool.execute('SELECT LOWER(email) as em FROM Users');
    const dbEnrollSet = new Set(existingStudents.map(r => r.en));
    const dbEmailSet = new Set(existingUsers.map(r => r.em));

    const seenFileEnroll = new Set();
    const seenFileEmail = new Set();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    const previewRows = rawRows.map((raw, idx) => {
      const parsed = parseStudentExcelRow(raw);
      const errors = [];

      if (!parsed.enrollment_number) errors.push('Missing Enrollment Number');
      if (!parsed.full_name) errors.push('Missing Student Name');
      if (!parsed.email) {
        errors.push('Missing Email ID');
      } else if (!emailRegex.test(parsed.email)) {
        errors.push('Invalid Email format');
      }

      if (parsed.enrollment_number) {
        if (seenFileEnroll.has(parsed.enrollment_number)) errors.push('Duplicate Enrollment in file');
        else if (dbEnrollSet.has(parsed.enrollment_number)) errors.push('Enrollment already exists in database');
        seenFileEnroll.add(parsed.enrollment_number);
      }

      if (parsed.email) {
        if (seenFileEmail.has(parsed.email)) errors.push('Duplicate Email in file');
        else if (dbEmailSet.has(parsed.email)) errors.push('Email already exists in database');
        seenFileEmail.add(parsed.email);
      }

      return {
        row_number: idx + 2,
        enrollment_number: parsed.enrollment_number,
        full_name: parsed.full_name,
        email: parsed.email,
        valid: errors.length === 0,
        error: errors.join('; ')
      };
    });

    const validCount = previewRows.filter(r => r.valid).length;
    const errorCount = previewRows.length - validCount;

    return res.json({
      success: true,
      summary: {
        total: previewRows.length,
        validCount,
        errorCount
      },
      rows: previewRows
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

// Step 2 of Bulk Import: Confirm and Import Valid Student Records
async function confirmStudentImport(req, res) {
  const connection = await pool.getConnection();
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { section_id, official_enrollment_date, students } = req.body;

    if (!section_id || !Array.isArray(students) || students.length === 0) {
      return res.status(400).json({ success: false, message: 'Section and valid student list are required.' });
    }

    await assertTeacherAccess(teacher.id, { sectionId: section_id });

    // Resolve section's academic_session_id and semester_id dynamically from DB
    const [secRows] = await connection.execute(
      'SELECT id, academic_session_id, semester_id, section_name FROM Sections WHERE id = ?',
      [section_id]
    );
    if (secRows.length === 0) {
      return res.status(404).json({ success: false, message: 'Selected section not found.' });
    }
    const section = secRows[0];
    const enrollDate = official_enrollment_date || new Date().toISOString().slice(0, 10);

    const [semSubjects] = await connection.execute(
      'SELECT id FROM Subjects WHERE semester_id = ?',
      [section.semester_id]
    );

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    let importedCount = 0;
    const skipped = [];

    await connection.beginTransaction();

    for (const s of students) {
      const cleanEnroll = String(s.enrollment_number || '').trim().toUpperCase();
      const cleanName = String(s.full_name || '').trim();
      const cleanEmail = String(s.email || '').trim().toLowerCase();

      if (!cleanEnroll || !cleanName || !cleanEmail || !emailRegex.test(cleanEmail)) {
        skipped.push({ enrollment_number: cleanEnroll, reason: 'Invalid or missing fields' });
        continue;
      }

      const [dupUser] = await connection.execute('SELECT id FROM Users WHERE LOWER(email) = ?', [cleanEmail]);
      const [dupStu] = await connection.execute('SELECT id FROM Students WHERE UPPER(enrollment_number) = ?', [cleanEnroll]);

      if (dupUser.length > 0 || dupStu.length > 0) {
        skipped.push({ enrollment_number: cleanEnroll, reason: 'Already exists in database' });
        continue;
      }

      const [userRes] = await connection.execute(
        'INSERT INTO Users (email, password_hash, role, full_name) VALUES (?, NULL, ?, ?)',
        [cleanEmail, 'student', cleanName]
      );
      const userId = userRes.insertId;

      const [stuRes] = await connection.execute(
        `INSERT INTO Students (user_id, enrollment_number, academic_session_id, semester_id, section_id, official_enrollment_date, account_status)
         VALUES (?, ?, ?, ?, ?, ?, 'Pending Activation')`,
        [userId, cleanEnroll, section.academic_session_id, section.semester_id, section.id, enrollDate]
      );
      const studentId = stuRes.insertId;

      for (const sub of semSubjects) {
        await connection.execute(
          'INSERT IGNORE INTO Enrollments (student_id, subject_id, academic_session_id) VALUES (?, ?, ?)',
          [studentId, sub.id, section.academic_session_id]
        );
      }

      importedCount++;
    }

    await connection.commit();

    await logActivity(
      req.user.id,
      'BULK_IMPORT_STUDENTS',
      `Imported ${importedCount} student(s) into Section ${section.section_name} (Enrollment Date: ${enrollDate})`,
      req.ip
    );

    return res.status(201).json({
      success: true,
      message: `Successfully imported ${importedCount} student(s) into Section ${section.section_name}.`,
      importedCount,
      skipped
    });
  } catch (error) {
    await connection.rollback();
    return res.status(error.status || 500).json({ success: false, message: error.message });
  } finally {
    connection.release();
  }
}

// Update Student Official Enrollment Date (Recalculates attendance automatically)
async function updateStudentEnrollmentDate(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { student_id } = req.params;
    const { official_enrollment_date } = req.body;

    if (!official_enrollment_date) {
      return res.status(400).json({ success: false, message: 'Official enrollment date is required.' });
    }

    const [stuRows] = await pool.execute('SELECT section_id FROM Students WHERE id = ?', [student_id]);
    if (stuRows.length === 0) {
      return res.status(404).json({ success: false, message: 'Student not found.' });
    }

    await assertTeacherAccess(teacher.id, { sectionId: stuRows[0].section_id });

    await pool.execute(
      'UPDATE Students SET official_enrollment_date = ? WHERE id = ?',
      [official_enrollment_date, student_id]
    );

    await logActivity(
      req.user.id,
      'UPDATE_ENROLLMENT_DATE',
      `Updated official enrollment date for student ID ${student_id} to ${official_enrollment_date}`,
      req.ip
    );

    return res.json({
      success: true,
      message: `Official enrollment date updated to ${official_enrollment_date}. Attendance recalculated.`
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

// Get Students strictly belonging to Teacher's assigned sections
async function getStudents(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { section_id } = req.query;

    const [assignedSections] = await pool.execute(
      'SELECT DISTINCT section_id FROM TeachingAssignments WHERE teacher_id = ?',
      [teacher.id]
    );

    if (assignedSections.length === 0) {
      return res.json({ success: true, students: [] });
    }

    const allowedSectionIds = assignedSections.map(r => r.section_id);

    if (section_id && !allowedSectionIds.includes(parseInt(section_id, 10))) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: You can only view students from your assigned class sections.'
      });
    }

    const targetIds = section_id ? [parseInt(section_id, 10)] : allowedSectionIds;
    const placeholders = targetIds.map(() => '?').join(',');

    const [students] = await pool.execute(`
      SELECT s.id as student_id, s.enrollment_number, s.account_status,
             DATE_FORMAT(s.official_enrollment_date, '%Y-%m-%d') as official_enrollment_date,
             s.created_at,
             u.id as user_id, u.full_name, u.email, u.phone,
             sec.id as section_id, sec.section_name,
             sem.semester_number, sem.semester_name,
             sess.session_name
      FROM Students s
      JOIN Users u ON s.user_id = u.id
      JOIN Sections sec ON s.section_id = sec.id
      JOIN Semesters sem ON s.semester_id = sem.id
      JOIN AcademicSessions sess ON s.academic_session_id = sess.id
      WHERE s.section_id IN (${placeholders})
      ORDER BY sec.section_name ASC, s.enrollment_number ASC
    `, targetIds);

    return res.json({ success: true, students });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

// View Individual Student Academic Record (Scoped to Teacher's Assigned Subjects)
async function getStudentAcademicRecord(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { student_id } = req.params;

    const [stuRows] = await pool.execute(`
      SELECT s.*, DATE_FORMAT(s.official_enrollment_date, '%Y-%m-%d') as official_enrollment_date,
             u.full_name, u.email, sec.section_name, sem.semester_number, sess.session_name
      FROM Students s
      JOIN Users u ON s.user_id = u.id
      JOIN Sections sec ON s.section_id = sec.id
      JOIN Semesters sem ON s.semester_id = sem.id
      JOIN AcademicSessions sess ON s.academic_session_id = sess.id
      WHERE s.id = ?
    `, [student_id]);

    if (stuRows.length === 0) {
      return res.status(404).json({ success: false, message: 'Student not found.' });
    }
    const student = stuRows[0];

    // Enforce teacher assignment to this student's section
    await assertTeacherAccess(teacher.id, { sectionId: student.section_id });

    // Fetch teacher's assigned subject IDs for this section
    const [taRows] = await pool.execute(
      'SELECT subject_id FROM TeachingAssignments WHERE teacher_id = ? AND section_id = ?',
      [teacher.id, student.section_id]
    );
    const teacherSubjectIds = taRows.map(r => r.subject_id);
    const attMetrics = await getStudentAttendanceMetrics(student.id, teacherSubjectIds);
    const attendance = attMetrics.subjects;

    // Fetch MST Marks across subjects taught by this teacher
    const [marks] = await pool.execute(`
      SELECT sub.subject_code, sub.subject_name, ass.exam_type, ass.max_marks, m.marks_obtained, m.status, m.remarks
      FROM Marks m
      JOIN Assessments ass ON m.assessment_id = ass.id
      JOIN Subjects sub ON ass.subject_id = sub.id
      JOIN TeachingAssignments ta ON ta.subject_id = ass.subject_id AND ta.section_id = ass.section_id
      WHERE m.student_id = ? AND ta.teacher_id = ?
      ORDER BY sub.subject_code ASC, ass.exam_type ASC
    `, [student.id, teacher.id]);

    // Fetch Remarks by this teacher for this student
    const [remarks] = await pool.execute(`
      SELECT tr.*, sub.subject_code, sub.subject_name
      FROM TeacherRemarks tr
      JOIN Subjects sub ON tr.subject_id = sub.id
      WHERE tr.student_id = ? AND tr.teacher_id = ?
      ORDER BY tr.created_at DESC
    `, [student.id, teacher.id]);

    return res.json({
      success: true,
      data: {
        student,
        attendance,
        marks,
        remarks
      }
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

// =====================================================================
// 4. ATTENDANCE MANAGEMENT
// =====================================================================

async function getAttendanceSheet(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { subject_id, section_id, class_date } = req.query;

    if (!subject_id || !section_id || !class_date) {
      return res.status(400).json({ success: false, message: 'Subject, Section, and Class Date are required.' });
    }

    await assertTeacherAccess(teacher.id, { subjectId: subject_id, sectionId: section_id });

    const [sessions] = await pool.execute(
      'SELECT * FROM AttendanceSessions WHERE subject_id = ? AND section_id = ? AND class_date = ?',
      [subject_id, section_id, class_date]
    );

    let existingAttendance = {};
    let sessionId = null;
    let sessionStatus = 'conducted';

    if (sessions.length > 0) {
      sessionId = sessions[0].id;
      sessionStatus = sessions[0].status || 'conducted';
      const [records] = await pool.execute(
        'SELECT student_id, status, remarks FROM Attendance WHERE session_id = ?',
        [sessionId]
      );
      records.forEach(r => {
        existingAttendance[r.student_id] = { status: r.status, remarks: r.remarks };
      });
    }

    const [students] = await pool.execute(`
      SELECT s.id as student_id, s.enrollment_number, s.account_status,
             DATE_FORMAT(s.official_enrollment_date, '%Y-%m-%d') as official_enrollment_date,
             u.full_name
      FROM Students s
      JOIN Users u ON s.user_id = u.id
      WHERE s.section_id = ?
      ORDER BY s.enrollment_number ASC
    `, [section_id]);

    const studentList = students.map(s => ({
      student_id: s.student_id,
      enrollment_number: s.enrollment_number,
      full_name: s.full_name,
      account_status: s.account_status,
      official_enrollment_date: s.official_enrollment_date,
      is_eligible_on_date: s.official_enrollment_date <= class_date,
      status: existingAttendance[s.student_id] ? existingAttendance[s.student_id].status : 'Present',
      remarks: existingAttendance[s.student_id] ? existingAttendance[s.student_id].remarks : ''
    }));

    return res.json({
      success: true,
      data: {
        session_id: sessionId,
        session_status: sessionStatus,
        is_existing: sessions.length > 0,
        students: studentList
      }
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function saveAttendance(req, res) {
  const connection = await pool.getConnection();
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { subject_id, section_id, class_date, session_status, records, remarks } = req.body;

    const cleanSessionStatus = session_status === 'cancelled' ? 'cancelled' : 'conducted';

    if (!subject_id || !section_id || !class_date) {
      return res.status(400).json({ success: false, message: 'Subject, Section, and Class Date are required.' });
    }
    if (cleanSessionStatus === 'conducted' && (!records || !Array.isArray(records))) {
      return res.status(400).json({ success: false, message: 'Invalid attendance submission payload.' });
    }

    await assertTeacherAccess(teacher.id, { subjectId: subject_id, sectionId: section_id });

    await connection.beginTransaction();

    let sessionId;
    const [existingSessions] = await connection.execute(
      'SELECT id FROM AttendanceSessions WHERE subject_id = ? AND section_id = ? AND class_date = ?',
      [subject_id, section_id, class_date]
    );

    if (existingSessions.length > 0) {
      sessionId = existingSessions[0].id;
      await connection.execute(
        'UPDATE AttendanceSessions SET status = ?, remarks = ?, teacher_id = ? WHERE id = ?',
        [cleanSessionStatus, remarks || null, teacher.id, sessionId]
      );
    } else {
      const [newSession] = await connection.execute(
        'INSERT INTO AttendanceSessions (subject_id, section_id, teacher_id, class_date, status, remarks) VALUES (?, ?, ?, ?, ?, ?)',
        [subject_id, section_id, teacher.id, class_date, cleanSessionStatus, remarks || null]
      );
      sessionId = newSession.insertId;
    }

    if (cleanSessionStatus === 'conducted' && Array.isArray(records)) {
      for (const rec of records) {
        const status = rec.status === 'Absent' ? 'Absent' : 'Present';
        await connection.execute(`
          INSERT INTO Attendance (session_id, student_id, status, remarks)
          VALUES (?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE status = VALUES(status), remarks = VALUES(remarks), updated_at = CURRENT_TIMESTAMP
        `, [sessionId, rec.student_id, status, rec.remarks || null]);
      }
    }

    await connection.commit();

    await logActivity(
      req.user.id,
      cleanSessionStatus === 'cancelled' ? 'CANCEL_CLASS_SESSION' : 'SAVE_ATTENDANCE',
      `${cleanSessionStatus === 'cancelled' ? 'Marked class cancelled' : 'Saved attendance'} for Subject ${subject_id}, Section ${section_id} on ${class_date}`,
      req.ip
    );

    return res.json({
      success: true,
      message: cleanSessionStatus === 'cancelled'
        ? 'Class marked as Cancelled. It will not count in attendance calculations.'
        : 'Attendance recorded successfully.'
    });
  } catch (error) {
    await connection.rollback();
    return res.status(error.status || 500).json({ success: false, message: error.message });
  } finally {
    connection.release();
  }
}

// Student-wise Attendance Summary & Shortage Alerts for Teacher's Assigned Subject + Section
async function getAttendanceSummary(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { subject_id, section_id } = req.query;

    if (!subject_id || !section_id) {
      return res.status(400).json({ success: false, message: 'Subject and Section are required.' });
    }

    await assertTeacherAccess(teacher.id, { subjectId: subject_id, sectionId: section_id });

    const summary = await getSectionSubjectAttendanceSummary(subject_id, section_id);
    return res.json({ success: true, summary });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

// =====================================================================
// 5. ACADEMIC MANAGEMENT (MST Marks, Syllabus & Topics, Materials)
// =====================================================================

async function getMarksSheet(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { subject_id, section_id, exam_type } = req.query;

    if (!subject_id || !section_id || !exam_type) {
      return res.status(400).json({ success: false, message: 'Subject, Section, and Exam Type are required.' });
    }

    await assertTeacherAccess(teacher.id, { subjectId: subject_id, sectionId: section_id });

    const cleanExam = exam_type.trim();

    const [assessments] = await pool.execute(
      'SELECT * FROM Assessments WHERE subject_id = ? AND section_id = ? AND exam_type = ?',
      [subject_id, section_id, cleanExam]
    );

    let assessment = null;
    let marksMap = {};

    if (assessments.length > 0) {
      assessment = assessments[0];
      const [marksRows] = await pool.execute(
        'SELECT student_id, marks_obtained, status, remarks FROM Marks WHERE assessment_id = ?',
        [assessment.id]
      );
      marksRows.forEach(m => {
        marksMap[m.student_id] = m;
      });
    }

    const [students] = await pool.execute(`
      SELECT s.id as student_id, s.enrollment_number, u.full_name
      FROM Students s
      JOIN Users u ON s.user_id = u.id
      WHERE s.section_id = ?
      ORDER BY s.enrollment_number ASC
    `, [section_id]);

    const studentMarksList = students.map(s => {
      const existing = marksMap[s.student_id];
      return {
        student_id: s.student_id,
        enrollment_number: s.enrollment_number,
        full_name: s.full_name,
        marks_obtained: existing ? existing.marks_obtained : '',
        status: existing ? existing.status : 'draft',
        remarks: existing ? existing.remarks : ''
      };
    });

    return res.json({
      success: true,
      data: {
        assessment,
        students: studentMarksList
      }
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function saveMarks(req, res) {
  const connection = await pool.getConnection();
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { subject_id, section_id, exam_type, max_marks, exam_date, is_published, marks } = req.body;

    if (!subject_id || !section_id || !exam_type || !marks || !Array.isArray(marks)) {
      return res.status(400).json({ success: false, message: 'Invalid marks entry payload.' });
    }

    await assertTeacherAccess(teacher.id, { subjectId: subject_id, sectionId: section_id });

    const maxM = max_marks ? parseFloat(max_marks) : 40.0;
    if (isNaN(maxM) || maxM <= 0) {
      return res.status(400).json({ success: false, message: 'Maximum marks must be a positive number.' });
    }
    const cleanExam = exam_type.trim();
    const publishFlag = Boolean(is_published);

    await connection.beginTransaction();

    let assessmentId;
    const [existingAssessments] = await connection.execute(
      'SELECT id, is_published FROM Assessments WHERE subject_id = ? AND section_id = ? AND exam_type = ?',
      [subject_id, section_id, cleanExam]
    );

    if (existingAssessments.length > 0) {
      assessmentId = existingAssessments[0].id;
      await connection.execute(`
        UPDATE Assessments 
        SET max_marks = ?, exam_date = ?, is_published = ?, 
            published_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE published_at END
        WHERE id = ?
      `, [maxM, exam_date || null, publishFlag ? 1 : 0, publishFlag ? 1 : 0, assessmentId]);
    } else {
      const [newAss] = await connection.execute(`
        INSERT INTO Assessments (subject_id, section_id, teacher_id, exam_type, max_marks, exam_date, is_published, published_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE NULL END)
      `, [subject_id, section_id, teacher.id, cleanExam, maxM, exam_date || null, publishFlag ? 1 : 0, publishFlag ? 1 : 0]);
      assessmentId = newAss.insertId;
    }

    for (const m of marks) {
      if (m.marks_obtained !== undefined && m.marks_obtained !== null && m.marks_obtained !== '') {
        const val = parseFloat(m.marks_obtained);
        if (isNaN(val) || val < 0 || val > maxM) {
          await connection.rollback();
          return res.status(400).json({
            success: false,
            message: `Invalid marks '${m.marks_obtained}'. Must be between 0 and ${maxM}.`
          });
        }

        const markStatus = publishFlag ? 'published' : 'draft';
        await connection.execute(`
          INSERT INTO Marks (assessment_id, student_id, marks_obtained, status, remarks)
          VALUES (?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE 
            marks_obtained = VALUES(marks_obtained),
            status = VALUES(status),
            remarks = VALUES(remarks),
            updated_at = CURRENT_TIMESTAMP
        `, [assessmentId, m.student_id, val, markStatus, m.remarks || null]);

        if (publishFlag) {
          const [studentUser] = await connection.execute('SELECT user_id FROM Students WHERE id = ?', [m.student_id]);
          if (studentUser.length > 0) {
            await connection.execute(`
              INSERT INTO Notifications (user_id, title, message, link_url)
              VALUES (?, ?, ?, ?)
            `, [
              studentUser[0].user_id,
              `${cleanExam} Marks Published`,
              `Your ${cleanExam} marks have been published. Score: ${val}/${maxM}.`,
              'student/index.html#records'
            ]);
          }
        }
      }
    }

    await connection.commit();

    await logActivity(
      req.user.id,
      publishFlag ? 'PUBLISH_MARKS' : 'SAVE_MARKS_DRAFT',
      `${publishFlag ? 'Published' : 'Saved draft'} marks for ${cleanExam} (Max ${maxM}), Subject ${subject_id}, Section ${section_id}`,
      req.ip
    );

    return res.json({
      success: true,
      message: publishFlag
        ? `${cleanExam} marks have been successfully published for students and parents.`
        : `${cleanExam} marks have been saved as draft.`
    });
  } catch (error) {
    await connection.rollback();
    return res.status(error.status || 500).json({ success: false, message: error.message });
  } finally {
    connection.release();
  }
}

// Upload MST Syllabus PDF (PDF or structured description)
async function uploadSyllabus(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { subject_id, exam_name, exam_date, description } = req.body;

    if (!subject_id || !exam_name) {
      return res.status(400).json({ success: false, message: 'Subject and Exam name are required.' });
    }

    await assertTeacherAccess(teacher.id, { subjectId: subject_id });

    if (!req.file && (!description || !description.trim())) {
      return res.status(400).json({ success: false, message: 'Please upload a syllabus PDF file or enter syllabus description.' });
    }

    const relativePath = req.file ? 'uploads/syllabus/' + req.file.filename : null;
    const origName = req.file ? req.file.originalname : null;

    const [result] = await pool.execute(`
      INSERT INTO SyllabusDocuments (subject_id, exam_name, exam_date, file_path, original_filename, description, uploaded_by_teacher_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [subject_id, exam_name.trim(), exam_date || null, relativePath, origName, description || null, teacher.id]);

    await logActivity(req.user.id, 'UPLOAD_SYLLABUS', `Published syllabus for ${exam_name}, Subject ${subject_id}`, req.ip);

    return res.status(201).json({
      success: true,
      message: 'Syllabus published successfully.',
      syllabus_id: result.insertId
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function getSyllabusList(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { subject_id } = req.query;

    let sql = `
      SELECT syl.*, s.subject_code, s.subject_name, u.full_name as teacher_name
      FROM SyllabusDocuments syl
      JOIN Subjects s ON syl.subject_id = s.id
      JOIN Teachers t ON syl.uploaded_by_teacher_id = t.id
      JOIN Users u ON t.user_id = u.id
      WHERE (syl.uploaded_by_teacher_id = ? OR syl.subject_id IN (SELECT subject_id FROM TeachingAssignments WHERE teacher_id = ?))
    `;
    const params = [teacher.id, teacher.id];

    if (subject_id) {
      sql += ' AND syl.subject_id = ?';
      params.push(subject_id);
    }
    sql += ' ORDER BY syl.created_at DESC';

    const [list] = await pool.execute(sql, params);
    return res.json({ success: true, list });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// Add Syllabus Unit & Topic (Structured Syllabus for Subject & Study Planner)
async function addSyllabusTopic(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { subject_id, exam_type, unit_name, topic_title, syllabus_id } = req.body;

    if (!subject_id || !unit_name || !topic_title) {
      return res.status(400).json({ success: false, message: 'Subject, Unit name, and Topic title are required.' });
    }

    await assertTeacherAccess(teacher.id, { subjectId: subject_id });

    const [result] = await pool.execute(`
      INSERT INTO SyllabusTopics (syllabus_id, subject_id, exam_type, unit_name, topic_title)
      VALUES (?, ?, ?, ?, ?)
    `, [syllabus_id || null, subject_id, (exam_type || 'MST-1').trim(), unit_name.trim(), topic_title.trim()]);

    await logActivity(req.user.id, 'ADD_SYLLABUS_TOPIC', `Added topic '${topic_title}' under ${unit_name}`, req.ip);

    return res.status(201).json({
      success: true,
      message: 'Syllabus topic added successfully.',
      id: result.insertId
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function getSyllabusTopics(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { subject_id } = req.query;

    let sql = `
      SELECT st.*, s.subject_code, s.subject_name
      FROM SyllabusTopics st
      JOIN Subjects s ON st.subject_id = s.id
      WHERE st.subject_id IN (SELECT subject_id FROM TeachingAssignments WHERE teacher_id = ?)
    `;
    const params = [teacher.id];
    if (subject_id) {
      sql += ' AND st.subject_id = ?';
      params.push(subject_id);
    }
    sql += ' ORDER BY s.subject_code ASC, st.exam_type ASC, st.unit_name ASC, st.id ASC';

    const [topics] = await pool.execute(sql, params);
    return res.json({ success: true, topics });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function deleteSyllabusTopic(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { id } = req.params;

    const [rows] = await pool.execute('SELECT subject_id FROM SyllabusTopics WHERE id = ?', [id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Topic not found.' });

    await assertTeacherAccess(teacher.id, { subjectId: rows[0].subject_id });
    await pool.execute('DELETE FROM SyllabusTopics WHERE id = ?', [id]);
    return res.json({ success: true, message: 'Syllabus topic deleted.' });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

// Create Activity (Assignment, PPT, Notes, Study Material, Practical, Project, Seminar)
async function createActivity(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { subject_id, section_id, activity_type, title, description, deadline, max_marks } = req.body;

    if (!subject_id || !section_id || !title || !deadline) {
      return res.status(400).json({ success: false, message: 'Subject, Section, Title, and Deadline/Date are required.' });
    }

    await assertTeacherAccess(teacher.id, { subjectId: subject_id, sectionId: section_id });

    let attachmentPath = null;
    let attachmentName = null;
    if (req.file) {
      attachmentPath = 'uploads/attachments/' + req.file.filename;
      attachmentName = req.file.originalname;
    }

    const [result] = await pool.execute(`
      INSERT INTO Activities (subject_id, section_id, teacher_id, activity_type, title, description, deadline, max_marks, attachment_path, attachment_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      subject_id,
      section_id,
      teacher.id,
      activity_type || 'Assignment',
      title.trim(),
      description || null,
      deadline,
      max_marks ? parseFloat(max_marks) : 20.0,
      attachmentPath,
      attachmentName
    ]);

    const [students] = await pool.execute('SELECT user_id FROM Students WHERE section_id = ?', [section_id]);
    for (const stu of students) {
      await pool.execute(`
        INSERT INTO Notifications (user_id, title, message, link_url)
        VALUES (?, ?, ?, ?)
      `, [
        stu.user_id,
        `New ${activity_type || 'Assignment'}: ${title}`,
        `A new ${activity_type || 'Assignment'} '${title}' has been posted.`,
        'student/index.html#records'
      ]);
    }

    await logActivity(req.user.id, 'CREATE_ACTIVITY', `Created ${activity_type || 'Assignment'}: ${title}`, req.ip);

    return res.status(201).json({
      success: true,
      message: 'Activity / material published to section successfully.',
      activity_id: result.insertId
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function getTeacherActivities(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);

    const [activities] = await pool.execute(`
      SELECT act.*, s.subject_code, s.subject_name, sec.section_name,
             (SELECT COUNT(*) FROM ActivitySubmissions sub WHERE sub.activity_id = act.id) as total_submissions,
             (SELECT COUNT(*) FROM ActivitySubmissions sub WHERE sub.activity_id = act.id AND sub.status = 'submitted') as pending_evaluation,
             (SELECT COUNT(*) FROM Students stu WHERE stu.section_id = act.section_id) as total_students
      FROM Activities act
      JOIN Subjects s ON act.subject_id = s.id
      JOIN Sections sec ON act.section_id = sec.id
      WHERE act.teacher_id = ?
      ORDER BY act.created_at DESC
    `, [teacher.id]);

    return res.json({ success: true, activities });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function getActivitySubmissions(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { activity_id } = req.params;

    const [actRows] = await pool.execute('SELECT teacher_id FROM Activities WHERE id = ?', [activity_id]);
    if (actRows.length === 0) return res.status(404).json({ success: false, message: 'Activity not found.' });
    if (actRows[0].teacher_id !== teacher.id) {
      return res.status(403).json({ success: false, message: 'Forbidden: You can only view submissions for your own activities.' });
    }

    const [submissions] = await pool.execute(`
      SELECT sub.*, s.enrollment_number, u.full_name as student_name, u.email as student_email
      FROM ActivitySubmissions sub
      JOIN Students s ON sub.student_id = s.id
      JOIN Users u ON s.user_id = u.id
      WHERE sub.activity_id = ?
      ORDER BY sub.submitted_at DESC
    `, [activity_id]);

    return res.json({ success: true, submissions });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function evaluateSubmission(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { submission_id } = req.params;
    const { marks_obtained, teacher_feedback, status } = req.body;

    if (marks_obtained === undefined || marks_obtained === null || marks_obtained === '') {
      return res.status(400).json({ success: false, message: 'Marks obtained are required.' });
    }

    const [subCheck] = await pool.execute(`
      SELECT act.teacher_id, act.max_marks 
      FROM ActivitySubmissions sub
      JOIN Activities act ON sub.activity_id = act.id
      WHERE sub.id = ?
    `, [submission_id]);

    if (subCheck.length === 0) return res.status(404).json({ success: false, message: 'Submission not found.' });
    if (subCheck[0].teacher_id !== teacher.id) {
      return res.status(403).json({ success: false, message: 'Forbidden: You can only evaluate submissions for your own activities.' });
    }

    const marksVal = parseFloat(marks_obtained);
    const maxM = parseFloat(subCheck[0].max_marks || 100);
    if (isNaN(marksVal) || marksVal < 0 || marksVal > maxM) {
      return res.status(400).json({ success: false, message: `Marks must be between 0 and ${maxM}.` });
    }

    const subStatus = status || 'evaluated';

    await pool.execute(`
      UPDATE ActivitySubmissions
      SET marks_obtained = ?, teacher_feedback = ?, evaluated_by_teacher_id = ?, evaluated_at = CURRENT_TIMESTAMP, status = ?
      WHERE id = ?
    `, [marksVal, teacher_feedback || null, teacher.id, subStatus, submission_id]);

    const [subDetails] = await pool.execute(`
      SELECT s.user_id, act.title 
      FROM ActivitySubmissions sub
      JOIN Students s ON sub.student_id = s.id
      JOIN Activities act ON sub.activity_id = act.id
      WHERE sub.id = ?
    `, [submission_id]);

    if (subDetails.length > 0) {
      await pool.execute(`
        INSERT INTO Notifications (user_id, title, message, link_url)
        VALUES (?, ?, ?, ?)
      `, [
        subDetails[0].user_id,
        'Submission Evaluated',
        `Your submission for '${subDetails[0].title}' has been evaluated. Score: ${marksVal}/${maxM}.`,
        'student/index.html#records'
      ]);
    }

    await logActivity(req.user.id, 'EVALUATE_SUBMISSION', `Evaluated submission ID ${submission_id} (Score: ${marksVal})`, req.ip);

    return res.json({
      success: true,
      message: 'Submission successfully evaluated and feedback recorded.'
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// =====================================================================
// 6. TEACHER REMARKS & PERFORMANCE REPORTS
// =====================================================================

async function addRemark(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { student_id, subject_id, remark_category, remark_text, improvement_suggestion } = req.body;

    if (!student_id || !subject_id || !remark_text) {
      return res.status(400).json({ success: false, message: 'Student, Subject, and Remark text are required.' });
    }

    // Verify student section & teacher assignment for that subject + section
    const [stu] = await pool.execute('SELECT user_id, section_id FROM Students WHERE id = ?', [student_id]);
    if (stu.length === 0) return res.status(404).json({ success: false, message: 'Student not found.' });

    await assertTeacherAccess(teacher.id, { subjectId: subject_id, sectionId: stu[0].section_id });

    const [result] = await pool.execute(`
      INSERT INTO TeacherRemarks (teacher_id, student_id, subject_id, remark_category, remark_text, improvement_suggestion)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [
      teacher.id,
      student_id,
      subject_id,
      remark_category || 'Academic',
      remark_text.trim(),
      improvement_suggestion ? improvement_suggestion.trim() : null
    ]);

    await pool.execute(`
      INSERT INTO Notifications (user_id, title, message, link_url)
      VALUES (?, ?, ?, ?)
    `, [
      stu[0].user_id,
      `New ${remark_category || 'Academic'} Remark`,
      'Your teacher has posted feedback for you.',
      'student/index.html#remarks'
    ]);

    await logActivity(req.user.id, 'ADD_REMARK', `Added ${remark_category || 'Academic'} remark for student ID ${student_id}`, req.ip);

    return res.status(201).json({
      success: true,
      message: 'Remark added successfully.',
      remark_id: result.insertId
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

async function getRemarks(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { student_id, subject_id } = req.query;
    let sql = `
      SELECT tr.*, u.full_name as student_name, s.enrollment_number, sub.subject_name, sub.subject_code,
             tu.full_name as teacher_name
      FROM TeacherRemarks tr
      JOIN Students s ON tr.student_id = s.id
      JOIN Users u ON s.user_id = u.id
      JOIN Subjects sub ON tr.subject_id = sub.id
      JOIN Teachers t ON tr.teacher_id = t.id
      JOIN Users tu ON t.user_id = tu.id
      WHERE tr.teacher_id = ?
    `;
    const params = [teacher.id];

    if (student_id) {
      sql += ' AND tr.student_id = ?';
      params.push(student_id);
    }
    if (subject_id) {
      sql += ' AND tr.subject_id = ?';
      params.push(subject_id);
    }
    sql += ' ORDER BY tr.created_at DESC';

    const [remarks] = await pool.execute(sql, params);
    return res.json({ success: true, remarks });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function getAcademicReport(req, res) {
  try {
    const teacher = await getTeacherRecord(req.user.id);
    const { section_id, subject_id } = req.query;

    if (!section_id) {
      return res.status(400).json({ success: false, message: 'Section ID is required for generating report.' });
    }

    await assertTeacherAccess(teacher.id, { sectionId: section_id, subjectId: subject_id || null });

    const [students] = await pool.execute(`
      SELECT s.id as student_id, s.enrollment_number, u.full_name, u.email
      FROM Students s
      JOIN Users u ON s.user_id = u.id
      WHERE s.section_id = ?
      ORDER BY s.enrollment_number ASC
    `, [section_id]);

    if (students.length === 0) {
      return res.json({ success: true, report: [], classSummary: null });
    }

    // Scope attendance to teacher's assigned subject(s) in this section using shared attendanceHelper
    let targetSubjectIds = [];
    if (subject_id) {
      targetSubjectIds = [parseInt(subject_id, 10)];
    } else {
      const [taSubjs] = await pool.execute(
        'SELECT subject_id FROM TeachingAssignments WHERE teacher_id = ? AND section_id = ?',
        [teacher.id, section_id]
      );
      targetSubjectIds = taSubjs.map(r => r.subject_id);
    }

    const attMap = await getSectionReportAttendanceMap(section_id, targetSubjectIds);

    let marksSql = `
      SELECT m.student_id, ass.exam_type, m.marks_obtained, ass.max_marks, m.status, sub.subject_code, sub.subject_name
      FROM Marks m
      JOIN Assessments ass ON m.assessment_id = ass.id
      JOIN Subjects sub ON ass.subject_id = sub.id
      WHERE ass.section_id = ?
    `;
    const marksParams = [section_id];
    if (subject_id) {
      marksSql += ' AND ass.subject_id = ?';
      marksParams.push(subject_id);
    } else {
      marksSql += ' AND ass.subject_id IN (SELECT subject_id FROM TeachingAssignments WHERE teacher_id = ? AND section_id = ?)';
      marksParams.push(teacher.id, section_id);
    }

    const [marksRows] = await pool.execute(marksSql, marksParams);

    const marksMap = {};
    marksRows.forEach(m => {
      if (!marksMap[m.student_id]) marksMap[m.student_id] = [];
      marksMap[m.student_id].push(m);
    });

    let supportCount = 0;
    let totalAttSum = 0;
    let attStudentCount = 0;

    const report = students.map(s => {
      const att = attMap[s.student_id] || { conducted: 0, present: 0, percentage: null, displayPercentage: 'Not Available' };
      const marks = marksMap[s.student_id] || [];

      if (att.conducted > 0 && att.percentage !== null) {
        totalAttSum += att.percentage;
        attStudentCount++;
      }

      const lowAttendance = att.conducted > 0 && att.percentage < 75.0;
      const avgMarkPct = marks.length > 0
        ? marks.reduce((acc, m) => acc + (parseFloat(m.marks_obtained) / parseFloat(m.max_marks || 40)) * 100, 0) / marks.length
        : null;
      const lowMarks = avgMarkPct !== null && avgMarkPct < 50.0;

      const needsSupport = lowAttendance || lowMarks;
      if (needsSupport) supportCount++;

      const supportReasons = [];
      if (lowAttendance) supportReasons.push(`Low Attendance (${att.percentage}%)`);
      if (lowMarks) supportReasons.push(`Low Exam Avg (${avgMarkPct.toFixed(1)}%)`);

      return {
        student_id: s.student_id,
        enrollment_number: s.enrollment_number,
        full_name: s.full_name,
        email: s.email,
        attendance: att,
        marks,
        avgMarkPct: avgMarkPct !== null ? parseFloat(avgMarkPct.toFixed(1)) : null,
        needsSupport,
        supportReasons
      };
    });

    const classSummary = {
      totalStudents: students.length,
      avgAttendance: attStudentCount > 0 ? parseFloat((totalAttSum / attStudentCount).toFixed(2)) : null,
      studentsNeedingSupport: supportCount
    };

    return res.json({ success: true, report, classSummary });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

module.exports = {
  getDashboardStats,
  createAcademicSession,
  createSemester,
  createSection,
  createSubject,
  assignSubjectToSection,
  getClassesAndSubjects,
  addTimetableEntry,
  deleteTimetableEntry,
  addStudent,
  previewStudentImport,
  confirmStudentImport,
  updateStudentEnrollmentDate,
  getStudents,
  getStudentAcademicRecord,
  getAttendanceSheet,
  saveAttendance,
  getAttendanceSummary,
  getMarksSheet,
  saveMarks,
  uploadSyllabus,
  getSyllabusList,
  addSyllabusTopic,
  getSyllabusTopics,
  deleteSyllabusTopic,
  createActivity,
  getTeacherActivities,
  getActivitySubmissions,
  evaluateSubmission,
  addRemark,
  getRemarks,
  getAcademicReport
};
