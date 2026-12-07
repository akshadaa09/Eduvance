const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');
const { JWT_SECRET } = require('../middleware/authMiddleware');

// Log user activity
async function logActivity(userId, action, details, ip) {
  try {
    await pool.execute(
      'INSERT INTO ActivityLogs (user_id, action, details, ip_address) VALUES (?, ?, ?, ?)',
      [userId || null, action, details || '', ip || null]
    );
  } catch (err) {
    console.error('Failed to write activity log:', err.message);
  }
}

// 1. Register Teacher
async function registerTeacher(req, res) {
  const connection = await pool.getConnection();
  try {
    const { full_name, email, faculty_id, department, password } = req.body;

    if (process.env.INSTITUTION_SETUP_CODE && req.body.setup_code !== process.env.INSTITUTION_SETUP_CODE) {
      return res.status(403).json({ success: false, message: 'Invalid institution authorization code.' });
    }

    if (!full_name || !email || !faculty_id || !department || !password) {
      return res.status(400).json({ success: false, message: 'All fields are required.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters long.' });
    }

    await connection.beginTransaction();

    // Check email uniqueness
    const [existingUsers] = await connection.execute('SELECT id FROM Users WHERE email = ?', [email.trim().toLowerCase()]);
    if (existingUsers.length > 0) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'An account with this email already exists.' });
    }

    // Check faculty_id uniqueness
    const [existingFaculty] = await connection.execute('SELECT id FROM Teachers WHERE faculty_id = ?', [faculty_id.trim()]);
    if (existingFaculty.length > 0) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'Faculty ID already registered. Please check your ID.' });
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    // Insert User
    const [userResult] = await connection.execute(
      'INSERT INTO Users (email, password_hash, role, full_name) VALUES (?, ?, ?, ?)',
      [email.trim().toLowerCase(), passwordHash, 'teacher', full_name.trim()]
    );
    const userId = userResult.insertId;

    // Insert Teacher record
    const [teacherResult] = await connection.execute(
      'INSERT INTO Teachers (user_id, faculty_id, department) VALUES (?, ?, ?)',
      [userId, faculty_id.trim(), department.trim()]
    );

    await connection.commit();

    await logActivity(userId, 'TEACHER_REGISTERED', `Teacher registered: ${full_name} (${faculty_id})`, req.ip);

    return res.status(201).json({
      success: true,
      message: 'Teacher registered successfully. Please proceed to login.'
    });
  } catch (error) {
    await connection.rollback();
    console.error('Register Teacher Error:', error);
    return res.status(500).json({ success: false, message: 'Server error during registration: ' + error.message });
  } finally {
    connection.release();
  }
}

// 2. Activate / Register Pre-Enrolled Student Account
// Rule: Students cannot join arbitrary classes themselves; verifies Enrollment Number + Email against uploaded roster.
async function registerStudent(req, res) {
  const connection = await pool.getConnection();
  try {
    const { enrollment_number, email, password, full_name } = req.body;

    if (!enrollment_number || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Enrollment Number, Email ID, and Password are required to activate your student account.'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters long.' });
    }

    const cleanEnroll = enrollment_number.trim().toUpperCase();
    const cleanEmail = email.trim().toLowerCase();

    await connection.beginTransaction();

    // Look up pre-enrolled student record by Enrollment Number + Email ID
    const [matched] = await connection.execute(`
      SELECT s.id as student_id, s.user_id, s.enrollment_number, s.account_status,
             s.academic_session_id, s.semester_id, s.section_id,
             u.email, u.full_name, sec.section_name, sem.semester_number, sess.session_name
      FROM Students s
      JOIN Users u ON s.user_id = u.id
      JOIN Sections sec ON s.section_id = sec.id
      JOIN Semesters sem ON s.semester_id = sem.id
      JOIN AcademicSessions sess ON s.academic_session_id = sess.id
      WHERE UPPER(s.enrollment_number) = ? AND LOWER(u.email) = ?
    `, [cleanEnroll, cleanEmail]);

    if (matched.length === 0) {
      await connection.rollback();
      return res.status(403).json({
        success: false,
        message: 'Verification failed: No pre-enrolled student record matches this Enrollment Number and Email ID. Please contact your teacher to be added to your class roster first.'
      });
    }

    const studentRecord = matched[0];

    if (studentRecord.account_status === 'Active') {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'This student account is already active. Please proceed to login.'
      });
    }

    // Activate existing user & student record (do NOT create a duplicate profile or touch official_enrollment_date)
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    await connection.execute(
      'UPDATE Users SET password_hash = ?, full_name = COALESCE(NULLIF(?, ""), full_name) WHERE id = ?',
      [passwordHash, full_name ? full_name.trim() : '', studentRecord.user_id]
    );

    await connection.execute(
      'UPDATE Students SET account_status = "Active", activated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [studentRecord.student_id]
    );

    await connection.commit();

    await logActivity(
      studentRecord.user_id,
      'STUDENT_ACTIVATED',
      `Student activated account: ${studentRecord.full_name} (${cleanEnroll}) - Sec ${studentRecord.section_name}`,
      req.ip
    );

    return res.status(200).json({
      success: true,
      message: `Account verified and activated for ${studentRecord.full_name} (Section ${studentRecord.section_name}, Semester ${studentRecord.semester_number}). Please log in.`
    });
  } catch (error) {
    await connection.rollback();
    console.error('Activate Student Error:', error);
    return res.status(500).json({ success: false, message: 'Server error during student activation: ' + error.message });
  } finally {
    connection.release();
  }
}

// Lookup pre-enrolled student info by Enrollment Number & Email (read-only verification helper)
async function checkPreEnrollment(req, res) {
  try {
    const { enrollment_number, email } = req.query;
    if (!enrollment_number || !email) {
      return res.status(400).json({ success: false, message: 'Enrollment Number and Email ID are required.' });
    }

    const [rows] = await pool.execute(`
      SELECT s.enrollment_number, s.account_status, DATE_FORMAT(s.official_enrollment_date, '%Y-%m-%d') as official_enrollment_date,
             u.full_name, u.email, sec.section_name, sem.semester_number, sess.session_name
      FROM Students s
      JOIN Users u ON s.user_id = u.id
      JOIN Sections sec ON s.section_id = sec.id
      JOIN Semesters sem ON s.semester_id = sem.id
      JOIN AcademicSessions sess ON s.academic_session_id = sess.id
      WHERE UPPER(s.enrollment_number) = ? AND LOWER(u.email) = ?
    `, [enrollment_number.trim().toUpperCase(), email.trim().toLowerCase()]);

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No matching pre-enrolled student record found in the institutional roster.'
      });
    }

    return res.json({ success: true, student: rows[0] });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// 3. Register Parent (Direct linking using child's enrollment number)
async function registerParent(req, res) {
  const connection = await pool.getConnection();
  try {
    const { parent_name, email, mobile_number, student_enrollment, password, relationship } = req.body;

    if (!parent_name || !email || !mobile_number || !student_enrollment || !password) {
      return res.status(400).json({ success: false, message: 'All fields including child enrollment number are required.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters long.' });
    }

    await connection.beginTransaction();

    // Verify student exists by enrollment number
    const [studentRows] = await connection.execute(
      `SELECT s.id, s.enrollment_number, u.full_name as student_name 
       FROM Students s 
       JOIN Users u ON s.user_id = u.id 
       WHERE s.enrollment_number = ?`,
      [student_enrollment.trim().toUpperCase()]
    );

    if (studentRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({
        success: false,
        message: `Student with enrollment number '${student_enrollment}' was not found. Please ensure the student has registered first.`
      });
    }

    const studentRecord = studentRows[0];

    // Check email uniqueness
    const [existingUsers] = await connection.execute('SELECT id FROM Users WHERE email = ?', [email.trim().toLowerCase()]);
    if (existingUsers.length > 0) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'An account with this email already exists.' });
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    // Insert User
    const [userResult] = await connection.execute(
      'INSERT INTO Users (email, password_hash, role, full_name, phone) VALUES (?, ?, ?, ?, ?)',
      [email.trim().toLowerCase(), passwordHash, 'parent', parent_name.trim(), mobile_number.trim()]
    );
    const userId = userResult.insertId;

    // Insert Parent record
    const [parentResult] = await connection.execute(
      'INSERT INTO Parents (user_id, mobile_number) VALUES (?, ?)',
      [userId, mobile_number.trim()]
    );
    const parentId = parentResult.insertId;

    // Link Parent to Student
    await connection.execute(
      'INSERT INTO ParentStudent (parent_id, student_id, relationship) VALUES (?, ?, ?)',
      [parentId, studentRecord.id, relationship || 'Parent']
    );

    await connection.commit();

    await logActivity(
      userId,
      'PARENT_REGISTERED',
      `Parent registered: ${parent_name} linked to child ${studentRecord.student_name} (${studentRecord.enrollment_number})`,
      req.ip
    );

    return res.status(201).json({
      success: true,
      message: `Parent account created and successfully linked to student ${studentRecord.student_name} (${studentRecord.enrollment_number}). Please login.`
    });
  } catch (error) {
    await connection.rollback();
    console.error('Register Parent Error:', error);
    return res.status(500).json({ success: false, message: 'Server error during parent registration: ' + error.message });
  } finally {
    connection.release();
  }
}

// 4. User Login (Supports Email or Faculty ID / Enrollment Number; Backend determines role)
async function login(req, res) {
  try {
    const { email, identifier, password } = req.body;
    const loginInput = (identifier || email || '').trim();

    if (!loginInput || !password) {
      return res.status(400).json({ success: false, message: 'Email/User ID and password are required.' });
    }

    let users = [];
    if (loginInput.includes('@')) {
      [users] = await pool.execute('SELECT * FROM Users WHERE email = ?', [loginInput.toLowerCase()]);
    } else {
      // Check Faculty ID (Teachers) or Enrollment Number (Students)
      [users] = await pool.execute(`
        SELECT u.* FROM Users u
        LEFT JOIN Teachers t ON u.id = t.user_id
        LEFT JOIN Students s ON u.id = s.user_id
        WHERE LOWER(t.faculty_id) = LOWER(?) OR LOWER(s.enrollment_number) = LOWER(?)
        LIMIT 1
      `, [loginInput, loginInput]);
    }

    if (users.length === 0) {
      return res.status(401).json({ success: false, message: 'Invalid credentials. Account not found.' });
    }

    const user = users[0];

    if (!user.password_hash) {
      return res.status(403).json({
        success: false,
        message: 'Your student account is Pending Activation. Please activate your account using your Enrollment Number and Email ID on the Registration / Activation page.'
      });
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid credentials. Please check your password.' });
    }

    // Fetch role-specific details
    let profileData = {};
    if (user.role === 'teacher') {
      const [teachers] = await pool.execute('SELECT * FROM Teachers WHERE user_id = ?', [user.id]);
      if (teachers.length > 0) profileData = teachers[0];
    } else if (user.role === 'student') {
      const [students] = await pool.execute(`
        SELECT s.*, sec.section_name, sem.semester_number, sem.semester_name, sess.session_name 
        FROM Students s
        JOIN Sections sec ON s.section_id = sec.id
        JOIN Semesters sem ON s.semester_id = sem.id
        JOIN AcademicSessions sess ON s.academic_session_id = sess.id
        WHERE s.user_id = ?
      `, [user.id]);
      if (students.length > 0) profileData = students[0];
    } else if (user.role === 'parent') {
      const [parents] = await pool.execute(`
        SELECT p.*, ps.student_id, ps.relationship, s.enrollment_number, u.full_name as student_name
        FROM Parents p
        JOIN ParentStudent ps ON p.id = ps.parent_id
        JOIN Students s ON ps.student_id = s.id
        JOIN Users u ON s.user_id = u.id
        WHERE p.user_id = ?
      `, [user.id]);
      if (parents.length > 0) profileData = parents[0];
    }

    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        role: user.role,
        full_name: user.full_name,
        profile_id: profileData.id || null
      },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    await logActivity(user.id, 'USER_LOGIN', `Logged in via ${user.role} portal`, req.ip);

    return res.json({
      success: true,
      message: 'Login successful.',
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        full_name: user.full_name,
        profile: profileData
      }
    });
  } catch (error) {
    console.error('Login Error:', error);
    return res.status(500).json({ success: false, message: 'Server login error: ' + error.message });
  }
}

// 5. Get Current User Info
async function getMe(req, res) {
  try {
    const userId = req.user.id;
    const [users] = await pool.execute('SELECT id, email, role, full_name, phone, created_at FROM Users WHERE id = ?', [userId]);
    if (users.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const user = users[0];
    let profileData = {};

    if (user.role === 'teacher') {
      const [teachers] = await pool.execute('SELECT * FROM Teachers WHERE user_id = ?', [user.id]);
      if (teachers.length > 0) profileData = teachers[0];
    } else if (user.role === 'student') {
      const [students] = await pool.execute(`
        SELECT s.*, sec.section_name, sem.semester_number, sem.semester_name, sess.session_name 
        FROM Students s
        JOIN Sections sec ON s.section_id = sec.id
        JOIN Semesters sem ON s.semester_id = sem.id
        JOIN AcademicSessions sess ON s.academic_session_id = sess.id
        WHERE s.user_id = ?
      `, [user.id]);
      if (students.length > 0) profileData = students[0];
    } else if (user.role === 'parent') {
      const [parents] = await pool.execute(`
        SELECT p.*, ps.student_id, ps.relationship, s.enrollment_number, u.full_name as student_name
        FROM Parents p
        JOIN ParentStudent ps ON p.id = ps.parent_id
        JOIN Students s ON ps.student_id = s.id
        JOIN Users u ON s.user_id = u.id
        WHERE p.user_id = ?
      `, [user.id]);
      if (parents.length > 0) profileData = parents[0];
    }

    return res.json({
      success: true,
      user: {
        ...user,
        profile: profileData
      }
    });
  } catch (error) {
    console.error('GetMe Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to retrieve profile: ' + error.message });
  }
}

// 6. Get Registration Dropdowns (Sessions, Semesters, Sections)
async function getRegistrationData(req, res) {
  try {
    const [sessions] = await pool.execute('SELECT id, session_name, is_active FROM AcademicSessions ORDER BY id DESC');
    const [semesters] = await pool.execute('SELECT id, semester_number, semester_name FROM Semesters ORDER BY semester_number ASC');
    const [sections] = await pool.execute(`
      SELECT sec.id, sec.section_name, sec.academic_session_id, sec.semester_id, 
             sem.semester_number, sess.session_name
      FROM Sections sec
      JOIN Semesters sem ON sec.semester_id = sem.id
      JOIN AcademicSessions sess ON sec.academic_session_id = sess.id
      ORDER BY sess.session_name DESC, sem.semester_number ASC, sec.section_name ASC
    `);

    return res.json({
      success: true,
      data: {
        sessions,
        semesters,
        sections
      }
    });
  } catch (error) {
    console.error('GetRegistrationData Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch dropdown data: ' + error.message });
  }
}

module.exports = {
  registerTeacher,
  registerStudent,
  checkPreEnrollment,
  registerParent,
  login,
  getMe,
  getRegistrationData,
  logActivity
};
