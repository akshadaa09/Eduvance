const express = require('express');
const router = express.Router();
const studentController = require('../controllers/studentController');
const plannerController = require('../controllers/plannerController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');
const { uploadSubmission } = require('../middleware/uploadMiddleware');

// All student routes require valid JWT and role 'student'
router.use(verifyToken, requireRole('student'));

// Dashboard & Attendance (with AI Attendance Insights & Class Calculator)
router.get('/dashboard', studentController.getStudentDashboard);
router.get('/attendance', studentController.getStudentAttendance);

// Subject-Wise Unified Academic Records
router.get('/subjects', studentController.getStudentSubjects);
router.get('/subjects/:subject_id/records', studentController.getStudentSubjectRecords);

// Consolidated Academic Records endpoints
router.get('/marks', studentController.getStudentMarks);
router.get('/syllabus', studentController.getStudentSyllabus);
router.get('/activities', studentController.getStudentActivities);
router.post('/activities/:activity_id/submit', uploadSubmission.single('file'), studentController.submitActivity);
router.get('/remarks', studentController.getStudentRemarks);

// Notifications
router.get('/notifications', studentController.getStudentNotifications);
router.put('/notifications/:id/read', studentController.markNotificationRead);

// Integrated Personal Study Planner, AI Learning Roadmaps & In-Goal AI Mentor
router.get('/planner/ai-status', plannerController.getAiStatus);
router.get('/planner/overview', plannerController.getPlannerOverview);
router.post('/planner/roadmap/generate', plannerController.generateRoadmap);
router.post('/planner/roadmap/accept', plannerController.acceptRoadmap);
router.post('/planner/roadmap/:goal_id/revise', plannerController.reviseRoadmap);
router.get('/planner/roadmap/:goal_id/mentor', plannerController.getMentorChats);
router.post('/planner/roadmap/:goal_id/mentor', plannerController.askGoalMentor);

router.post('/planner/goals', plannerController.createGoal);
router.put('/planner/goals/:id', plannerController.updateGoal);
router.delete('/planner/goals/:id', plannerController.deleteGoal);
router.post('/planner/tasks', plannerController.createTask);
router.put('/planner/tasks/:id', plannerController.updateTask);
router.delete('/planner/tasks/:id', plannerController.deleteTask);
router.post('/planner/tasks/reschedule-missed', plannerController.rescheduleMissedTasks);
router.post('/planner/sessions', plannerController.logStudySession);

module.exports = router;
