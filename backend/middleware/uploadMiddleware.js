const multer = require('multer');
const path = require('path');
const fs = require('fs');

// Ensure upload folders exist
const syllabusDir = path.join(__dirname, '../uploads/syllabus');
const submissionsDir = path.join(__dirname, '../uploads/submissions');
const attachmentsDir = path.join(__dirname, '../uploads/attachments');

[syllabusDir, submissionsDir, attachmentsDir].forEach(dir => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});

// Storage for Syllabus (PDF only)
const syllabusStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, syllabusDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    cb(null, 'syllabus-' + uniqueSuffix + ext);
  }
});

// Storage for Submissions (PDF, PPT, PPTX, DOC, DOCX, ZIP)
const submissionStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, submissionsDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    cb(null, 'sub-' + uniqueSuffix + ext);
  }
});

// Storage for Teacher Activity Attachments
const attachmentStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, attachmentsDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    cb(null, 'act-' + uniqueSuffix + ext);
  }
});

// Filter for PDF only (Syllabus)
const pdfFileFilter = (req, file, cb) => {
  const allowed = ['.pdf'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowed.includes(ext) || file.mimetype === 'application/pdf') {
    cb(null, true);
  } else {
    cb(new Error('Only PDF documents are allowed for syllabus upload.'));
  }
};

// Filter for Submissions
const submissionFileFilter = (req, file, cb) => {
  const allowed = ['.pdf', '.ppt', '.pptx', '.doc', '.docx', '.zip', '.txt'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowed.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Supported types: PDF, PPT, PPTX, DOC, DOCX, ZIP, TXT.'));
  }
};

const uploadSyllabus = multer({
  storage: syllabusStorage,
  fileFilter: pdfFileFilter,
  limits: { fileSize: 15 * 1024 * 1024 } // 15MB limit
});

const uploadSubmission = multer({
  storage: submissionStorage,
  fileFilter: submissionFileFilter,
  limits: { fileSize: 25 * 1024 * 1024 } // 25MB limit
});

const uploadAttachment = multer({
  storage: attachmentStorage,
  fileFilter: submissionFileFilter,
  limits: { fileSize: 20 * 1024 * 1024 } // 20MB limit
});

// Memory storage for Excel / CSV student roster upload
const excelFileFilter = (req, file, cb) => {
  const allowed = ['.xlsx', '.xls', '.csv'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowed.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file format. Please upload an Excel (.xlsx, .xls) or CSV (.csv) file.'));
  }
};

const uploadExcel = multer({
  storage: multer.memoryStorage(),
  fileFilter: excelFileFilter,
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB limit
});

module.exports = {
  uploadSyllabus,
  uploadSubmission,
  uploadAttachment,
  uploadExcel
};
