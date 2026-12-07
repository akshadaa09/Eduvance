# AI-Powered Student Performance Management System (SPMS)

An enterprise-grade, data-driven academic monitoring web application engineered for college DBMS minor projects.

Strictly follows the college guidelines:
- **No demo or fake data**: Starts with a clean, empty database.
- **Three user portals**: Teacher, Student, and Parent. No separate admin portal.
- **Relational MySQL database**: 22 structured tables with foreign keys and unique constraints.
- **Explainable AI Analytics**: Powered by Python, Pandas, and NumPy for weak subject detection, MST-1 vs MST-2 trends, and attendance alerts.
- **Interactive Visualizations**: Rendered using Chart.js with actual database numbers.

---

## 1. Technology Stack

- **Frontend**: HTML5, CSS3, Vanilla JavaScript, Chart.js
- **Backend**: Node.js, Express.js
- **Database**: MySQL 8.0, `mysql2` driver
- **Authentication**: JSON Web Tokens (JWT) & `bcryptjs`
- **File Uploads**: `multer` (PDF syllabus, assignments & PPTs)
- **Data Analysis**: Python 3, Pandas, NumPy

---

## 2. Directory Structure

```
EduvanceSPMS/
├── backend/
│   ├── config/
│   │   └── db.js                 # MySQL connection pool & testing
│   ├── controllers/
│   │   ├── authController.js     # User registration, login & JWT generation
│   │   ├── teacherController.js  # Classes, attendance, MST marks, syllabus, grading
│   │   ├── studentController.js  # Student dashboard, attendance, submissions
│   │   ├── parentController.js   # Read-only child monitoring dashboard
│   │   └── aiController.js       # Bridges MySQL records to Python analysis engine
│   ├── middleware/
│   │   ├── authMiddleware.js     # JWT verification & role-based access control
│   │   └── uploadMiddleware.js   # PDF and assignment file upload validation
│   ├── routes/
│   │   ├── authRoutes.js         # /api/auth endpoints
│   │   ├── teacherRoutes.js      # /api/teacher endpoints
│   │   ├── studentRoutes.js      # /api/student endpoints
│   │   ├── parentRoutes.js       # /api/parent endpoints
│   │   └── aiRoutes.js           # /api/ai endpoints
│   ├── uploads/                  # Upload directories for syllabus & submissions
│   └── server.js                 # Express server entry point
├── database/
│   └── database.sql              # Clean database schema (22 tables, no sample data)
├── frontend/
│   ├── css/
│   │   └── styles.css            # Clean Navy/White theme stylesheet
│   ├── js/
│   │   ├── api.js                # Global API fetch client & session manager
│   │   ├── teacher.js            # Teacher portal interactive logic
│   │   ├── student.js            # Student portal interactive logic
│   │   └── parent.js             # Parent portal read-only logic
│   ├── teacher/
│   │   └── index.html            # Teacher Portal Dashboard
│   ├── student/
│   │   └── index.html            # Student Portal Dashboard
│   ├── parent/
│   │   └── index.html            # Parent Portal Dashboard
│   ├── index.html                # Project Landing Page
│   ├── login.html                # Portal Login Page with role switcher
│   └── register.html             # Multi-portal Account Registration
├── python-analysis/
│   ├── analysis.py               # Pandas & NumPy explainable AI insights engine
│   └── requirements.txt          # Python dependencies (pandas, numpy)
├── .env.example                  # Environment configuration template
├── .gitignore
├── package.json                  # Node.js dependencies and scripts
└── README.md
```

---

## 3. Database Setup (MySQL)

1. Open your terminal or MySQL Command Line Client.
2. Log into MySQL as root:
   ```bash
   mysql -u root -p
   ```
3. Run the schema creation script:
   ```sql
   source c:/Users/Akshada/OneDrive/Documents/Eduvance/database/database.sql;
   ```
   *(Or copy and paste the contents of `database/database.sql` into MySQL Workbench / command line).*

---

## 4. Configuration (`.env`)

Create a `.env` file in the root directory (copied from `.env.example`):

```env
PORT=5000
NODE_ENV=development

# MySQL Credentials
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_mysql_password
DB_NAME=eduvance_spms

# JWT Secret
JWT_SECRET=eduvance_spms_super_secure_jwt_secret_key_2026

# Python Command (python or py or full path)
PYTHON_PATH=python
```

---

## 5. Running the Application

### Step 1: Install Python Dependencies (for AI Insights)
```bash
pip install -r python-analysis/requirements.txt
```

### Step 2: Start the Backend Server
```bash
npm start
```
Or for development with automatic restart:
```bash
npm run dev
```

### Step 3: Open in Browser
Visit:
```
http://localhost:5000
```

---

## 6. How the System Works (Clean Workflow)

1. **Register Teacher**: Go to `http://localhost:5000/register.html`, select Teacher, and register.
2. **Setup Classes**: In the Teacher Portal, add an Academic Session (e.g., 2024-2025), a Semester, a Section (e.g., A), and a Subject. Then assign the subject to the section.
3. **Register Student**: Register a student (via Registration page or directly by teacher) and link them to the Section.
4. **Register Parent**: Register parent with the student's unique enrollment number to link them.
5. **Mark Attendance**: Teacher records class attendance. The system automatically computes overall attendance with the formula:
   $$\text{Overall Attendance} = \frac{\text{Total Present Classes Across Subjects}}{\text{Total Conducted Classes Across Subjects}} \times 100$$
6. **Enter & Publish MST Marks**: Teacher enters marks out of 40 for MST-1 and MST-2, saving as Draft or Publishing.
7. **View AI Insights**: Once marks and attendance are recorded, the Python engine evaluates weak subjects, attendance shortages, and performance trends in real-time.
