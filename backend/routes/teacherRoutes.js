const express = require('express');
const router = express.Router();
const teacherController = require('../controllers/teacherController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');
const { uploadSyllabus, uploadAttachment, uploadExcel } = require('../middleware/uploadMiddleware');

// All teacher routes require valid JWT and role 'teacher'
router.use(verifyToken, requireRole('teacher'));

// Dashboard Stats
router.get('/dashboard', teacherController.getDashboardStats);

// Classes, Subjects & Timetable Management
router.post('/sessions', teacherController.createAcademicSession);
router.post('/semesters', teacherController.createSemester);
router.post('/sections', teacherController.createSection);
router.post('/subjects', teacherController.createSubject);
router.post('/assign-teaching', teacherController.assignSubjectToSection);
router.get('/classes-subjects', teacherController.getClassesAndSubjects);
router.post('/timetable', teacherController.addTimetableEntry);
router.delete('/timetable/:id', teacherController.deleteTimetableEntry);

// Student Management (Single + Excel/CSV Bulk Import + Official Enrollment Date)
router.post('/students', teacherController.addStudent);
router.post('/students/import/preview', uploadExcel.single('file'), teacherController.previewStudentImport);
router.post('/students/import/confirm', teacherController.confirmStudentImport);
router.put('/students/:student_id/enrollment-date', teacherController.updateStudentEnrollmentDate);
router.get('/students', teacherController.getStudents);
router.get('/students/:student_id/record', teacherController.getStudentAcademicRecord);

// Attendance Management
router.get('/attendance-sheet', teacherController.getAttendanceSheet);
router.post('/attendance', teacherController.saveAttendance);
router.get('/attendance-summary', teacherController.getAttendanceSummary);

// MST Marks Management
router.get('/marks-sheet', teacherController.getMarksSheet);
router.post('/marks', teacherController.saveMarks);

// MST Syllabus & Structured Units/Topics
router.post('/syllabus', uploadSyllabus.single('file'), teacherController.uploadSyllabus);
router.get('/syllabus', teacherController.getSyllabusList);
router.post('/syllabus-topics', teacherController.addSyllabusTopic);
router.get('/syllabus-topics', teacherController.getSyllabusTopics);
router.delete('/syllabus-topics/:id', teacherController.deleteSyllabusTopic);

// Activities, Assignments, PPTs & Notes
router.post('/activities', uploadAttachment.single('attachment'), teacherController.createActivity);
router.get('/activities', teacherController.getTeacherActivities);
router.get('/activities/:activity_id/submissions', teacherController.getActivitySubmissions);
router.post('/submissions/:submission_id/evaluate', teacherController.evaluateSubmission);

// Teacher Remarks
router.post('/remarks', teacherController.addRemark);
router.get('/remarks', teacherController.getRemarks);

// Reports & Support Analysis
router.get('/report', teacherController.getAcademicReport);

module.exports = router;
