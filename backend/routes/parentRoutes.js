const express = require('express');
const router = express.Router();
const parentController = require('../controllers/parentController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');

// All parent routes are strictly READ-ONLY (GET only) and require role 'parent'
router.use(verifyToken, requireRole('parent'));

router.get('/dashboard', parentController.getParentDashboard);
router.get('/attendance', parentController.getChildAttendance);
router.get('/marks', parentController.getChildMarks);
router.get('/syllabus', parentController.getChildSyllabus);
router.get('/activities', parentController.getChildActivities);
router.get('/subjects/:subject_id/records', parentController.getChildSubjectRecords);
router.get('/remarks', parentController.getChildRemarks);

module.exports = router;
