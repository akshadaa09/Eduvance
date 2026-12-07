/**
 * Eduvance SPMS - Teacher Portal JavaScript Controller
 */

document.addEventListener('DOMContentLoaded', async () => {
  const currentUser = API.requireAuth('teacher');
  if (!currentUser) return;

  // Initialize UI Profile
  document.getElementById('userName').textContent = currentUser.full_name;
  document.getElementById('userAvatar').textContent = currentUser.full_name.charAt(0).toUpperCase();
  if (currentUser.profile && currentUser.profile.department) {
    document.getElementById('userDept').textContent = currentUser.profile.department;
  }

  // State
  let teachingAssignments = [];
  let allSessions = [];
  let allSemesters = [];
  let allSections = [];
  let allSubjects = [];
  let allocations = [];
  let timetables = [];
  let allStudents = [];

  // =====================================================================
  // NAVIGATION & SUB-TAB SWITCHING
  // =====================================================================
  const tabTitle = document.getElementById('tabTitle');
  const tabSubtitle = document.getElementById('tabSubtitle');

  const tabMeta = {
    'tab-dashboard': { title: 'Teacher Dashboard', subtitle: 'Overview of your assigned classes, students, attendance, and updates' },
    'tab-classes': { title: 'Class & Subject Setup', subtitle: 'Manage sessions, sections, subjects, teacher allocations, and class timetables' },
    'tab-students': { title: 'Student Management', subtitle: 'Bulk Excel enrollment, student roster, official enrollment dates, and activation status' },
    'tab-attendance': { title: 'Attendance Management', subtitle: 'Record daily attendance, mark cancelled classes, and track shortage alerts' },
    'tab-academic': { title: 'Academic Management', subtitle: 'Manage examination marks, structured syllabus, assignments, PPTs, and notes' },
    'tab-performance': { title: 'Student Performance & Remarks', subtitle: 'Post student feedback, generate class reports, and identify support needs' }
  };

  API.initSidebarNavigation((targetTab) => {
    if (tabMeta[targetTab]) {
      tabTitle.textContent = tabMeta[targetTab].title;
      tabSubtitle.textContent = tabMeta[targetTab].subtitle;
    }
  });

  // Sub-tab switching inside modules
  document.querySelectorAll('.sub-tabs').forEach(group => {
    const buttons = group.querySelectorAll('.sub-tab-btn');
    const parentSection = group.closest('.tab-section');
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        buttons.forEach(b => b.classList.remove('active'));
        parentSection.querySelectorAll('.sub-panel').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(btn.dataset.subpanel).classList.add('active');
      });
    });
  });

  document.getElementById('btnLogout').addEventListener('click', () => API.clearSession());
  document.getElementById('btnRefresh').addEventListener('click', () => {
    loadAllData();
    API.showToast('Data refreshed');
  });

  // =====================================================================
  // LOAD CORE DATA
  // =====================================================================
  async function loadAllData() {
    await Promise.all([
      loadDashboardStats(),
      loadClassesAndSubjects(),
      loadStudentsList(),
      loadSyllabusList(),
      loadSyllabusTopics(),
      loadActivitiesList(),
      loadRemarksList()
    ]);
  }

  // 1. Dashboard Stats
  async function loadDashboardStats() {
    const res = await API.get('/teacher/dashboard');
    if (res.ok && res.stats) {
      document.getElementById('statSubjects').textContent = res.stats.totalSubjects;
      document.getElementById('statSections').textContent = res.stats.totalSections;
      document.getElementById('statStudents').textContent = res.stats.totalStudents;
      document.getElementById('statSubmissions').textContent = res.stats.pendingSubmissions;

      const attOv = res.stats.attendanceOverview || {};
      document.getElementById('statAttendanceAvg').textContent = attOv.displayAvg || (attOv.avgPercentage !== null && attOv.avgPercentage !== undefined ? `${attOv.avgPercentage}%` : 'Not Available');
      document.getElementById('statAttendanceSub').textContent = attOv.totalSessions > 0
        ? `${attOv.totalSessions} conducted class(es) • ${attOv.shortageCount} shortage alert(s)`
        : 'No conducted classes yet';

      // Important Notifications
      const notifCard = document.getElementById('dashboardNotifCard');
      const notifList = document.getElementById('dashboardNotificationsList');
      if (res.stats.notifications && res.stats.notifications.length > 0) {
        notifCard.style.display = 'block';
        notifList.innerHTML = res.stats.notifications.map(n => `
          <div style="padding: 10px 14px; border-radius: var(--radius-sm); border-left: 4px solid ${n.type === 'danger' ? '#ef4444' : (n.type === 'warning' ? '#f59e0b' : '#2563eb')}; background: #f8fafc;">
            <strong style="font-size: 0.9rem;">${n.title}</strong>
            <div style="font-size: 0.84rem; color: var(--text-secondary);">${n.message}</div>
          </div>
        `).join('');
      } else {
        notifCard.style.display = 'none';
      }

      // Assigned Classes
      const classListDiv = document.getElementById('dashboardClassesList');
      if (!res.stats.assignments || res.stats.assignments.length === 0) {
        classListDiv.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon">🏫</div>
            <div class="empty-state-title">No Classes Assigned Yet</div>
            <div class="empty-state-desc">Go to "Class & Subject Setup" to assign yourself to subjects and sections.</div>
          </div>
        `;
      } else {
        let tableHtml = `
          <div class="table-responsive">
            <table>
              <thead>
                <tr>
                  <th>Subject Code</th>
                  <th>Subject Name</th>
                  <th>Section</th>
                  <th>Semester</th>
                  <th>Academic Session</th>
                </tr>
              </thead>
              <tbody>
        `;
        res.stats.assignments.forEach(a => {
          tableHtml += `
            <tr>
              <td><strong>${a.subject_code}</strong></td>
              <td>${a.subject_name}</td>
              <td><span class="badge badge-info">Sec ${a.section_name}</span></td>
              <td>Semester ${a.semester_number}</td>
              <td>${a.session_name}</td>
            </tr>
          `;
        });
        tableHtml += '</tbody></table></div>';
        classListDiv.innerHTML = tableHtml;
      }

      // Recent Updates
      const activityDiv = document.getElementById('dashboardActivityLogs');
      if (!res.stats.recentActivities || res.stats.recentActivities.length === 0) {
        activityDiv.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon">📝</div>
            <div class="empty-state-title">No Recent Activity</div>
            <div class="empty-state-desc">Recent marks entries, attendance records, and syllabus uploads will appear here.</div>
          </div>
        `;
      } else {
        let actHtml = '<div class="table-responsive"><table><thead><tr><th>Action</th><th>Details</th><th>Date & Time</th></tr></thead><tbody>';
        res.stats.recentActivities.forEach(log => {
          actHtml += `
            <tr>
              <td><span class="badge badge-info">${log.action}</span></td>
              <td>${log.details}</td>
              <td>${new Date(log.created_at).toLocaleString()}</td>
            </tr>
          `;
        });
        actHtml += '</tbody></table></div>';
        activityDiv.innerHTML = actHtml;
      }
    }
  }

  // 2. Classes, Allocations & Timetable
  async function loadClassesAndSubjects() {
    const res = await API.get('/teacher/classes-subjects');
    if (res.ok && res.data) {
      teachingAssignments = res.data.myAssignments || [];
      allSessions = res.data.allSessions || [];
      allSemesters = res.data.allSemesters || [];
      allSections = res.data.allSections || [];
      allSubjects = res.data.allSubjects || [];
      allocations = res.data.allocations || [];
      timetables = res.data.timetables || [];

      populateDropdowns();
      renderAllocationsTable();
      renderTimetable();
    }
  }

  function populateDropdowns() {
    const sessionDropdowns = ['assignSessionSelect', 'secSessionSelect', 'stuAddSessionSelect'];
    sessionDropdowns.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.innerHTML = '<option value="">Select Session</option>';
        allSessions.forEach(s => {
          el.innerHTML += `<option value="${s.id}">${s.session_name}</option>`;
        });
      }
    });

    const semDropdowns = ['secSemSelect', 'subSemSelect', 'stuAddSemSelect'];
    semDropdowns.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.innerHTML = '<option value="">Select Semester</option>';
        allSemesters.forEach(s => {
          el.innerHTML += `<option value="${s.id}">Semester ${s.semester_number} (${s.semester_name})</option>`;
        });
      }
    });

    const assignSubEl = document.getElementById('assignSubjectSelect');
    if (assignSubEl) {
      assignSubEl.innerHTML = '<option value="">Select Subject</option>';
      allSubjects.forEach(sub => {
        assignSubEl.innerHTML += `<option value="${sub.id}">${sub.subject_code} - ${sub.subject_name}</option>`;
      });
    }

    const assignSecEl = document.getElementById('assignSectionSelect');
    if (assignSecEl) {
      assignSecEl.innerHTML = '<option value="">Select Section</option>';
      allSections.forEach(sec => {
        assignSecEl.innerHTML += `<option value="${sec.id}">Sec ${sec.section_name} (Sem ${sec.semester_number}, ${sec.session_name})</option>`;
      });
    }

    // Teacher's own assigned classes dropdowns
    const assignmentDropdowns = ['attAssignmentSelect', 'attSummaryAssignmentSelect', 'marksAssignmentSelect', 'actAssignmentSelect', 'ttAssignmentSelect'];
    assignmentDropdowns.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.innerHTML = '<option value="">-- Choose Assigned Class --</option>';
        teachingAssignments.forEach(ta => {
          el.innerHTML += `<option value="${ta.subject_id}_${ta.section_id}">
            ${ta.subject_code} (${ta.subject_name}) - Sec ${ta.section_name}
          </option>`;
        });
      }
    });

    // Unique subjects taught by this teacher
    const myUniqueSubjects = [];
    const seenSub = new Set();
    teachingAssignments.forEach(ta => {
      if (!seenSub.has(ta.subject_id)) {
        seenSub.add(ta.subject_id);
        myUniqueSubjects.push({ id: ta.subject_id, subject_code: ta.subject_code, subject_name: ta.subject_name });
      }
    });

    const mySubDropdowns = ['syllabusSubjectSelect', 'topicSubjectSelect', 'remarkSubjectSelect'];
    mySubDropdowns.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.innerHTML = '<option value="">-- Choose Assigned Subject --</option>';
        myUniqueSubjects.forEach(s => {
          el.innerHTML += `<option value="${s.id}">${s.subject_code} - ${s.subject_name}</option>`;
        });
      }
    });

    const reportSubEl = document.getElementById('reportSubjectSelect');
    if (reportSubEl) {
      reportSubEl.innerHTML = '<option value="">All My Assigned Subjects in Section</option>';
      myUniqueSubjects.forEach(s => {
        reportSubEl.innerHTML += `<option value="${s.id}">${s.subject_code} - ${s.subject_name}</option>`;
      });
    }

    // Unique sections taught by this teacher
    const myUniqueSections = [];
    const seenSec = new Set();
    teachingAssignments.forEach(ta => {
      if (!seenSec.has(ta.section_id)) {
        seenSec.add(ta.section_id);
        myUniqueSections.push({ id: ta.section_id, section_name: ta.section_name, semester_number: ta.semester_number });
      }
    });

    ['reportSectionSelect', 'filterStudentSection', 'stuAddSecSelect', 'importSectionSelect'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.innerHTML = id === 'filterStudentSection'
          ? '<option value="">All Assigned Sections</option>'
          : '<option value="">-- Select Assigned Section --</option>';
        myUniqueSections.forEach(s => {
          el.innerHTML += `<option value="${s.id}">Section ${s.section_name} (Sem ${s.semester_number})</option>`;
        });
      }
    });
  }

  function renderAllocationsTable() {
    const container = document.getElementById('allocationsTableContainer');
    if (!allocations || allocations.length === 0) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📋</div><div class="empty-state-title">No Allocations Yet</div><div class="empty-state-desc">Assign subjects to sections above to build the subject-wise teacher allocation map.</div></div>`;
      return;
    }
    let html = `<div class="table-responsive"><table><thead><tr><th>Section</th><th>Semester</th><th>Subject</th><th>Assigned Teacher</th><th>Faculty ID</th><th>Session</th></tr></thead><tbody>`;
    allocations.forEach(a => {
      html += `<tr>
        <td><span class="badge badge-info">Sec ${a.section_name}</span></td>
        <td>Sem ${a.semester_number}</td>
        <td><strong>${a.subject_code}</strong> - ${a.subject_name}</td>
        <td>${a.teacher_name}</td>
        <td>${a.faculty_id}</td>
        <td>${a.session_name}</td>
      </tr>`;
    });
    html += '</tbody></table></div>';
    container.innerHTML = html;
  }

  function renderTimetable() {
    const container = document.getElementById('timetableListContainer');
    if (!timetables || timetables.length === 0) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🗓️</div><div class="empty-state-title">No Timetable Entries Yet</div><div class="empty-state-desc">Add class timetable slots for your assigned subjects above.</div></div>`;
      return;
    }
    let html = `<div class="table-responsive"><table><thead><tr><th>Day</th><th>Time</th><th>Section</th><th>Subject</th><th>Teacher</th><th>Room</th><th>Action</th></tr></thead><tbody>`;
    timetables.forEach(tt => {
      const start = tt.start_time ? tt.start_time.slice(0, 5) : '';
      const end = tt.end_time ? tt.end_time.slice(0, 5) : '';
      const isMine = currentUser.profile && tt.teacher_id === currentUser.profile.id;
      html += `<tr>
        <td><strong>${tt.day_of_week}</strong></td>
        <td>${start} - ${end}</td>
        <td><span class="badge badge-info">Sec ${tt.section_name}</span></td>
        <td>${tt.subject_code} - ${tt.subject_name}</td>
        <td>${tt.teacher_name}</td>
        <td>${tt.room_number || '—'}</td>
        <td>${isMine ? `<button class="btn btn-secondary btn-sm btn-del-tt" data-id="${tt.id}">Remove</button>` : '—'}</td>
      </tr>`;
    });
    html += '</tbody></table></div>';
    container.innerHTML = html;

    container.querySelectorAll('.btn-del-tt').forEach(btn => {
      btn.addEventListener('click', async () => {
        const res = await API.delete(`/teacher/timetable/${btn.dataset.id}`);
        if (res.ok && res.success) {
          API.showToast(res.message);
          loadClassesAndSubjects();
        } else {
          API.showToast(res.message || 'Delete failed', true);
        }
      });
    });
  }

  // =====================================================================
  // SETUP FORM HANDLERS
  // =====================================================================
  document.getElementById('formCreateSession').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await API.post('/teacher/sessions', { session_name: document.getElementById('sessionNameInput').value });
    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('sessionNameInput').value = '';
      loadClassesAndSubjects();
    } else API.showToast(res.message || 'Error creating session', true);
  });

  document.getElementById('formCreateSemester').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await API.post('/teacher/semesters', { semester_number: document.getElementById('semNumberInput').value });
    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('semNumberInput').value = '';
      loadClassesAndSubjects();
    } else API.showToast(res.message || 'Error creating semester', true);
  });

  document.getElementById('formCreateSection').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await API.post('/teacher/sections', {
      academic_session_id: document.getElementById('secSessionSelect').value,
      semester_id: document.getElementById('secSemSelect').value,
      section_name: document.getElementById('secNameInput').value
    });
    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('secNameInput').value = '';
      loadClassesAndSubjects();
    } else API.showToast(res.message || 'Error creating section', true);
  });

  document.getElementById('formCreateSubject').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await API.post('/teacher/subjects', {
      subject_code: document.getElementById('subCodeInput').value,
      subject_name: document.getElementById('subNameInput').value,
      semester_id: document.getElementById('subSemSelect').value
    });
    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('subCodeInput').value = '';
      document.getElementById('subNameInput').value = '';
      loadClassesAndSubjects();
    } else API.showToast(res.message || 'Error creating subject', true);
  });

  document.getElementById('formAssignTeaching').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await API.post('/teacher/assign-teaching', {
      academic_session_id: document.getElementById('assignSessionSelect').value,
      subject_id: document.getElementById('assignSubjectSelect').value,
      section_id: document.getElementById('assignSectionSelect').value
    });
    if (res.ok && res.success) {
      API.showToast(res.message);
      loadAllData();
    } else API.showToast(res.message || 'Assignment failed', true);
  });

  document.getElementById('formAddTimetable').addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = document.getElementById('ttAssignmentSelect').value;
    if (!val) return API.showToast('Please select an assigned class.', true);
    const [subject_id, section_id] = val.split('_');

    const res = await API.post('/teacher/timetable', {
      subject_id,
      section_id,
      day_of_week: document.getElementById('ttDaySelect').value,
      start_time: document.getElementById('ttStartTime').value,
      end_time: document.getElementById('ttEndTime').value,
      room_number: document.getElementById('ttRoom').value
    });

    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('formAddTimetable').reset();
      loadClassesAndSubjects();
    } else {
      API.showToast(res.message || 'Failed to add timetable slot', true);
    }
  });

  // =====================================================================
  // 3. STUDENT MANAGEMENT (Excel Bulk Import, Official Enrollment Date, Roster)
  // =====================================================================
  document.getElementById('importEnrollDate').valueAsDate = new Date();
  document.getElementById('stuOfficialEnrollDate').valueAsDate = new Date();

  let previewedImportRows = [];

  // Download clean 3-column CSV template (header only, zero dummy records)
  document.getElementById('btnDownloadCsvTemplate').addEventListener('click', () => {
    const csvContent = 'Enrollment Number,Student Name,Email ID\n';
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'student_enrollment_template.csv';
    link.click();
    URL.revokeObjectURL(url);
  });

  // Preview & Validate Excel/CSV Upload
  document.getElementById('formPreviewImport').addEventListener('submit', async (e) => {
    e.preventDefault();
    const sectionId = document.getElementById('importSectionSelect').value;
    const file = document.getElementById('importExcelFile').files[0];
    if (!sectionId || !file) return API.showToast('Select a section and upload an Excel/CSV file.', true);

    const formData = new FormData();
    formData.append('section_id', sectionId);
    formData.append('file', file);

    const res = await API.post('/teacher/students/import/preview', formData);
    if (!res.ok || !res.success) {
      return API.showToast(res.message || 'Could not parse file.', true);
    }

    previewedImportRows = res.rows || [];
    const { total, validCount, errorCount } = res.summary;

    document.getElementById('importPreviewSummary').innerHTML = `
      Total Rows: <strong>${total}</strong> |
      <span style="color:#059669;">Valid: ${validCount}</span> |
      <span style="color:${errorCount > 0 ? '#dc2626' : '#64748b'};">Errors/Duplicates: ${errorCount}</span>
    `;
    document.getElementById('btnConfirmImport').disabled = validCount === 0;

    document.getElementById('importPreviewBody').innerHTML = previewedImportRows.map(r => `
      <tr>
        <td>${r.row_number}</td>
        <td><strong>${r.enrollment_number || '—'}</strong></td>
        <td>${r.full_name || '—'}</td>
        <td>${r.email || '—'}</td>
        <td>${r.valid
          ? '<span class="badge badge-success">Valid</span>'
          : `<span class="badge badge-danger">${r.error}</span>`}</td>
      </tr>
    `).join('');

    document.getElementById('importPreviewBox').style.display = 'block';
  });

  document.getElementById('btnCancelImport').addEventListener('click', () => {
    document.getElementById('importPreviewBox').style.display = 'none';
    previewedImportRows = [];
  });

  document.getElementById('btnConfirmImport').addEventListener('click', async () => {
    const validStudents = previewedImportRows.filter(r => r.valid);
    if (validStudents.length === 0) return API.showToast('No valid rows to import.', true);

    const res = await API.post('/teacher/students/import/confirm', {
      section_id: document.getElementById('importSectionSelect').value,
      official_enrollment_date: document.getElementById('importEnrollDate').value,
      students: validStudents
    });

    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('importPreviewBox').style.display = 'none';
      document.getElementById('formPreviewImport').reset();
      document.getElementById('importEnrollDate').valueAsDate = new Date();
      previewedImportRows = [];
      loadStudentsList();
      loadDashboardStats();
    } else {
      API.showToast(res.message || 'Import failed', true);
    }
  });

  async function loadStudentsList(sectionId = '') {
    const endpoint = sectionId ? `/teacher/students?section_id=${sectionId}` : '/teacher/students';
    const res = await API.get(endpoint);
    if (res.ok && res.students) {
      allStudents = res.students;
      renderStudentsTable();

      const remStuSelect = document.getElementById('remarkStudentSelect');
      remStuSelect.innerHTML = '<option value="">-- Choose Student --</option>';
      allStudents.forEach(s => {
        remStuSelect.innerHTML += `<option value="${s.student_id}">${s.full_name} (${s.enrollment_number}) - Sec ${s.section_name}</option>`;
      });
    }
  }

  function renderStudentsTable() {
    const tbody = document.getElementById('studentsTableBody');
    const emptyNotice = document.getElementById('studentsEmptyState');
    const query = (document.getElementById('searchStudentInput').value || '').toLowerCase().trim();

    const filtered = allStudents.filter(s =>
      !query ||
      s.full_name.toLowerCase().includes(query) ||
      s.enrollment_number.toLowerCase().includes(query)
    );

    if (filtered.length === 0) {
      tbody.innerHTML = '';
      emptyNotice.style.display = 'block';
    } else {
      emptyNotice.style.display = 'none';
      tbody.innerHTML = filtered.map(s => `
        <tr>
          <td><strong>${s.enrollment_number}</strong></td>
          <td>${s.full_name}</td>
          <td>${s.email}</td>
          <td><span class="badge badge-info">Sec ${s.section_name}</span> (Sem ${s.semester_number})</td>
          <td>
            <div style="display:flex; gap:4px; align-items:center;">
              <input type="date" class="form-control stu-enroll-date-input" value="${s.official_enrollment_date || ''}" style="padding:3px 6px; font-size:0.8rem; width:135px;">
              <button class="btn btn-secondary btn-sm btn-save-enroll-date" data-id="${s.student_id}" title="Update Official Joining Date">Save</button>
            </div>
          </td>
          <td>
            <span class="badge ${s.account_status === 'Active' ? 'badge-success' : 'badge-warning'}">${s.account_status || 'Active'}</span>
          </td>
          <td>
            <button class="btn btn-secondary btn-sm btn-view-stu-record" data-id="${s.student_id}">View Record</button>
          </td>
        </tr>
      `).join('');

      tbody.querySelectorAll('.btn-view-stu-record').forEach(btn => {
        btn.addEventListener('click', () => viewStudentRecord(btn.dataset.id));
      });

      tbody.querySelectorAll('.btn-save-enroll-date').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          const newDate = e.target.closest('td').querySelector('.stu-enroll-date-input').value;
          if (!newDate) return;
          const updRes = await API.put(`/teacher/students/${btn.dataset.id}/enrollment-date`, { official_enrollment_date: newDate });
          if (updRes.ok && updRes.success) {
            API.showToast(updRes.message);
            loadStudentsList(document.getElementById('filterStudentSection').value);
            loadDashboardStats();
          } else {
            API.showToast(updRes.message || 'Update failed', true);
          }
        });
      });
    }
  }

  async function viewStudentRecord(studentId) {
    const res = await API.get(`/teacher/students/${studentId}/record`);
    if (!res.ok || !res.data) {
      return API.showToast(res.message || 'Unable to load student record', true);
    }
    const { student, attendance, marks, remarks } = res.data;
    const modal = document.getElementById('studentRecordModal');
    document.getElementById('studentRecordTitle').textContent = `Academic Record: ${student.full_name} (${student.enrollment_number})`;

    let html = `<p style="font-size:0.88rem; color:var(--text-secondary); margin-bottom:14px;">
      Section: <strong>${student.section_name}</strong> | Semester: <strong>${student.semester_number}</strong> |
      Joined: <strong>${student.official_enrollment_date}</strong> | Status: <strong>${student.account_status}</strong>
    </p>`;

    html += `<h4 style="margin-bottom:8px;">Subject-Wise Attendance (Your Subjects)</h4>`;
    if (attendance.length === 0) {
      html += `<p style="color:var(--text-muted); font-size:0.85rem; margin-bottom:14px;">No eligible classes conducted yet.</p>`;
    } else {
      html += `<div class="table-responsive" style="margin-bottom:16px;"><table><thead><tr><th>Subject</th><th>Conducted</th><th>Present</th><th>%</th></tr></thead><tbody>`;
      attendance.forEach(a => {
        const badgeCls = a.total_conducted === 0 ? 'badge-info' : (a.percentage >= 75 ? 'badge-success' : 'badge-danger');
        html += `<tr><td>${a.subject_code} - ${a.subject_name}</td><td>${a.total_conducted}</td><td>${a.total_present}</td><td><span class="badge ${badgeCls}">${a.display_percentage}</span></td></tr>`;
      });
      html += `</tbody></table></div>`;
    }

    html += `<h4 style="margin-bottom:8px;">Examination Marks (Your Subjects)</h4>`;
    if (marks.length === 0) {
      html += `<p style="color:var(--text-muted); font-size:0.85rem; margin-bottom:14px;">No marks entered yet.</p>`;
    } else {
      html += `<div class="table-responsive" style="margin-bottom:16px;"><table><thead><tr><th>Subject</th><th>Exam</th><th>Score</th><th>Status</th></tr></thead><tbody>`;
      marks.forEach(m => {
        html += `<tr><td>${m.subject_code} - ${m.subject_name}</td><td>${m.exam_type}</td><td><strong>${m.marks_obtained}/${m.max_marks}</strong></td><td><span class="badge ${m.status === 'published' ? 'badge-success' : 'badge-warning'}">${m.status}</span></td></tr>`;
      });
      html += `</tbody></table></div>`;
    }

    html += `<h4 style="margin-bottom:8px;">Your Remarks (${remarks.length})</h4>`;
    if (remarks.length === 0) {
      html += `<p style="color:var(--text-muted); font-size:0.85rem;">No remarks recorded yet.</p>`;
    } else {
      remarks.forEach(r => {
        html += `<div style="padding:8px 12px; background:#f8fafc; border-radius:6px; margin-bottom:8px; font-size:0.86rem;">
          <strong>${r.subject_code} (${r.remark_category || 'Academic'}):</strong> ${r.remark_text}
        </div>`;
      });
    }

    document.getElementById('studentRecordBody').innerHTML = html;
    modal.style.display = 'block';
    modal.scrollIntoView({ behavior: 'smooth' });
  }

  document.getElementById('btnCloseStudentRecord').addEventListener('click', () => {
    document.getElementById('studentRecordModal').style.display = 'none';
  });

  document.getElementById('filterStudentSection').addEventListener('change', (e) => loadStudentsList(e.target.value));
  document.getElementById('searchStudentInput').addEventListener('input', renderStudentsTable);

  document.getElementById('formAddStudent').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await API.post('/teacher/students', {
      full_name: document.getElementById('stuFullName').value,
      enrollment_number: document.getElementById('stuEnrollNo').value,
      email: document.getElementById('stuEmail').value,
      academic_session_id: document.getElementById('stuAddSessionSelect').value,
      semester_id: document.getElementById('stuAddSemSelect').value,
      section_id: document.getElementById('stuAddSecSelect').value,
      official_enrollment_date: document.getElementById('stuOfficialEnrollDate').value
    });
    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('formAddStudent').reset();
      document.getElementById('stuOfficialEnrollDate').valueAsDate = new Date();
      loadStudentsList();
      loadDashboardStats();
    } else {
      API.showToast(res.message || 'Error adding student', true);
    }
  });

  // =====================================================================
  // 4. ATTENDANCE MANAGEMENT
  // =====================================================================
  document.getElementById('attDateInput').valueAsDate = new Date();

  document.getElementById('btnLoadAttendanceSheet').addEventListener('click', async () => {
    const val = document.getElementById('attAssignmentSelect').value;
    const classDate = document.getElementById('attDateInput').value;
    if (!val || !classDate) return API.showToast('Please select a class and class date.', true);

    const [subjectId, sectionId] = val.split('_');
    const res = await API.get(`/teacher/attendance-sheet?subject_id=${subjectId}&section_id=${sectionId}&class_date=${classDate}`);

    const container = document.getElementById('attSheetContainer');
    const tbody = document.getElementById('attTableBody');
    const indicator = document.getElementById('attStatusIndicator');

    if (res.ok && res.data) {
      if (res.data.students.length === 0) {
        container.style.display = 'none';
        return API.showToast('No students enrolled in this section yet.', true);
      }

      container.style.display = 'block';
      document.getElementById('attSessionStatusSelect').value = res.data.session_status || 'conducted';

      if (res.data.session_status === 'cancelled') {
        indicator.innerHTML = '<span class="badge badge-danger">🚫 Class Marked as Cancelled (Not counted in attendance)</span>';
      } else {
        indicator.innerHTML = res.data.is_existing
          ? '<span class="badge badge-warning">✏️ Updating Existing Attendance Record</span>'
          : '<span class="badge badge-success">✨ Recording New Attendance</span>';
      }

      tbody.innerHTML = res.data.students.map(s => {
        const isPres = s.status === 'Present';
        return `
          <tr data-student-id="${s.student_id}" style="${!s.is_eligible_on_date ? 'opacity:0.65;' : ''}">
            <td><strong>${s.enrollment_number}</strong></td>
            <td>
              ${s.full_name}
              ${!s.is_eligible_on_date ? `<span class="badge badge-warning" style="margin-left:4px;">Joined ${s.official_enrollment_date}</span>` : ''}
              ${s.account_status === 'Pending Activation' ? '<span class="badge badge-info" style="margin-left:4px;">Pending Activation</span>' : ''}
            </td>
            <td>
              <div style="display: flex; gap: 8px;">
                <label style="cursor: pointer; display: flex; align-items: center; gap: 4px;">
                  <input type="radio" name="att_${s.student_id}" value="Present" ${isPres ? 'checked' : ''}>
                  <span class="badge badge-success">Present</span>
                </label>
                <label style="cursor: pointer; display: flex; align-items: center; gap: 4px;">
                  <input type="radio" name="att_${s.student_id}" value="Absent" ${!isPres ? 'checked' : ''}>
                  <span class="badge badge-danger">Absent</span>
                </label>
              </div>
            </td>
            <td>
              <input type="text" class="form-control att-remark" style="max-width: 250px; padding: 4px 8px; font-size: 0.85rem;" placeholder="Note..." value="${s.remarks || ''}">
            </td>
          </tr>
        `;
      }).join('');
    } else {
      API.showToast(res.message || 'Failed to load attendance sheet', true);
    }
  });

  document.getElementById('btnMarkAllPresent').addEventListener('click', () => {
    document.querySelectorAll('#attTableBody input[value="Present"]').forEach(r => r.checked = true);
  });
  document.getElementById('btnMarkAllAbsent').addEventListener('click', () => {
    document.querySelectorAll('#attTableBody input[value="Absent"]').forEach(r => r.checked = true);
  });

  document.getElementById('btnSaveAttendance').addEventListener('click', async () => {
    const val = document.getElementById('attAssignmentSelect').value;
    const classDate = document.getElementById('attDateInput').value;
    const sessionStatus = document.getElementById('attSessionStatusSelect').value;
    const [subjectId, sectionId] = val.split('_');

    const records = [];
    document.querySelectorAll('#attTableBody tr').forEach(tr => {
      const studentId = tr.dataset.studentId;
      const status = tr.querySelector(`input[name="att_${studentId}"]:checked`).value;
      const remarks = tr.querySelector('.att-remark').value;
      records.push({ student_id: studentId, status, remarks });
    });

    const res = await API.post('/teacher/attendance', {
      subject_id: subjectId,
      section_id: sectionId,
      class_date: classDate,
      session_status: sessionStatus,
      records
    });
    if (res.ok && res.success) {
      API.showToast(res.message);
      loadDashboardStats();
    } else {
      API.showToast(res.message || 'Failed to save attendance', true);
    }
  });

  document.getElementById('btnLoadAttSummary').addEventListener('click', async () => {
    const val = document.getElementById('attSummaryAssignmentSelect').value;
    if (!val) return API.showToast('Please select an assigned class.', true);
    const [subjectId, sectionId] = val.split('_');

    const res = await API.get(`/teacher/attendance-summary?subject_id=${subjectId}&section_id=${sectionId}`);
    const container = document.getElementById('attSummaryContainer');
    const tbody = document.getElementById('attSummaryBody');

    if (res.ok && res.summary) {
      container.style.display = 'block';
      if (res.summary.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:20px;">No students enrolled in this section.</td></tr>';
      } else {
        tbody.innerHTML = res.summary.map(r => `
          <tr>
            <td><strong>${r.enrollment_number}</strong></td>
            <td>
              ${r.full_name}
              <div style="font-size:0.75rem; color:var(--text-muted);">Joined: ${r.official_enrollment_date} • ${r.account_status}</div>
            </td>
            <td>${r.total_conducted}</td>
            <td>${r.total_present}</td>
            <td>${r.total_absent}</td>
            <td><span class="badge ${r.total_conducted === 0 ? 'badge-info' : (r.shortage_alert ? 'badge-danger' : 'badge-success')}">${r.display_percentage}</span></td>
            <td>${r.total_conducted === 0 ? '<span class="badge badge-info">Not Available</span>' : (r.shortage_alert ? '<span class="badge badge-danger">Shortage Alert (&lt;75%)</span>' : '<span class="badge badge-success">Regular</span>')}</td>
          </tr>
        `).join('');
      }
    } else {
      API.showToast(res.message || 'Failed to load attendance summary', true);
    }
  });

  // =====================================================================
  // 5. ACADEMIC MANAGEMENT (Marks, Syllabus & Topics, Materials)
  // =====================================================================
  let currentMaxMarks = 40;

  document.getElementById('btnLoadMarksSheet').addEventListener('click', async () => {
    const val = document.getElementById('marksAssignmentSelect').value;
    const examType = document.getElementById('marksExamTypeSelect').value;
    const maxInput = parseFloat(document.getElementById('marksMaxMarksInput').value || 40);

    if (!val || !examType) return API.showToast('Please select a class and exam type.', true);

    const [subjectId, sectionId] = val.split('_');
    const res = await API.get(`/teacher/marks-sheet?subject_id=${subjectId}&section_id=${sectionId}&exam_type=${encodeURIComponent(examType)}`);

    const container = document.getElementById('marksSheetContainer');
    const tbody = document.getElementById('marksTableBody');
    const indicator = document.getElementById('marksStatusIndicator');

    if (res.ok && res.data) {
      if (res.data.students.length === 0) {
        container.style.display = 'none';
        return API.showToast('No students enrolled in this section.', true);
      }

      const assessment = res.data.assessment;
      currentMaxMarks = assessment ? parseFloat(assessment.max_marks) : maxInput;
      document.getElementById('marksMaxMarksInput').value = currentMaxMarks;
      document.getElementById('marksMaxBadge').textContent = `Max Marks: ${currentMaxMarks}`;
      document.getElementById('marksColHeader').textContent = `Marks Obtained (/ ${currentMaxMarks})`;

      if (assessment && assessment.exam_date) {
        document.getElementById('marksExamDate').value = assessment.exam_date.slice(0, 10);
      }

      container.style.display = 'block';
      if (assessment && assessment.is_published) {
        indicator.innerHTML = '<span class="badge badge-success">🚀 Marks are Published</span>';
      } else if (assessment) {
        indicator.innerHTML = '<span class="badge badge-warning">✏️ Saved as Draft (Not visible to students)</span>';
      } else {
        indicator.innerHTML = '<span class="badge badge-info">✨ New Marks Entry</span>';
      }

      tbody.innerHTML = res.data.students.map(s => `
        <tr data-student-id="${s.student_id}">
          <td><strong>${s.enrollment_number}</strong></td>
          <td>${s.full_name}</td>
          <td>
            <input type="number" min="0" max="${currentMaxMarks}" step="0.5" class="form-control mark-input" 
                   style="width: 110px; font-weight: bold;" placeholder="0-${currentMaxMarks}" value="${s.marks_obtained !== null ? s.marks_obtained : ''}">
          </td>
          <td>
            <input type="text" class="form-control mark-remark" placeholder="Remarks..." value="${s.remarks || ''}">
          </td>
        </tr>
      `).join('');
    } else {
      API.showToast(res.message || 'Error loading marks sheet', true);
    }
  });

  async function handleSaveMarks(isPublished) {
    const val = document.getElementById('marksAssignmentSelect').value;
    const examType = document.getElementById('marksExamTypeSelect').value;
    const examDate = document.getElementById('marksExamDate').value;
    const maxMarks = parseFloat(document.getElementById('marksMaxMarksInput').value || 40);
    if (!val) return API.showToast('Please load a marks sheet first.', true);
    const [subjectId, sectionId] = val.split('_');

    const marks = [];
    for (const tr of document.querySelectorAll('#marksTableBody tr')) {
      const studentId = tr.dataset.studentId;
      const score = tr.querySelector('.mark-input').value;
      const remarks = tr.querySelector('.mark-remark').value;

      if (score !== '') {
        const num = parseFloat(score);
        if (isNaN(num) || num < 0 || num > maxMarks) {
          return API.showToast(`Invalid marks: ${score}. Must be between 0 and ${maxMarks}.`, true);
        }
        marks.push({ student_id: studentId, marks_obtained: num, remarks });
      }
    }

    const res = await API.post('/teacher/marks', {
      subject_id: subjectId,
      section_id: sectionId,
      exam_type: examType,
      exam_date: examDate,
      max_marks: maxMarks,
      is_published: isPublished ? 1 : 0,
      marks
    });

    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('marksMaxBadge').textContent = `Max Marks: ${maxMarks}`;
      document.getElementById('marksColHeader').textContent = `Marks Obtained (/ ${maxMarks})`;
      document.getElementById('marksStatusIndicator').innerHTML = isPublished
        ? '<span class="badge badge-success">🚀 Marks are Published</span>'
        : '<span class="badge badge-warning">✏️ Saved as Draft (Not visible to students)</span>';
      loadDashboardStats();
    } else {
      API.showToast(res.message || 'Failed to save marks', true);
    }
  }

  document.getElementById('btnSaveMarksDraft').addEventListener('click', () => handleSaveMarks(false));
  document.getElementById('btnPublishMarks').addEventListener('click', () => handleSaveMarks(true));

  // Syllabus Documents
  async function loadSyllabusList() {
    const res = await API.get('/teacher/syllabus');
    const tbody = document.getElementById('syllabusTableBody');
    const emptyNotice = document.getElementById('syllabusEmptyState');

    if (res.ok && res.list) {
      if (res.list.length === 0) {
        tbody.innerHTML = '';
        emptyNotice.style.display = 'block';
      } else {
        emptyNotice.style.display = 'none';
        tbody.innerHTML = res.list.map(item => `
          <tr>
            <td><strong>${item.subject_code}</strong> (${item.subject_name})</td>
            <td><span class="badge badge-info">${item.exam_name}</span></td>
            <td>${item.exam_date ? new Date(item.exam_date).toLocaleDateString() : 'N/A'}</td>
            <td>${item.description || '—'}</td>
            <td>
              ${item.file_path
                ? `<a href="/${item.file_path}" target="_blank" class="btn btn-secondary btn-sm">📥 Download PDF</a>`
                : '<span style="color:var(--text-muted); font-size:0.82rem;">Text Description</span>'}
            </td>
            <td>${new Date(item.created_at).toLocaleDateString()}</td>
          </tr>
        `).join('');
      }
    }
  }

  document.getElementById('formUploadSyllabus').addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = document.getElementById('syllabusFileInput').files[0];
    const desc = document.getElementById('syllabusDesc').value;
    if (!file && !desc.trim()) {
      return API.showToast('Please select a PDF file or provide syllabus description.', true);
    }

    const formData = new FormData();
    formData.append('subject_id', document.getElementById('syllabusSubjectSelect').value);
    formData.append('exam_name', document.getElementById('syllabusExamName').value);
    formData.append('exam_date', document.getElementById('syllabusExamDate').value);
    formData.append('description', desc);
    if (file) formData.append('file', file);

    const res = await API.post('/teacher/syllabus', formData);
    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('formUploadSyllabus').reset();
      loadSyllabusList();
      loadDashboardStats();
    } else {
      API.showToast(res.message || 'Upload failed', true);
    }
  });

  // Structured Syllabus Units & Topics
  async function loadSyllabusTopics() {
    const res = await API.get('/teacher/syllabus-topics');
    const container = document.getElementById('syllabusTopicsContainer');
    if (res.ok && res.topics) {
      if (res.topics.length === 0) {
        container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📖</div><div class="empty-state-title">No Structured Topics Yet</div><div class="empty-state-desc">Add unit-wise syllabus topics above so students can track and study them in their Study Planner.</div></div>`;
        return;
      }
      let html = `<div class="table-responsive"><table><thead><tr><th>Subject</th><th>Exam</th><th>Unit</th><th>Topic</th><th>Action</th></tr></thead><tbody>`;
      res.topics.forEach(t => {
        html += `<tr>
          <td><strong>${t.subject_code}</strong> - ${t.subject_name}</td>
          <td><span class="badge badge-info">${t.exam_type}</span></td>
          <td>${t.unit_name}</td>
          <td>${t.topic_title}</td>
          <td><button class="btn btn-secondary btn-sm btn-del-topic" data-id="${t.id}">Remove</button></td>
        </tr>`;
      });
      html += '</tbody></table></div>';
      container.innerHTML = html;

      container.querySelectorAll('.btn-del-topic').forEach(btn => {
        btn.addEventListener('click', async () => {
          const dRes = await API.delete(`/teacher/syllabus-topics/${btn.dataset.id}`);
          if (dRes.ok && dRes.success) {
            API.showToast(dRes.message);
            loadSyllabusTopics();
          }
        });
      });
    }
  }

  document.getElementById('formAddSyllabusTopic').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await API.post('/teacher/syllabus-topics', {
      subject_id: document.getElementById('topicSubjectSelect').value,
      exam_type: document.getElementById('topicExamType').value,
      unit_name: document.getElementById('topicUnitName').value,
      topic_title: document.getElementById('topicTitleInput').value
    });
    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('topicTitleInput').value = '';
      loadSyllabusTopics();
    } else {
      API.showToast(res.message || 'Failed to add topic', true);
    }
  });

  // Activities, Assignments, PPTs & Notes
  async function loadActivitiesList() {
    const res = await API.get('/teacher/activities');
    const tbody = document.getElementById('activitiesTableBody');
    const emptyNotice = document.getElementById('actEmptyState');

    if (res.ok && res.activities) {
      if (res.activities.length === 0) {
        tbody.innerHTML = '';
        emptyNotice.style.display = 'block';
      } else {
        emptyNotice.style.display = 'none';
        tbody.innerHTML = res.activities.map(act => `
          <tr>
            <td>
              <strong>${act.title}</strong>
              ${act.attachment_path ? `<div><a href="/${act.attachment_path}" target="_blank" style="font-size:0.78rem;">📎 ${act.attachment_name || 'Attachment'}</a></div>` : ''}
            </td>
            <td>${act.subject_code}</td>
            <td><span class="badge badge-info">Sec ${act.section_name}</span></td>
            <td><span class="badge badge-warning">${act.activity_type}</span></td>
            <td>${new Date(act.deadline).toLocaleString()}</td>
            <td>
              ${act.total_submissions} submitted 
              ${act.pending_evaluation > 0 ? `<span class="badge badge-danger">${act.pending_evaluation} to grade</span>` : ''}
            </td>
            <td>
              <button class="btn btn-secondary btn-sm btn-view-subs" data-id="${act.id}" data-title="${act.title}">
                Submissions (${act.total_submissions})
              </button>
            </td>
          </tr>
        `).join('');

        document.querySelectorAll('.btn-view-subs').forEach(btn => {
          btn.addEventListener('click', () => viewSubmissions(btn.dataset.id, btn.dataset.title));
        });
      }
    }
  }

  document.getElementById('formCreateActivity').addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = document.getElementById('actAssignmentSelect').value;
    if (!val) return API.showToast('Please select an assigned class.', true);
    const [subjectId, sectionId] = val.split('_');

    const formData = new FormData();
    formData.append('subject_id', subjectId);
    formData.append('section_id', sectionId);
    formData.append('activity_type', document.getElementById('actTypeSelect').value);
    formData.append('title', document.getElementById('actTitle').value);
    formData.append('deadline', document.getElementById('actDeadline').value);
    formData.append('max_marks', document.getElementById('actMaxMarks').value);
    formData.append('description', document.getElementById('actDescription').value);

    const attFile = document.getElementById('actAttachment').files[0];
    if (attFile) formData.append('attachment', attFile);

    const res = await API.post('/teacher/activities', formData);
    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('formCreateActivity').reset();
      loadActivitiesList();
      loadDashboardStats();
    } else {
      API.showToast(res.message || 'Creation failed', true);
    }
  });

  async function viewSubmissions(activityId, title) {
    const modal = document.getElementById('submissionModal');
    const modalTitle = document.getElementById('submissionModalTitle');
    const tbody = document.getElementById('submissionTableBody');

    modalTitle.textContent = `Submissions for: ${title}`;
    modal.style.display = 'block';

    const res = await API.get(`/teacher/activities/${activityId}/submissions`);
    if (res.ok && res.submissions) {
      if (res.submissions.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding: 24px; color: var(--text-muted);">No submissions received yet.</td></tr>';
      } else {
        tbody.innerHTML = res.submissions.map(sub => `
          <tr>
            <td><strong>${sub.enrollment_number}</strong></td>
            <td>${sub.student_name}</td>
            <td>${new Date(sub.submitted_at).toLocaleString()}</td>
            <td>
              ${sub.file_path ? `<a href="/${sub.file_path}" target="_blank" class="btn btn-secondary btn-sm">📎 ${sub.original_filename || 'Download File'}</a>` : ''}
              ${sub.submission_text ? `<div style="font-size:0.82rem; color:var(--text-secondary); margin-top:4px;">"${sub.submission_text}"</div>` : ''}
            </td>
            <td><span class="badge ${sub.status === 'evaluated' ? 'badge-success' : 'badge-warning'}">${sub.status}</span></td>
            <td>
              <input type="number" step="0.5" class="form-control sub-grade-input" style="width: 80px;" 
                     value="${sub.marks_obtained !== null ? sub.marks_obtained : ''}" placeholder="Marks">
            </td>
            <td>
              <div style="display: flex; gap: 6px;">
                <input type="text" class="form-control sub-feedback-input" placeholder="Feedback..." value="${sub.teacher_feedback || ''}">
                <button class="btn btn-primary btn-sm btn-grade-sub" data-sub-id="${sub.id}">Grade</button>
              </div>
            </td>
          </tr>
        `).join('');

        tbody.querySelectorAll('.btn-grade-sub').forEach(btn => {
          btn.addEventListener('click', async (e) => {
            const tr = e.target.closest('tr');
            const subId = btn.dataset.subId;
            const marks = tr.querySelector('.sub-grade-input').value;
            const feedback = tr.querySelector('.sub-feedback-input').value;

            if (marks === '') return API.showToast('Please enter marks to evaluate.', true);

            const evalRes = await API.post(`/teacher/submissions/${subId}/evaluate`, {
              marks_obtained: parseFloat(marks),
              teacher_feedback: feedback,
              status: 'evaluated'
            });

            if (evalRes.ok && evalRes.success) {
              API.showToast('Graded successfully!');
              viewSubmissions(activityId, title);
              loadDashboardStats();
            } else {
              API.showToast(evalRes.message || 'Evaluation failed', true);
            }
          });
        });
      }
    }
  }

  document.getElementById('btnCloseSubmissions').addEventListener('click', () => {
    document.getElementById('submissionModal').style.display = 'none';
  });

  // =====================================================================
  // 6. PERFORMANCE & REMARKS
  // =====================================================================
  async function loadRemarksList() {
    const res = await API.get('/teacher/remarks');
    const tbody = document.getElementById('remarksTableBody');
    const emptyNotice = document.getElementById('remarksEmptyState');

    if (res.ok && res.remarks) {
      if (res.remarks.length === 0) {
        tbody.innerHTML = '';
        emptyNotice.style.display = 'block';
      } else {
        emptyNotice.style.display = 'none';
        tbody.innerHTML = res.remarks.map(rem => `
          <tr>
            <td><strong>${rem.student_name}</strong> (${rem.enrollment_number})</td>
            <td>${rem.subject_name}</td>
            <td><span class="badge badge-info">${rem.remark_category || 'Academic'}</span></td>
            <td>${rem.remark_text}</td>
            <td><span style="color: var(--accent-blue);">${rem.improvement_suggestion || '—'}</span></td>
            <td>${new Date(rem.created_at).toLocaleDateString()}</td>
          </tr>
        `).join('');
      }
    }
  }

  document.getElementById('formAddRemark').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await API.post('/teacher/remarks', {
      student_id: document.getElementById('remarkStudentSelect').value,
      subject_id: document.getElementById('remarkSubjectSelect').value,
      remark_category: document.getElementById('remarkCategorySelect').value,
      remark_text: document.getElementById('remarkText').value,
      improvement_suggestion: document.getElementById('remarkSuggestion').value
    });

    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('formAddRemark').reset();
      loadRemarksList();
    } else {
      API.showToast(res.message || 'Error adding remark', true);
    }
  });

  document.getElementById('btnGenerateReport').addEventListener('click', async () => {
    const sectionId = document.getElementById('reportSectionSelect').value;
    const subjectId = document.getElementById('reportSubjectSelect').value;
    if (!sectionId) return API.showToast('Please select an assigned section.', true);

    const url = subjectId
      ? `/teacher/report?section_id=${sectionId}&subject_id=${subjectId}`
      : `/teacher/report?section_id=${sectionId}`;

    const res = await API.get(url);
    const container = document.getElementById('reportContainer');
    const summaryBox = document.getElementById('reportSummaryBox');
    const tbody = document.getElementById('reportBody');

    if (res.ok && res.report) {
      if (res.classSummary) {
        summaryBox.style.display = 'block';
        summaryBox.innerHTML = `
          <div class="ai-header"><span class="ai-badge">Class Summary</span><strong style="color:#1e3a8a;">Performance & Support Analysis</strong></div>
          <div style="display:flex; gap:24px; flex-wrap:wrap; font-size:0.9rem;">
            <div>Total Students: <strong>${res.classSummary.totalStudents}</strong></div>
            <div>Class Average Attendance: <strong>${res.classSummary.avgAttendance !== null ? res.classSummary.avgAttendance + '%' : 'Not Available'}</strong></div>
            <div>Students Needing Support: <strong style="color:${res.classSummary.studentsNeedingSupport > 0 ? '#dc2626' : '#10b981'};">${res.classSummary.studentsNeedingSupport}</strong></div>
          </div>
        `;
      }

      if (res.report.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding: 24px;">No students found in this section.</td></tr>';
      } else {
        tbody.innerHTML = res.report.map(item => {
          const att = item.attendance;
          const attBadge = att.conducted === 0 ? 'badge-info' : (att.percentage >= 75.0 ? 'badge-success' : 'badge-danger');
          const marksStr = item.marks.length > 0
            ? item.marks.map(m => `${m.subject_code} ${m.exam_type}: <strong>${m.marks_obtained}/${m.max_marks}</strong>`).join('<br>')
            : '—';

          return `
            <tr>
              <td><strong>${item.enrollment_number}</strong></td>
              <td>${item.full_name}</td>
              <td>${att.conducted}</td>
              <td>${att.present}</td>
              <td><span class="badge ${attBadge}">${att.displayPercentage || 'Not Available'}</span></td>
              <td style="font-size:0.82rem;">${marksStr}</td>
              <td>${item.avgMarkPct !== null ? `${item.avgMarkPct}%` : '—'}</td>
              <td>
                ${item.needsSupport
                  ? `<span class="badge badge-danger">Needs Support</span><div style="font-size:0.75rem; color:#dc2626; margin-top:2px;">${item.supportReasons.join(', ')}</div>`
                  : '<span class="badge badge-success">On Track</span>'}
              </td>
            </tr>
          `;
        }).join('');
      }
      container.style.display = 'block';
    } else {
      API.showToast(res.message || 'Failed to generate report', true);
    }
  });

  // Initial Load
  loadAllData();
});
