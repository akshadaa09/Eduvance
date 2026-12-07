const express = require('express');
const router = express.Router();
const aiController = require('../controllers/aiController');
const { verifyToken } = require('../middleware/authMiddleware');

// Accessible to verified teachers, students, and parents
router.use(verifyToken);

router.get('/insights', aiController.getStudentInsights);

module.exports = router;
