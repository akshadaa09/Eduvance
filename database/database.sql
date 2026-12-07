-- =====================================================================
-- AI-POWERED STUDENT PERFORMANCE MANAGEMENT SYSTEM (SPMS)
-- Database: eduvance_spms
-- STRICT RULE: Clean schema with NO demo users or fake sample data.
-- =====================================================================

CREATE DATABASE IF NOT EXISTS eduvance_spms CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE eduvance_spms;

-- 1. Core Users Table
CREATE TABLE IF NOT EXISTS Users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(191) NOT NULL UNIQUE,
    password_hash VARCHAR(255) DEFAULT NULL,
    role ENUM('teacher', 'student', 'parent') NOT NULL,
    full_name VARCHAR(150) NOT NULL,
    phone VARCHAR(20) DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_user_role (role),
    INDEX idx_user_email (email)
) ENGINE=InnoDB;

-- 2. Academic Sessions (e.g., 2024-2025)
CREATE TABLE IF NOT EXISTS AcademicSessions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    session_name VARCHAR(50) NOT NULL UNIQUE,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 3. Semesters (1 to 8)
CREATE TABLE IF NOT EXISTS Semesters (
    id INT AUTO_INCREMENT PRIMARY KEY,
    semester_number INT NOT NULL UNIQUE,
    semester_name VARCHAR(50) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 4. Sections (Linked to Academic Session and Semester)
CREATE TABLE IF NOT EXISTS Sections (
    id INT AUTO_INCREMENT PRIMARY KEY,
    academic_session_id INT NOT NULL,
    semester_id INT NOT NULL,
    section_name VARCHAR(20) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_session_sem_section (academic_session_id, semester_id, section_name),
    FOREIGN KEY (academic_session_id) REFERENCES AcademicSessions(id) ON DELETE CASCADE,
    FOREIGN KEY (semester_id) REFERENCES Semesters(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 5. Subjects
CREATE TABLE IF NOT EXISTS Subjects (
    id INT AUTO_INCREMENT PRIMARY KEY,
    subject_code VARCHAR(30) NOT NULL UNIQUE,
    subject_name VARCHAR(150) NOT NULL,
    semester_id INT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (semester_id) REFERENCES Semesters(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- 6. Teachers Table (Linked to Users)
CREATE TABLE IF NOT EXISTS Teachers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL UNIQUE,
    faculty_id VARCHAR(50) NOT NULL UNIQUE,
    department VARCHAR(100) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES Users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 7. Students Table (Linked to Users, Academic Session, Semester, Section)
CREATE TABLE IF NOT EXISTS Students (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL UNIQUE,
    enrollment_number VARCHAR(50) NOT NULL UNIQUE,
    academic_session_id INT NOT NULL,
    semester_id INT NOT NULL,
    section_id INT NOT NULL,
    official_enrollment_date DATE NOT NULL,
    account_status ENUM('Pending Activation', 'Active') NOT NULL DEFAULT 'Pending Activation',
    activated_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES Users(id) ON DELETE CASCADE,
    FOREIGN KEY (academic_session_id) REFERENCES AcademicSessions(id) ON DELETE RESTRICT,
    FOREIGN KEY (semester_id) REFERENCES Semesters(id) ON DELETE RESTRICT,
    FOREIGN KEY (section_id) REFERENCES Sections(id) ON DELETE RESTRICT,
    INDEX idx_student_enrollment (enrollment_number),
    INDEX idx_student_section (section_id)
) ENGINE=InnoDB;

-- 8. Parents Table (Linked to Users)
CREATE TABLE IF NOT EXISTS Parents (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL UNIQUE,
    mobile_number VARCHAR(20) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES Users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 9. ParentStudent Mapping Table
CREATE TABLE IF NOT EXISTS ParentStudent (
    id INT AUTO_INCREMENT PRIMARY KEY,
    parent_id INT NOT NULL,
    student_id INT NOT NULL,
    relationship VARCHAR(50) DEFAULT 'Parent',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_parent_student (parent_id, student_id),
    FOREIGN KEY (parent_id) REFERENCES Parents(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES Students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 10. Teaching Assignments (Connects Teacher, Subject, Section, Session)
CREATE TABLE IF NOT EXISTS TeachingAssignments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    teacher_id INT NOT NULL,
    subject_id INT NOT NULL,
    section_id INT NOT NULL,
    academic_session_id INT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_teacher_subject_section (teacher_id, subject_id, section_id, academic_session_id),
    FOREIGN KEY (teacher_id) REFERENCES Teachers(id) ON DELETE CASCADE,
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE CASCADE,
    FOREIGN KEY (section_id) REFERENCES Sections(id) ON DELETE CASCADE,
    FOREIGN KEY (academic_session_id) REFERENCES AcademicSessions(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 11. Student Enrollments in Subjects
CREATE TABLE IF NOT EXISTS Enrollments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    subject_id INT NOT NULL,
    academic_session_id INT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_student_subject_session (student_id, subject_id, academic_session_id),
    FOREIGN KEY (student_id) REFERENCES Students(id) ON DELETE CASCADE,
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE CASCADE,
    FOREIGN KEY (academic_session_id) REFERENCES AcademicSessions(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 12. Assessments (MST-1, MST-2, Final, etc. per Subject & Section)
CREATE TABLE IF NOT EXISTS Assessments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    subject_id INT NOT NULL,
    section_id INT NOT NULL,
    teacher_id INT NOT NULL,
    exam_type VARCHAR(50) NOT NULL,
    max_marks DECIMAL(5, 2) NOT NULL DEFAULT 40.00,
    exam_date DATE DEFAULT NULL,
    is_published BOOLEAN DEFAULT FALSE,
    published_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_subject_section_exam (subject_id, section_id, exam_type),
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE CASCADE,
    FOREIGN KEY (section_id) REFERENCES Sections(id) ON DELETE CASCADE,
    FOREIGN KEY (teacher_id) REFERENCES Teachers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 13. Marks Table
CREATE TABLE IF NOT EXISTS Marks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    assessment_id INT NOT NULL,
    student_id INT NOT NULL,
    marks_obtained DECIMAL(5, 2) NOT NULL,
    status ENUM('draft', 'published') DEFAULT 'draft',
    remarks VARCHAR(255) DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_assessment_student (assessment_id, student_id),
    FOREIGN KEY (assessment_id) REFERENCES Assessments(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES Students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 14. Attendance Sessions
CREATE TABLE IF NOT EXISTS AttendanceSessions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    subject_id INT NOT NULL,
    section_id INT NOT NULL,
    teacher_id INT NOT NULL,
    class_date DATE NOT NULL,
    status ENUM('conducted', 'cancelled') NOT NULL DEFAULT 'conducted',
    slot VARCHAR(50) DEFAULT 'Regular',
    remarks VARCHAR(255) DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE CASCADE,
    FOREIGN KEY (section_id) REFERENCES Sections(id) ON DELETE CASCADE,
    FOREIGN KEY (teacher_id) REFERENCES Teachers(id) ON DELETE CASCADE,
    INDEX idx_attendance_date (class_date)
) ENGINE=InnoDB;

-- 15. Attendance Records
CREATE TABLE IF NOT EXISTS Attendance (
    id INT AUTO_INCREMENT PRIMARY KEY,
    session_id INT NOT NULL,
    student_id INT NOT NULL,
    status ENUM('Present', 'Absent') NOT NULL,
    remarks VARCHAR(255) DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_session_student (session_id, student_id),
    FOREIGN KEY (session_id) REFERENCES AttendanceSessions(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES Students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 16. MST & Exam Syllabus Documents
CREATE TABLE IF NOT EXISTS SyllabusDocuments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    subject_id INT NOT NULL,
    section_id INT DEFAULT NULL,
    exam_name VARCHAR(100) NOT NULL,
    exam_date DATE DEFAULT NULL,
    file_path VARCHAR(255) DEFAULT NULL,
    original_filename VARCHAR(255) DEFAULT NULL,
    description TEXT DEFAULT NULL,
    uploaded_by_teacher_id INT NOT NULL,
    is_published BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE CASCADE,
    FOREIGN KEY (uploaded_by_teacher_id) REFERENCES Teachers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 17. Assignments, PPTs, Notes and Academic Activities
CREATE TABLE IF NOT EXISTS Activities (
    id INT AUTO_INCREMENT PRIMARY KEY,
    subject_id INT NOT NULL,
    section_id INT NOT NULL,
    teacher_id INT NOT NULL,
    activity_type VARCHAR(50) NOT NULL DEFAULT 'Assignment',
    title VARCHAR(200) NOT NULL,
    description TEXT DEFAULT NULL,
    deadline DATETIME NOT NULL,
    max_marks DECIMAL(5, 2) DEFAULT 20.00,
    attachment_path VARCHAR(255) DEFAULT NULL,
    attachment_name VARCHAR(255) DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE CASCADE,
    FOREIGN KEY (section_id) REFERENCES Sections(id) ON DELETE CASCADE,
    FOREIGN KEY (teacher_id) REFERENCES Teachers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 18. Student Activity Submissions
CREATE TABLE IF NOT EXISTS ActivitySubmissions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    activity_id INT NOT NULL,
    student_id INT NOT NULL,
    file_path VARCHAR(255) DEFAULT NULL,
    original_filename VARCHAR(255) DEFAULT NULL,
    submission_text TEXT DEFAULT NULL,
    submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    marks_obtained DECIMAL(5, 2) DEFAULT NULL,
    teacher_feedback TEXT DEFAULT NULL,
    evaluated_by_teacher_id INT DEFAULT NULL,
    evaluated_at TIMESTAMP NULL DEFAULT NULL,
    status ENUM('submitted', 'evaluated', 'resubmit_requested') DEFAULT 'submitted',
    UNIQUE KEY uk_activity_student (activity_id, student_id),
    FOREIGN KEY (activity_id) REFERENCES Activities(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES Students(id) ON DELETE CASCADE,
    FOREIGN KEY (evaluated_by_teacher_id) REFERENCES Teachers(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- 19. Teacher Academic Remarks
CREATE TABLE IF NOT EXISTS TeacherRemarks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    teacher_id INT NOT NULL,
    student_id INT NOT NULL,
    subject_id INT NOT NULL,
    remark_category VARCHAR(50) DEFAULT 'Academic',
    remark_text TEXT NOT NULL,
    improvement_suggestion TEXT DEFAULT NULL,
    is_published BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (teacher_id) REFERENCES Teachers(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES Students(id) ON DELETE CASCADE,
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 20. Backlog Records (Explicitly verified, never automatically generated)
CREATE TABLE IF NOT EXISTS BacklogRecords (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    subject_id INT NOT NULL,
    semester_id INT NOT NULL,
    status ENUM('active', 'cleared') DEFAULT 'active',
    verified_by_teacher_id INT NOT NULL,
    verified_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    remarks TEXT DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES Students(id) ON DELETE CASCADE,
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE CASCADE,
    FOREIGN KEY (semester_id) REFERENCES Semesters(id) ON DELETE CASCADE,
    FOREIGN KEY (verified_by_teacher_id) REFERENCES Teachers(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- 21. Notifications Table
CREATE TABLE IF NOT EXISTS Notifications (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    title VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    link_url VARCHAR(255) DEFAULT NULL,
    is_read BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES Users(id) ON DELETE CASCADE,
    INDEX idx_user_notification (user_id, is_read)
) ENGINE=InnoDB;

-- 22. Activity Logs (Audit trail for important actions)
CREATE TABLE IF NOT EXISTS ActivityLogs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT DEFAULT NULL,
    action VARCHAR(100) NOT NULL,
    details TEXT DEFAULT NULL,
    ip_address VARCHAR(50) DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES Users(id) ON DELETE SET NULL,
    INDEX idx_log_action (action)
) ENGINE=InnoDB;

-- 23. Class Timetables
CREATE TABLE IF NOT EXISTS ClassTimetables (
    id INT AUTO_INCREMENT PRIMARY KEY,
    section_id INT NOT NULL,
    subject_id INT NOT NULL,
    teacher_id INT NOT NULL,
    day_of_week ENUM('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday') NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    room_number VARCHAR(50) DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (section_id) REFERENCES Sections(id) ON DELETE CASCADE,
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE CASCADE,
    FOREIGN KEY (teacher_id) REFERENCES Teachers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 24. Syllabus Topics (Organized by Units & Topics for Academic View and Study Planner)
CREATE TABLE IF NOT EXISTS SyllabusTopics (
    id INT AUTO_INCREMENT PRIMARY KEY,
    syllabus_id INT DEFAULT NULL,
    subject_id INT NOT NULL,
    exam_type VARCHAR(50) NOT NULL DEFAULT 'MST-1',
    unit_name VARCHAR(150) NOT NULL,
    topic_title VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (syllabus_id) REFERENCES SyllabusDocuments(id) ON DELETE SET NULL,
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 25. Study Planner: Personal Study Goals & Learning Roadmaps
CREATE TABLE IF NOT EXISTS StudyGoals (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    goal_type ENUM('daily', 'weekly') NOT NULL DEFAULT 'daily',
    category VARCHAR(60) NOT NULL DEFAULT 'Academic Subject',
    subject_id INT DEFAULT NULL,
    title VARCHAR(200) NOT NULL,
    description TEXT DEFAULT NULL,
    knowledge_level ENUM('Beginner', 'Intermediate', 'Advanced') DEFAULT 'Beginner',
    duration_days INT DEFAULT NULL,
    daily_study_hours DECIMAL(4, 2) DEFAULT 2.00,
    specific_requirements TEXT DEFAULT NULL,
    ai_summary TEXT DEFAULT NULL,
    is_roadmap BOOLEAN DEFAULT FALSE,
    target_hours DECIMAL(5, 2) NOT NULL DEFAULT 2.00,
    target_date DATE DEFAULT NULL,
    priority ENUM('High', 'Medium', 'Low') NOT NULL DEFAULT 'Medium',
    status VARCHAR(30) NOT NULL DEFAULT 'active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES Students(id) ON DELETE CASCADE,
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- 26. Study Planner: Learning Roadmap Phases / Milestones
CREATE TABLE IF NOT EXISTS RoadmapPhases (
    id INT AUTO_INCREMENT PRIMARY KEY,
    goal_id INT NOT NULL,
    phase_number INT NOT NULL,
    title VARCHAR(200) NOT NULL,
    description TEXT DEFAULT NULL,
    milestone_summary VARCHAR(255) DEFAULT NULL,
    estimated_hours DECIMAL(5, 2) DEFAULT 0.00,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (goal_id) REFERENCES StudyGoals(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 27. Study Planner: Scheduled Study Tasks & Roadmap Steps
CREATE TABLE IF NOT EXISTS StudyTasks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    goal_id INT DEFAULT NULL,
    phase_id INT DEFAULT NULL,
    subject_id INT DEFAULT NULL,
    syllabus_topic_id INT DEFAULT NULL,
    category VARCHAR(60) NOT NULL DEFAULT 'Academic Subject',
    title VARCHAR(255) NOT NULL,
    notes TEXT DEFAULT NULL,
    day_number INT DEFAULT NULL,
    task_type VARCHAR(50) DEFAULT 'Concept',
    importance_level VARCHAR(20) DEFAULT 'Core',
    why_included TEXT DEFAULT NULL,
    scheduled_date DATE NOT NULL,
    scheduled_time TIME DEFAULT NULL,
    planned_duration_minutes INT NOT NULL DEFAULT 45,
    actual_duration_minutes INT NOT NULL DEFAULT 0,
    status ENUM('pending', 'completed') NOT NULL DEFAULT 'pending',
    is_ai_suggested BOOLEAN DEFAULT FALSE,
    completed_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES Students(id) ON DELETE CASCADE,
    FOREIGN KEY (goal_id) REFERENCES StudyGoals(id) ON DELETE SET NULL,
    FOREIGN KEY (phase_id) REFERENCES RoadmapPhases(id) ON DELETE SET NULL,
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE SET NULL,
    FOREIGN KEY (syllabus_topic_id) REFERENCES SyllabusTopics(id) ON DELETE SET NULL,
    INDEX idx_study_task_date (student_id, scheduled_date)
) ENGINE=InnoDB;

-- 28. Study Planner: Timer Study Sessions
CREATE TABLE IF NOT EXISTS StudySessions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    task_id INT DEFAULT NULL,
    subject_id INT DEFAULT NULL,
    topic_title VARCHAR(255) DEFAULT NULL,
    planned_minutes INT NOT NULL DEFAULT 45,
    actual_minutes INT NOT NULL DEFAULT 0,
    session_date DATE NOT NULL,
    started_at TIMESTAMP NULL DEFAULT NULL,
    ended_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    notes VARCHAR(255) DEFAULT NULL,
    FOREIGN KEY (student_id) REFERENCES Students(id) ON DELETE CASCADE,
    FOREIGN KEY (task_id) REFERENCES StudyTasks(id) ON DELETE SET NULL,
    FOREIGN KEY (subject_id) REFERENCES Subjects(id) ON DELETE SET NULL,
    INDEX idx_study_session_date (student_id, session_date)
) ENGINE=InnoDB;

-- 29. Study Planner: Contextual AI Mentor Conversations
CREATE TABLE IF NOT EXISTS RoadmapMentorChats (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    goal_id INT NOT NULL,
    task_id INT DEFAULT NULL,
    prompt_type VARCHAR(50) DEFAULT 'custom',
    user_message TEXT NOT NULL,
    assistant_reply TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES Students(id) ON DELETE CASCADE,
    FOREIGN KEY (goal_id) REFERENCES StudyGoals(id) ON DELETE CASCADE,
    FOREIGN KEY (task_id) REFERENCES StudyTasks(id) ON DELETE SET NULL
) ENGINE=InnoDB;
