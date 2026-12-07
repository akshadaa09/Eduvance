/**
 * Eduvance SPMS - Student Portal JavaScript Controller
 */

document.addEventListener('DOMContentLoaded', async () => {
  const currentUser = API.requireAuth('student');
  if (!currentUser) return;

  // Chart instances
  let attendanceChartInstance = null;
  let marksChartInstance = null;
  let studyProgressChartInstance = null;

  // State
  let assignedSubjects = [];
  let selectedSubjectExplorerId = null;
  let plannerData = null;
  let allStudentActivities = [];

  // UI Profile Elements
  document.getElementById('userName').textContent = currentUser.full_name;
  document.getElementById('userAvatar').textContent = currentUser.full_name.charAt(0).toUpperCase();

  // Navigation
  const tabTitle = document.getElementById('tabTitle');
  const tabSubtitle = document.getElementById('tabSubtitle');

  const tabMeta = {
    'tab-dashboard': { title: 'Student Dashboard', subtitle: 'Your academic journey, assigned subjects, attendance, and upcoming exams' },
    'tab-attendance': { title: 'My Attendance', subtitle: 'Daily and subject-wise class attendance and eligibility alerts' },
    'tab-records': { title: 'Academic Records', subtitle: 'Subject-wise explorer, MST marks, syllabus, assignments, and study materials' },
    'tab-remarks': { title: 'Teacher Remarks', subtitle: 'Read-only academic and participation feedback from your instructors' },
    'tab-planner': { title: 'My Study Planner', subtitle: 'Personal study goals, syllabus integration, focus timer, AI assistant, and progress' }
  };

  API.initSidebarNavigation((targetTab, subpanelId, extraFilter) => {
    if (tabMeta[targetTab]) {
      tabTitle.textContent = tabMeta[targetTab].title;
      tabSubtitle.textContent = tabMeta[targetTab].subtitle;
    }
    if (extraFilter && document.getElementById('activityTypeFilter')) {
      document.getElementById('activityTypeFilter').value = extraFilter;
      renderStudentActivities();
    }
    if (targetTab === 'tab-attendance' && attendanceChartInstance) attendanceChartInstance.resize();
    if (targetTab === 'tab-records' && marksChartInstance) marksChartInstance.resize();
    if (targetTab === 'tab-planner' && studyProgressChartInstance) studyProgressChartInstance.resize();
  });

  // Sub-tabs switching
  document.querySelectorAll('.sub-tabs').forEach(group => {
    const buttons = group.querySelectorAll('.sub-tab-btn');
    const parentSection = group.closest('.tab-section');
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        buttons.forEach(b => b.classList.remove('active'));
        parentSection.querySelectorAll('.sub-panel').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(btn.dataset.subpanel).classList.add('active');

        if (btn.dataset.subpanel === 'rec-marks' && marksChartInstance) marksChartInstance.resize();
        if (btn.dataset.subpanel === 'pl-progress' && studyProgressChartInstance) studyProgressChartInstance.resize();
      });
    });
  });

  document.getElementById('btnLogout').addEventListener('click', () => API.clearSession());
  document.getElementById('btnRefresh').addEventListener('click', () => {
    loadAllStudentData();
    API.showToast('Data refreshed');
  });

  // =====================================================================
  // LOAD ALL STUDENT DATA
  // =====================================================================
  async function loadAllStudentData() {
    await Promise.all([
      loadDashboard(),
      loadAttendance(),
      loadSubjectExplorer(),
      loadMarks(),
      loadSyllabus(),
      loadActivities(),
      loadRemarks(),
      loadAiInsights(),
      loadNotifications(),
      loadPlannerOverview()
    ]);
  }

  // 1. Dashboard
  async function loadDashboard() {
    const res = await API.get('/student/dashboard');
    if (res.ok && res.data) {
      const prof = res.data.profile;
      document.getElementById('bannerName').textContent = prof.full_name;
      document.getElementById('bannerEnroll').textContent = prof.enrollment_number;
      document.getElementById('userEnrollment').textContent = prof.enrollment_number;
      document.getElementById('bannerSection').textContent = prof.section_name;
      document.getElementById('bannerSem').textContent = `Semester ${prof.semester_number}`;
      document.getElementById('bannerSession').textContent = prof.session_name;
      document.getElementById('bannerJoinDate').textContent = prof.official_enrollment_date || '—';

      const attPct = res.data.attendance.overallPercentage;
      const attDisplay = res.data.attendance.displayPercentage || (attPct !== null && attPct !== undefined ? `${attPct}%` : 'Not Available');
      document.getElementById('bannerAttendance').textContent = attDisplay;
      document.getElementById('statAttendance').textContent = attDisplay;

      const attSub = document.getElementById('statAttendanceSub');
      if (res.data.attendance.totalConducted === 0 || attPct === null) {
        attSub.textContent = 'No eligible classes conducted yet';
        attSub.style.color = 'var(--text-muted)';
      } else if (attPct >= 75.0) {
        attSub.textContent = 'Eligible (≥ 75%)';
        attSub.style.color = '#10b981';
      } else {
        attSub.textContent = 'Shortage (< 75%)';
        attSub.style.color = '#ef4444';
      }

      assignedSubjects = res.data.assignedSubjects || [];
      document.getElementById('statAssignedSubjects').textContent = assignedSubjects.length;
      document.getElementById('statMarksCount').textContent = res.data.publishedMarks ? res.data.publishedMarks.length : 0;
      document.getElementById('statPendingAssignments').textContent = res.data.pendingAssignmentsCount || 0;

      // Assigned Subjects List
      const subListDiv = document.getElementById('dashboardSubjectsList');
      if (assignedSubjects.length === 0) {
        subListDiv.innerHTML = '<p style="color:var(--text-muted); font-size:0.88rem;">No subjects assigned to your semester yet.</p>';
      } else {
        subListDiv.innerHTML = assignedSubjects.map(s => `
          <div style="padding:10px 12px; border-bottom:1px solid var(--border-color); display:flex; justify-content:space-between; align-items:center;">
            <div>
              <strong>${s.subject_code}</strong> — ${s.subject_name}
              <div style="font-size:0.8rem; color:var(--text-muted);">Teacher: ${s.teacher_name || 'Not assigned yet'}</div>
            </div>
            <button class="btn btn-secondary btn-sm btn-jump-subject" data-id="${s.subject_id}">View →</button>
          </div>
        `).join('');

        subListDiv.querySelectorAll('.btn-jump-subject').forEach(btn => {
          btn.addEventListener('click', () => {
            selectedSubjectExplorerId = String(btn.dataset.id);
            const navTarget = document.querySelector('.nav-sublink[data-tab="tab-records"][data-subpanel="rec-by-subject"]');
            if (navTarget) {
              navTarget.click();
            } else {
              document.querySelectorAll('.tab-section').forEach(s => s.classList.remove('active'));
              document.getElementById('tab-records')?.classList.add('active');
              document.querySelector('.sub-tab-btn[data-subpanel="rec-by-subject"]')?.click();
            }
            loadSingleSubjectDetail(btn.dataset.id);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          });
        });
      }

      // Upcoming Exams & Recent Marks
      const upDiv = document.getElementById('dashboardUpcomingExams');
      let upHtml = '';
      if (res.data.upcomingExams && res.data.upcomingExams.length > 0) {
        upHtml += '<div style="margin-bottom:12px;"><strong style="font-size:0.86rem; color:var(--primary-blue);">Upcoming Examinations</strong>';
        res.data.upcomingExams.forEach(ex => {
          upHtml += `<div style="padding:6px 10px; margin-top:6px; background:#eff6ff; border-radius:6px; font-size:0.85rem;">
            <strong>${ex.subject_code}</strong> (${ex.exam_type}) — ${new Date(ex.exam_date).toLocaleDateString()}
          </div>`;
        });
        upHtml += '</div>';
      }
      if (res.data.publishedMarks && res.data.publishedMarks.length > 0) {
        upHtml += '<div><strong style="font-size:0.86rem; color:var(--primary-navy);">Recent MST Marks</strong>';
        res.data.publishedMarks.slice(0, 4).forEach(m => {
          upHtml += `<div style="padding:6px 10px; margin-top:6px; background:#f8fafc; border-radius:6px; font-size:0.85rem; display:flex; justify-content:space-between;">
            <span><strong>${m.subject_code}</strong> (${m.exam_type})</span>
            <strong>${m.marks_obtained}/${m.max_marks}</strong>
          </div>`;
        });
        upHtml += '</div>';
      }
      if (!upHtml) {
        upHtml = '<p style="color:var(--text-muted); font-size:0.88rem;">No upcoming exams or published marks available yet.</p>';
      }
      upDiv.innerHTML = upHtml;

      // Timetable
      const ttCard = document.getElementById('dashboardTimetableCard');
      const ttDiv = document.getElementById('dashboardTimetable');
      if (res.data.timetable && res.data.timetable.length > 0) {
        ttCard.style.display = 'block';
        ttDiv.innerHTML = `<div class="table-responsive"><table><thead><tr><th>Day</th><th>Time</th><th>Subject</th><th>Teacher</th><th>Room</th></tr></thead><tbody>` +
          res.data.timetable.map(t => `<tr>
            <td><strong>${t.day_of_week}</strong></td>
            <td>${t.start_time.slice(0, 5)} - ${t.end_time.slice(0, 5)}</td>
            <td>${t.subject_code} - ${t.subject_name}</td>
            <td>${t.teacher_name}</td>
            <td>${t.room_number || '—'}</td>
          </tr>`).join('') + '</tbody></table></div>';
      } else {
        ttCard.style.display = 'none';
      }

      // Notifications
      const notifDiv = document.getElementById('dashboardNotifications');
      if (!res.data.notifications || res.data.notifications.length === 0) {
        notifDiv.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon">🔔</div>
            <div class="empty-state-title">No Notifications Yet</div>
            <div class="empty-state-desc">Notifications for published marks, syllabus uploads, and evaluations will appear here.</div>
          </div>
        `;
      } else {
        notifDiv.innerHTML = '<div style="display: flex; flex-direction: column; gap: 8px;">' +
          res.data.notifications.map(n => `
            <div style="padding: 10px 14px; background: #f8fafc; border-radius: var(--radius-sm); border-left: 3px solid var(--accent-blue);">
              <div style="font-weight: 600; font-size: 0.9rem;">${n.title}</div>
              <div style="font-size: 0.82rem; color: var(--text-secondary); margin-top: 2px;">${n.message}</div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 4px;">${new Date(n.created_at).toLocaleString()}</div>
            </div>
          `).join('') + '</div>';
      }
    }
  }

  // 2. Attendance & Daily History
  async function loadAttendance() {
    const res = await API.get('/student/attendance');
    const tbody = document.getElementById('attTableBody');
    const emptyNotice = document.getElementById('attTableEmpty');
    const chartCanvas = document.getElementById('attendanceChart');
    const chartEmpty = document.getElementById('attChartEmpty');
    const alertBox = document.getElementById('attShortageAlertBox');

    if (res.ok && res.data) {
      const overall = res.data.overall;
      document.getElementById('attConducted').textContent = overall.totalConducted;
      document.getElementById('attPresent').textContent = overall.totalPresent;
      document.getElementById('attPercentage').textContent = overall.displayPercentage || (overall.percentage !== null ? `${overall.percentage}%` : 'Not Available');

      const crit = document.getElementById('attCriteriaText');
      if (overall.totalConducted === 0 || overall.percentage === null) {
        crit.textContent = `No conducted classes since ${res.data.official_enrollment_date || 'enrollment'}`;
        crit.style.color = 'var(--text-muted)';
      } else if (overall.percentage >= 75.0) {
        crit.textContent = `Eligible for Examination (≥ 75%) • Joined ${res.data.official_enrollment_date || ''}`;
        crit.style.color = '#10b981';
      } else {
        crit.textContent = `Attendance Shortage (< 75%) • Joined ${res.data.official_enrollment_date || ''}`;
        crit.style.color = '#ef4444';
      }

      const subjects = res.data.subjects || [];
      const shortages = subjects.filter(s => s.shortage_alert);
      if (shortages.length > 0) {
        alertBox.style.display = 'block';
        alertBox.textContent = `⚠️ Attendance Shortage Alert: Below 75% in ${shortages.map(s => `${s.subject_code} (${s.percentage}%)`).join(', ')}.`;
      } else {
        alertBox.style.display = 'none';
      }

      // Render Attendance Insights & Classes Needed Calculator
      const insights = res.data.attendanceInsights;
      const insSummaryEl = document.getElementById('attInsightsSummary');
      const insListEl = document.getElementById('attInsightsList');
      if (insSummaryEl && insListEl) {
        if (!insights || insights.status === 'no_classes') {
          insSummaryEl.textContent = (insights && insights.summary) || 'No attendance classes have been conducted since your official enrollment date.';
          insListEl.innerHTML = '';
        } else {
          insSummaryEl.innerHTML = `<strong>${insights.summary}</strong>`;
          const items = insights.subjectSuggestions || [];
          insListEl.innerHTML = items.map(item => {
            const isShort = item.status === 'shortage';
            const bg = isShort ? '#fef2f2' : '#f0fdf4';
            const border = isShort ? '#fecaca' : '#bbf7d0';
            const badge = isShort ? 'badge-danger' : 'badge-success';
            return `<div style="padding:10px 12px; background:${bg}; border:1px solid ${border}; border-radius:8px; display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
              <div>
                <strong>${item.subject_code} - ${item.subject_name}</strong> (${item.percentage}%)
                <div style="font-size:0.84rem; color:var(--text-secondary); margin-top:2px;">${item.message}</div>
              </div>
              <span class="badge ${badge}">${isShort ? `Attend next ${item.classes_needed} class(es)` : 'Eligible (>=75%)'}</span>
            </div>`;
          }).join('');
        }
      }

      if (subjects.length === 0) {
        tbody.innerHTML = '';
        emptyNotice.style.display = 'block';
        chartCanvas.style.display = 'none';
        chartEmpty.style.display = 'block';
        if (attendanceChartInstance) attendanceChartInstance.destroy();
      } else {
        emptyNotice.style.display = 'none';
        chartEmpty.style.display = 'none';
        chartCanvas.style.display = 'block';

        const labels = [];
        const dataValues = [];
        const backgroundColors = [];

        tbody.innerHTML = subjects.map(sub => {
          const hasClasses = sub.total_conducted > 0 && sub.percentage !== null;
          const isEligible = hasClasses && sub.percentage >= 75.0;
          labels.push(sub.subject_code);
          dataValues.push(hasClasses ? sub.percentage : 0);
          backgroundColors.push(!hasClasses ? '#94a3b8' : (isEligible ? '#10b981' : '#ef4444'));

          return `
            <tr>
              <td><strong>${sub.subject_code}</strong></td>
              <td>${sub.subject_name}</td>
              <td>${sub.total_conducted}</td>
              <td>${sub.total_present}</td>
              <td>${sub.total_absent}</td>
              <td><span class="badge ${!hasClasses ? 'badge-info' : (isEligible ? 'badge-success' : 'badge-danger')}">${sub.display_percentage || 'Not Available'}</span></td>
              <td>${!hasClasses ? '<span class="badge badge-info">Not Available</span>' : (isEligible ? '<span class="badge badge-success">Eligible</span>' : '<span class="badge badge-danger">Shortage</span>')}</td>
            </tr>
          `;
        }).join('');

        if (attendanceChartInstance) attendanceChartInstance.destroy();
        attendanceChartInstance = new Chart(chartCanvas.getContext('2d'), {
          type: 'bar',
          data: {
            labels,
            datasets: [{ label: 'Attendance %', data: dataValues, backgroundColor: backgroundColors, borderRadius: 6 }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: { y: { beginAtZero: true, max: 100, ticks: { callback: v => v + '%' } } },
            plugins: { legend: { display: false } }
          }
        });
      }

      // Daily History
      const histDiv = document.getElementById('attDailyHistory');
      const hist = res.data.dailyHistory || [];
      if (hist.length === 0) {
        histDiv.innerHTML = '<p style="color:var(--text-muted); font-size:0.88rem;">No daily attendance logs yet.</p>';
      } else {
        histDiv.innerHTML = `<div class="table-responsive"><table><thead><tr><th>Date</th><th>Subject</th><th>Status</th><th>Remarks</th></tr></thead><tbody>` +
          hist.map(h => `<tr>
            <td>${new Date(h.class_date).toLocaleDateString()}</td>
            <td><strong>${h.subject_code}</strong> - ${h.subject_name}</td>
            <td><span class="badge ${h.status === 'Present' ? 'badge-success' : 'badge-danger'}">${h.status}</span></td>
            <td>${h.remarks || '—'}</td>
          </tr>`).join('') + '</tbody></table></div>';
      }
    }
  }

  // 3A. Subject-Wise Academic Explorer
  async function loadSubjectExplorer() {
    const res = await API.get('/student/subjects');
    const pillsDiv = document.getElementById('subjectExplorerPills');
    if (res.ok && res.subjects) {
      if (res.subjects.length === 0) {
        pillsDiv.innerHTML = '<p style="color:var(--text-muted);">No subjects assigned to your semester/section yet.</p>';
        return;
      }
      pillsDiv.innerHTML = res.subjects.map(s => `
        <button class="subject-pill" data-subject-id="${s.subject_id}">
          <div style="font-weight:700; color:var(--primary-navy);">${s.subject_code}</div>
          <div style="font-size:0.84rem; color:var(--text-secondary);">${s.subject_name}</div>
          <div style="font-size:0.75rem; color:var(--text-muted); margin-top:4px;">${s.teacher_name || 'Teacher pending'}</div>
        </button>
      `).join('');

      pillsDiv.querySelectorAll('.subject-pill').forEach(pill => {
        pill.addEventListener('click', () => {
          pillsDiv.querySelectorAll('.subject-pill').forEach(p => p.classList.remove('active'));
          pill.classList.add('active');
          loadSingleSubjectDetail(pill.dataset.subjectId);
        });
      });

      // Auto-select first subject only if none already chosen (e.g. via Dashboard View button)
      if (selectedSubjectExplorerId) {
        pillsDiv.querySelectorAll('.subject-pill').forEach(p => {
          p.classList.toggle('active', p.dataset.subjectId === String(selectedSubjectExplorerId));
        });
      } else {
        const firstPill = pillsDiv.querySelector('.subject-pill');
        if (firstPill) {
          firstPill.classList.add('active');
          loadSingleSubjectDetail(firstPill.dataset.subjectId);
        }
      }
    }
  }

  async function loadSingleSubjectDetail(subjectId) {
    selectedSubjectExplorerId = String(subjectId);
    const detailDiv = document.getElementById('subjectExplorerDetail');
    detailDiv.innerHTML = '<p style="color:var(--text-muted); padding:16px;">Loading subject records...</p>';

    // Sync active pill
    document.querySelectorAll('#subjectExplorerPills .subject-pill').forEach(p => {
      p.classList.toggle('active', p.dataset.subjectId === String(subjectId));
    });

    const res = await API.get(`/student/subjects/${subjectId}/records`);
    if (!res.ok || !res.data) {
      detailDiv.innerHTML = `<div class="alert alert-danger" style="display:block;">${res.message || 'Unable to load subject details.'}</div>`;
      return;
    }

    const { subject, attendance, marks, syllabusDocs, syllabusTopics, activities, remarks } = res.data;

    let html = `
      <div style="padding:16px; background:#f8fafc; border-radius:var(--radius-md); border:1px solid var(--border-color); margin-bottom:20px; display:flex; justify-content:space-between; flex-wrap:wrap; gap:12px;">
        <div>
          <h3 style="color:var(--primary-navy);">${subject.subject_code} — ${subject.subject_name}</h3>
          <div style="font-size:0.86rem; color:var(--text-secondary); margin-top:4px;">
            Instructor: <strong>${subject.teacher_name || 'Not assigned'}</strong>
            ${subject.teacher_email ? ` (${subject.teacher_email})` : ''}
            ${subject.department ? ` • ${subject.department}` : ''}
          </div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:0.78rem; text-transform:uppercase; color:var(--text-muted);">Subject Attendance</div>
          <div style="font-size:1.35rem; font-weight:700; color:${attendance.total_conducted === 0 ? '#64748b' : (attendance.percentage >= 75 ? '#059669' : '#dc2626')};">
            ${attendance.display_percentage || 'Not Available'} (${attendance.total_present}/${attendance.total_conducted})
          </div>
        </div>
      </div>
    `;

    // MST Marks
    html += `<h4 style="margin-bottom:8px;">📝 Published Examination Marks</h4>`;
    if (marks.length === 0) {
      html += `<p style="color:var(--text-muted); font-size:0.86rem; margin-bottom:16px;">No published marks yet for this subject.</p>`;
    } else {
      html += `<div class="table-responsive" style="margin-bottom:18px;"><table><thead><tr><th>Exam</th><th>Score</th><th>Percentage</th><th>Remarks</th></tr></thead><tbody>` +
        marks.map(m => `<tr>
          <td><span class="badge badge-info">${m.exam_type}</span></td>
          <td><strong>${m.marks_obtained} / ${m.max_marks}</strong></td>
          <td>${((m.marks_obtained / m.max_marks) * 100).toFixed(1)}%</td>
          <td>${m.remarks || '—'}</td>
        </tr>`).join('') + '</tbody></table></div>';
    }

    // Syllabus & Topics
    html += `<h4 style="margin-bottom:8px;">📄 Syllabus & Units</h4>`;
    if (syllabusDocs.length === 0 && syllabusTopics.length === 0) {
      html += `<p style="color:var(--text-muted); font-size:0.86rem; margin-bottom:16px;">No syllabus uploaded yet for this subject.</p>`;
    } else {
      if (syllabusDocs.length > 0) {
        html += `<div style="display:flex; flex-direction:column; gap:8px; margin-bottom:12px;">` +
          syllabusDocs.map(d => `<div style="padding:10px; border:1px solid var(--border-color); border-radius:6px; display:flex; justify-content:space-between; align-items:center;">
            <div><strong>${d.exam_name}</strong> ${d.exam_date ? `(${new Date(d.exam_date).toLocaleDateString()})` : ''}<div style="font-size:0.82rem; color:var(--text-muted);">${d.description || ''}</div></div>
            ${d.file_path ? `<a href="/${d.file_path}" target="_blank" class="btn btn-secondary btn-sm">📥 PDF</a>` : ''}
          </div>`).join('') + '</div>';
      }
      if (syllabusTopics.length > 0) {
        html += `<div class="table-responsive" style="margin-bottom:18px;"><table><thead><tr><th>Exam</th><th>Unit</th><th>Topic</th></tr></thead><tbody>` +
          syllabusTopics.map(t => `<tr><td><span class="badge badge-info">${t.exam_type}</span></td><td>${t.unit_name}</td><td>${t.topic_title}</td></tr>`).join('') +
          '</tbody></table></div>';
      }
    }

    // Assignments & PPTs
    html += `<h4 style="margin-bottom:8px;">📁 Assignments, PPTs & Study Materials</h4>`;
    if (activities.length === 0) {
      html += `<p style="color:var(--text-muted); font-size:0.86rem; margin-bottom:16px;">No assignments or materials posted yet for this subject.</p>`;
    } else {
      html += `<div class="table-responsive" style="margin-bottom:18px;"><table><thead><tr><th>Title</th><th>Type</th><th>Deadline</th><th>Status</th><th>Score</th></tr></thead><tbody>` +
        activities.map(a => `<tr>
          <td><strong>${a.title}</strong> ${a.attachment_path ? `<a href="/${a.attachment_path}" target="_blank" style="font-size:0.78rem;">📎 File</a>` : ''}</td>
          <td><span class="badge badge-warning">${a.activity_type}</span></td>
          <td>${new Date(a.deadline).toLocaleDateString()}</td>
          <td>${a.submission_status ? `<span class="badge badge-success">${a.submission_status}</span>` : '<span class="badge badge-danger">Pending</span>'}</td>
          <td>${a.evaluated_marks !== null && a.evaluated_marks !== undefined ? `${a.evaluated_marks}/${a.max_marks}` : '—'}</td>
        </tr>`).join('') + '</tbody></table></div>';
    }

    // Teacher Remarks
    html += `<h4 style="margin-bottom:8px;">💬 Teacher Remarks</h4>`;
    if (remarks.length === 0) {
      html += `<p style="color:var(--text-muted); font-size:0.86rem;">No teacher remarks recorded for this subject.</p>`;
    } else {
      html += remarks.map(r => `<div style="padding:10px 12px; border-left:3px solid var(--accent-blue); background:#f8fafc; border-radius:4px; margin-bottom:8px; font-size:0.88rem;">
        <span class="badge badge-info">${r.remark_category || 'Academic'}</span> ${r.remark_text}
        ${r.improvement_suggestion ? `<div style="font-size:0.82rem; color:var(--accent-blue); margin-top:4px;">Suggestion: ${r.improvement_suggestion}</div>` : ''}
      </div>`).join('');
    }

    detailDiv.innerHTML = html;
  }

  // 3B. All MST Marks
  async function loadMarks() {
    const res = await API.get('/student/marks');
    const tbody = document.getElementById('marksTableBody');
    const emptyNotice = document.getElementById('marksTableEmpty');
    const chartCanvas = document.getElementById('marksChart');
    const chartEmpty = document.getElementById('marksChartEmpty');

    if (res.ok && res.marks) {
      if (res.marks.length === 0) {
        tbody.innerHTML = '';
        emptyNotice.style.display = 'block';
        chartCanvas.style.display = 'none';
        chartEmpty.style.display = 'block';
        if (marksChartInstance) marksChartInstance.destroy();
      } else {
        emptyNotice.style.display = 'none';
        chartEmpty.style.display = 'none';
        chartCanvas.style.display = 'block';

        const subjectMap = {};
        tbody.innerHTML = res.marks.map(m => {
          const pct = ((m.marks_obtained / m.max_marks) * 100).toFixed(1);
          if (!subjectMap[m.subject_code]) subjectMap[m.subject_code] = { mst1: 0, mst2: 0, max: parseFloat(m.max_marks || 40) };
          if (m.exam_type === 'MST-1') subjectMap[m.subject_code].mst1 = parseFloat(m.marks_obtained);
          if (m.exam_type === 'MST-2') subjectMap[m.subject_code].mst2 = parseFloat(m.marks_obtained);

          return `
            <tr>
              <td><strong>${m.subject_code}</strong></td>
              <td>${m.subject_name}</td>
              <td><span class="badge badge-info">${m.exam_type}</span></td>
              <td><strong>${m.marks_obtained}</strong></td>
              <td>${m.max_marks}</td>
              <td>${pct}%</td>
              <td>${m.remarks || '—'}</td>
            </tr>
          `;
        }).join('');

        const subCodes = Object.keys(subjectMap);
        if (marksChartInstance) marksChartInstance.destroy();
        marksChartInstance = new Chart(chartCanvas.getContext('2d'), {
          type: 'bar',
          data: {
            labels: subCodes,
            datasets: [
              { label: 'MST-1', data: subCodes.map(c => subjectMap[c].mst1), backgroundColor: '#3b82f6', borderRadius: 4 },
              { label: 'MST-2', data: subCodes.map(c => subjectMap[c].mst2), backgroundColor: '#10b981', borderRadius: 4 }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: { y: { beginAtZero: true, title: { display: true, text: 'Marks Obtained' } } }
          }
        });
      }
    }
  }

  // 3C. All Syllabus Documents & Structured Topics
  async function loadSyllabus() {
    const res = await API.get('/student/syllabus');
    const tbody = document.getElementById('syllabusTableBody');
    const emptyNotice = document.getElementById('syllabusEmpty');
    const topicsDiv = document.getElementById('allSyllabusTopicsDiv');

    if (res.ok && res.syllabus) {
      if (res.syllabus.length === 0) {
        tbody.innerHTML = '';
        emptyNotice.style.display = 'block';
      } else {
        emptyNotice.style.display = 'none';
        tbody.innerHTML = res.syllabus.map(s => `
          <tr>
            <td><strong>${s.subject_code}</strong> (${s.subject_name})</td>
            <td><span class="badge badge-info">${s.exam_name}</span></td>
            <td>${s.exam_date ? new Date(s.exam_date).toLocaleDateString() : 'TBA'}</td>
            <td>${s.description || '—'}</td>
            <td>${s.teacher_name}</td>
            <td>${s.file_path ? `<a href="/${s.file_path}" target="_blank" class="btn btn-secondary btn-sm">📥 Download PDF</a>` : '—'}</td>
          </tr>
        `).join('');
      }

      const topics = res.topics || [];
      if (topics.length === 0) {
        topicsDiv.innerHTML = '<p style="color:var(--text-muted); font-size:0.88rem;">No unit-wise topics added by teachers yet.</p>';
      } else {
        topicsDiv.innerHTML = `<div class="table-responsive"><table><thead><tr><th>Subject</th><th>Exam</th><th>Unit</th><th>Topic</th></tr></thead><tbody>` +
          topics.map(t => `<tr><td><strong>${t.subject_code}</strong> - ${t.subject_name}</td><td><span class="badge badge-info">${t.exam_type}</span></td><td>${t.unit_name}</td><td>${t.topic_title}</td></tr>`).join('') +
          '</tbody></table></div>';
      }
    }
  }

  // 3D. Assignments, PPTs & Materials
  async function loadActivities() {
    const res = await API.get('/student/activities');
    if (res.ok && res.activities) {
      allStudentActivities = res.activities;
      renderStudentActivities();
    }
  }

  function renderStudentActivities() {
    const tbody = document.getElementById('assignmentsTableBody');
    const emptyNotice = document.getElementById('assignmentsEmpty');
    const filterVal = (document.getElementById('activityTypeFilter') && document.getElementById('activityTypeFilter').value) || 'all';

    const list = allStudentActivities.filter(act => {
      const isMat = ['PPT', 'Notes', 'Study Material'].includes(act.activity_type);
      if (filterVal === 'materials') return isMat;
      if (filterVal === 'assignments') return !isMat;
      return true;
    });

    if (list.length === 0) {
      tbody.innerHTML = '';
      emptyNotice.style.display = 'block';
    } else {
      emptyNotice.style.display = 'none';
      tbody.innerHTML = list.map(act => {
        const isMaterialOnly = ['Notes', 'Study Material'].includes(act.activity_type);
        const isSubmitted = Boolean(act.submission_status);
        const isEvaluated = act.submission_status === 'evaluated';

        let evalHtml = '—';
        if (isEvaluated) {
          evalHtml = `<strong>${act.evaluated_marks}/${act.max_marks}</strong>`;
          if (act.teacher_feedback) evalHtml += `<div style="font-size:0.8rem; color:var(--text-muted);">${act.teacher_feedback}</div>`;
        }

        return `
          <tr>
            <td>
              <strong>${act.title}</strong>
              ${act.description ? `<div style="font-size: 0.8rem; color: var(--text-muted);">${act.description}</div>` : ''}
              ${act.attachment_path ? `<a href="/${act.attachment_path}" target="_blank" style="font-size:0.78rem;">📎 Download Material</a>` : ''}
            </td>
            <td>${act.subject_code}</td>
            <td><span class="badge badge-info">${act.activity_type}</span></td>
            <td>${new Date(act.deadline).toLocaleString()}</td>
            <td>
              ${isMaterialOnly
                ? '<span class="badge badge-info">Reference Material</span>'
                : (isSubmitted
                  ? `<span class="badge ${isEvaluated ? 'badge-success' : 'badge-warning'}">${act.submission_status}</span>`
                  : '<span class="badge badge-danger">Pending</span>')}
            </td>
            <td>${evalHtml}</td>
            <td>
              ${isMaterialOnly
                ? (act.attachment_path ? `<a href="/${act.attachment_path}" target="_blank" class="btn btn-secondary btn-sm">📥 Download</a>` : '—')
                : `<button class="btn btn-secondary btn-sm btn-open-submit" data-id="${act.id}" data-title="${act.title}">${isSubmitted ? 'Resubmit' : 'Submit Work'}</button>`}
            </td>
          </tr>
        `;
      }).join('');

      document.querySelectorAll('.btn-open-submit').forEach(btn => {
        btn.addEventListener('click', () => {
          document.getElementById('submitActivityId').value = btn.dataset.id;
          document.getElementById('submitModalTitle').textContent = `Submit Work: ${btn.dataset.title}`;
          document.getElementById('submitModal').style.display = 'block';
          document.getElementById('submitModal').scrollIntoView({ behavior: 'smooth' });
        });
      });
    }
  }

  if (document.getElementById('activityTypeFilter')) {
    document.getElementById('activityTypeFilter').addEventListener('change', renderStudentActivities);
  }

  document.getElementById('btnCloseSubmitModal').addEventListener('click', () => {
    document.getElementById('submitModal').style.display = 'none';
  });

  document.getElementById('formSubmitAssignment').addEventListener('submit', async (e) => {
    e.preventDefault();
    const actId = document.getElementById('submitActivityId').value;
    const file = document.getElementById('submissionFileInput').files[0];
    const text = document.getElementById('submissionText').value;
    if (!file && !text.trim()) return API.showToast('Please attach a file or write a submission note.', true);

    const formData = new FormData();
    if (file) formData.append('file', file);
    if (text) formData.append('submission_text', text);

    const res = await API.post(`/student/activities/${actId}/submit`, formData);
    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('formSubmitAssignment').reset();
      document.getElementById('submitModal').style.display = 'none';
      loadActivities();
      loadDashboard();
    } else {
      API.showToast(res.message || 'Submission failed', true);
    }
  });

  // 4. Teacher Remarks
  async function loadRemarks() {
    const res = await API.get('/student/remarks');
    const container = document.getElementById('remarksContainer');
    const emptyNotice = document.getElementById('remarksEmpty');

    if (res.ok && res.remarks) {
      if (res.remarks.length === 0) {
        container.innerHTML = '';
        emptyNotice.style.display = 'block';
      } else {
        emptyNotice.style.display = 'none';
        container.innerHTML = '<div style="display: flex; flex-direction: column; gap: 14px;">' +
          res.remarks.map(rem => `
            <div class="card" style="margin-bottom: 0; border-left: 4px solid var(--accent-blue);">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; flex-wrap:wrap; gap:8px;">
                <div>
                  <strong style="color: var(--primary-navy);">${rem.subject_name} (${rem.subject_code})</strong>
                  <span class="badge badge-info" style="margin-left:6px;">${rem.remark_category || 'Academic'}</span>
                </div>
                <div style="font-size: 0.78rem; color: var(--text-muted);">
                  By ${rem.teacher_name} • ${new Date(rem.created_at).toLocaleDateString()}
                </div>
              </div>
              <p style="font-size: 0.92rem; color: var(--text-primary); margin-bottom: 8px;">${rem.remark_text}</p>
              ${rem.improvement_suggestion ? `<div class="suggestion-box"><strong>💡 Suggestion:</strong> ${rem.improvement_suggestion}</div>` : ''}
            </div>
          `).join('') + '</div>';
      }
    }
  }

  // 5. Verified Academic Insights (Dashboard + Inside Study Planner)
  async function loadAiInsights() {
    const res = await API.get('/ai/insights');
    const insufficientBox = document.getElementById('aiInsufficientNotice');
    const resultsContainer = document.getElementById('aiResultsContainer');
    const dashboardAiCard = document.getElementById('dashboardAiCard');
    const dashboardAiSummary = document.getElementById('dashboardAiSummary');

    if (res.ok && res.insights) {
      const insights = res.insights;
      if (insights.status === 'insufficient_data') {
        insufficientBox.style.display = 'block';
        resultsContainer.style.display = 'none';
        dashboardAiCard.style.display = 'none';
        document.getElementById('aiInsufficientMessage').textContent = insights.message;
        return;
      }

      insufficientBox.style.display = 'none';
      resultsContainer.style.display = 'block';
      document.getElementById('aiSummaryText').textContent = insights.summary;

      dashboardAiCard.style.display = 'block';
      dashboardAiSummary.textContent = insights.summary;

      const weakDiv = document.getElementById('aiWeakSubjectsList');
      weakDiv.innerHTML = (!insights.weak_subjects || insights.weak_subjects.length === 0)
        ? '<div style="font-size:0.86rem; color:#10b981;">✓ No weak subjects detected.</div>'
        : insights.weak_subjects.map(w => `<div style="padding:6px 10px; background:#fef2f2; border:1px solid #fecaca; border-radius:6px; font-size:0.85rem; margin-bottom:6px;"><strong>${w.subject_name}</strong>: Avg ${w.average_marks}/${w.average_max || 40} (${w.average_percentage}%)</div>`).join('');

      const attAlertsDiv = document.getElementById('aiAttendanceAlertsList');
      if (attAlertsDiv) {
        const shortages = insights.attendance_analysis ? insights.attendance_analysis.shortage_alerts : [];
        attAlertsDiv.innerHTML = (!shortages || shortages.length === 0)
          ? '<div style="font-size:0.86rem; color:#10b981;">✓ All subjects meet 75% attendance.</div>'
          : shortages.map(s => `<div style="padding:6px 10px; background:#fffbeb; border:1px solid #fde68a; border-radius:6px; font-size:0.85rem; margin-bottom:6px;"><strong>${s.subject_name}</strong>: ${s.percentage}% (${s.present_classes}/${s.total_classes})</div>`).join('');
      }

      const trendsDiv = document.getElementById('aiTrendsContainer');
      const trends = insights.performance_trends || [];
      trendsDiv.innerHTML = trends.length === 0
        ? ''
        : `<div class="table-responsive"><table><thead><tr><th>Subject</th><th>MST-1</th><th>MST-2</th><th>Trend</th><th>Details</th></tr></thead><tbody>` +
          trends.map(t => `<tr><td><strong>${t.subject_name}</strong></td><td>${t.mst1_marks}</td><td>${t.mst2_marks}</td><td><span class="badge ${t.trend === 'Improving' ? 'badge-success' : (t.trend === 'Declining' ? 'badge-danger' : 'badge-info')}">${t.trend}</span></td><td>${t.description}</td></tr>`).join('') +
          '</tbody></table></div>';

      const sugDiv = document.getElementById('aiSuggestionsList');
      sugDiv.innerHTML = (insights.suggestions || []).map(s => `<div class="suggestion-box">${s}</div>`).join('');
    }
  }

  // =====================================================================
  // 6. MY STUDY PLANNER (AI Roadmaps, Mentor, Schedule, Syllabus, Timer)
  // =====================================================================
  document.getElementById('taskDate').valueAsDate = new Date();

  let pendingGeneratedRoadmap = null;
  let pendingGoalInput = null;
  let selectedRoadmapGoalId = null;

  function esc(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderAiSetupNotice(aiStatus) {
    const notice = document.getElementById('aiSetupNotice');
    if (!notice) return;
    if (aiStatus && !aiStatus.configured) {
      notice.style.display = 'block';
      notice.innerHTML = `
        <strong>AI Roadmap &amp; Mentor Configuration Notice:</strong> ${esc(aiStatus.message)}
        <div style="font-size:0.84rem; margin-top:4px;">
          To enable live AI generation, configure <code>GEMINI_API_KEY</code>, <code>OPENAI_API_KEY</code>, or <code>OLLAMA_BASE_URL</code> in the server <code>.env</code> file and restart the backend. You can still create custom goals, schedules, syllabus tasks, and use the study timer manually.
        </div>
      `;
    } else {
      notice.style.display = 'none';
    }
  }

  // Category custom input toggle in Create My Learning Goal
  const rmCategorySel = document.getElementById('rmGoalCategory');
  const rmCustomWrap = document.getElementById('rmCustomCategoryWrap');
  if (rmCategorySel && rmCustomWrap) {
    rmCategorySel.addEventListener('change', () => {
      rmCustomWrap.style.display = rmCategorySel.value === 'Other' ? 'block' : 'none';
    });
  }

  // Keep Duration (Days) & Target Completion Date synchronized cleanly
  const rmTargetDateEl = document.getElementById('rmTargetDate');
  const rmDurationDaysEl = document.getElementById('rmDurationDays');
  if (rmTargetDateEl && rmDurationDaysEl) {
    rmTargetDateEl.addEventListener('change', () => {
      if (!rmTargetDateEl.value) return;
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const target = new Date(`${rmTargetDateEl.value}T00:00:00`);
      const diffDays = Math.ceil((target - today) / (1000 * 60 * 60 * 24));
      if (diffDays >= 1) {
        rmDurationDaysEl.value = diffDays;
      }
    });
  }

  async function loadPlannerOverview() {
    const res = await API.get('/student/planner/overview');
    if (!res.ok || !res.data) return;

    plannerData = res.data;
    const { aiStatus, goals, tasks, syllabusTopics, subjects, sessions, progress } = res.data;

    renderAiSetupNotice(aiStatus);

    // Progress Stats
    document.getElementById('plTodayHours').textContent = `${progress.todayHours} hrs (${progress.todayMinutes}m)`;
    document.getElementById('plYesterdayHours').textContent = `Yesterday: ${progress.yesterdayHours} hrs`;
    document.getElementById('plWeeklyHours').textContent = `${progress.weeklyHours} hrs`;
    document.getElementById('plStreakDays').textContent = `${progress.streakDays} day(s)`;
    document.getElementById('plWeeklyPct').textContent = `${progress.weeklyCompletionPct}%`;
    document.getElementById('plWeeklyBar').style.width = `${progress.weeklyCompletionPct}%`;
    document.getElementById('plDailyCompletionBadge').textContent = `Today's Tasks: ${progress.dailyCompletionPct}%`;

    // Populate Subject Dropdowns in Planner
    ['goalSubjectSelect', 'taskSubjectSelect'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const currVal = el.value;
      el.innerHTML = '<option value="">-- Personal / General --</option>';
      (subjects || []).forEach(s => {
        el.innerHTML += `<option value="${s.id}">${esc(s.subject_code)} - ${esc(s.subject_name)}</option>`;
      });
      if (currVal) el.value = currVal;
    });

    // Populate Goal Dropdowns (Schedule Task linking, Syllabus Import, Saved Roadmap Viewer)
    const goalList = goals || [];
    ['taskGoalSelect', 'syllabusImportGoalSelect'].forEach((id, idx) => {
      const el = document.getElementById(id);
      if (!el) return;
      const currVal = el.value;
      el.innerHTML = idx === 0
        ? '<option value="">-- Standalone Task --</option>'
        : '<option value="">-- Add to Today\'s Daily Schedule --</option>';
      goalList.forEach(g => {
        el.innerHTML += `<option value="${g.id}">${esc(g.title)} (${esc(g.status)})</option>`;
      });
      if (currVal && goalList.some(g => String(g.id) === String(currVal))) {
        el.value = currVal;
      }
    });

    const activeSel = document.getElementById('activeRoadmapSelect');
    if (activeSel) {
      const roadmapGoals = goalList.filter(g => g.is_roadmap || (g.phases && g.phases.length > 0) || (g.tasks && g.tasks.length > 0));
      const allSelectable = roadmapGoals.length > 0 ? roadmapGoals : goalList;
      activeSel.innerHTML = '<option value="">-- Select a Learning Roadmap --</option>';
      allSelectable.forEach(g => {
        const pct = g.progress_pct !== undefined ? ` - ${g.progress_pct}%` : '';
        activeSel.innerHTML += `<option value="${g.id}">${esc(g.title)} (${esc(g.category)}${pct})</option>`;
      });

      if (selectedRoadmapGoalId && allSelectable.some(g => String(g.id) === String(selectedRoadmapGoalId))) {
        activeSel.value = String(selectedRoadmapGoalId);
      } else if (allSelectable.length > 0) {
        selectedRoadmapGoalId = allSelectable[0].id;
        activeSel.value = String(selectedRoadmapGoalId);
      } else {
        selectedRoadmapGoalId = null;
      }
    }

    // Populate Timer Task Select
    const timerSel = document.getElementById('timerTaskSelect');
    const prevTimerVal = timerSel.value;
    timerSel.innerHTML = '<option value="">-- Free Study / Custom Topic --</option>';
    (tasks || []).filter(t => t.status === 'pending').forEach(t => {
      timerSel.innerHTML += `<option value="${t.id}" data-title="${esc(t.title)}" data-duration="${t.planned_duration_minutes}" data-subject="${t.subject_id || ''}">
        ${esc(t.title)} (${t.planned_duration_minutes}m)
      </option>`;
    });
    if (prevTimerVal) timerSel.value = prevTimerVal;

    renderActiveRoadmap();
    renderGoals(goalList);
    renderTasks(tasks || []);
    renderSyllabusIntegration(syllabusTopics || []);
    renderProgressChartAndHistory(progress.weeklyChart, sessions);
  }

  // ---------------------------------------------------------------------
  // AI ROADMAP GENERATOR & PREVIEW WIZARD
  // ---------------------------------------------------------------------
  function collectGoalFormInput() {
    const categoryVal = document.getElementById('rmGoalCategory').value;
    return {
      title: document.getElementById('rmGoalTitle').value.trim(),
      description: document.getElementById('rmGoalDesc').value.trim(),
      category: categoryVal,
      custom_category: categoryVal === 'Other' ? document.getElementById('rmCustomCategory').value.trim() : '',
      knowledge_level: document.getElementById('rmLevel').value,
      duration_days: parseInt(document.getElementById('rmDurationDays').value || 14, 10),
      target_date: document.getElementById('rmTargetDate').value || null,
      daily_study_hours: parseFloat(document.getElementById('rmDailyHours').value || 2),
      specific_requirements: document.getElementById('rmSpecificReqs').value.trim(),
      include_academic_context: document.getElementById('rmIncludeAcademic').checked
    };
  }

  async function requestAiRoadmapGeneration(overrideInput = null) {
    const goalInput = overrideInput || collectGoalFormInput();
    if (!goalInput.title) {
      return API.showToast('Please enter a learning goal title.', true);
    }

    const previewCard = document.getElementById('roadmapPreviewCard');
    const btnGen = document.getElementById('btnGenerateRoadmap');
    btnGen.disabled = true;
    btnGen.textContent = 'Generating Personalized Roadmap...';
    previewCard.style.display = 'block';
    previewCard.innerHTML = '<p style="color:var(--text-muted); padding:10px 0;">Contacting AI Learning Mentor to design phases, milestones, daily tasks, and exercises...</p>';

    const res = await API.post('/student/planner/roadmap/generate', goalInput);
    btnGen.disabled = false;
    btnGen.textContent = '✨ Generate Personalized AI Roadmap';

    if (!res.ok || !res.success) {
      if (res.code === 'LLM_NOT_CONFIGURED') {
        renderAiSetupNotice({ configured: false, message: res.message });
      }
      previewCard.innerHTML = `<div class="alert alert-danger" style="display:block; margin-bottom:0;">${esc(res.message || 'Could not generate AI roadmap.')}</div>`;
      return;
    }

    pendingGoalInput = res.goalInput || goalInput;
    pendingGeneratedRoadmap = res.roadmap;
    renderRoadmapPreview(pendingGoalInput, pendingGeneratedRoadmap);
  }

  function renderRoadmapPreview(goalInput, roadmap) {
    const previewCard = document.getElementById('roadmapPreviewCard');
    if (!roadmap) {
      previewCard.style.display = 'none';
      return;
    }

    if (roadmap.needs_clarification && Array.isArray(roadmap.clarifying_questions) && roadmap.clarifying_questions.length > 0 && (!roadmap.phases || roadmap.phases.length === 0)) {
      previewCard.innerHTML = `
        <div class="card-header">
          <h2 class="card-title">💬 Quick Clarification Needed</h2>
          <button type="button" class="btn btn-secondary btn-sm" id="btnDiscardPreview">Dismiss</button>
        </div>
        <p style="font-size:0.9rem; margin-bottom:10px;">Your goal needs a little more detail so AI can build an accurate roadmap:</p>
        <ul style="margin:0 0 14px 20px; font-size:0.88rem; color:var(--text-primary);">
          ${roadmap.clarifying_questions.map(q => `<li style="margin-bottom:6px;">${esc(q)}</li>`).join('')}
        </ul>
        <div class="form-group">
          <label>Your Clarifications / Details</label>
          <textarea id="clarificationAnswerInput" class="form-control" placeholder="Add details answering the questions above..."></textarea>
        </div>
        <button type="button" class="btn btn-primary" id="btnRegenWithClarification">✨ Update &amp; Generate Roadmap</button>
      `;
      previewCard.querySelector('#btnDiscardPreview').addEventListener('click', () => {
        pendingGeneratedRoadmap = null;
        previewCard.style.display = 'none';
      });
      previewCard.querySelector('#btnRegenWithClarification').addEventListener('click', () => {
        const extra = previewCard.querySelector('#clarificationAnswerInput').value.trim();
        if (!extra) return API.showToast('Please provide a brief clarification first.', true);
        const existingReqs = document.getElementById('rmSpecificReqs').value.trim();
        document.getElementById('rmSpecificReqs').value = existingReqs ? `${existingReqs}; ${extra}` : extra;
        requestAiRoadmapGeneration();
      });
      return;
    }

    const phases = roadmap.phases || [];
    const deadlineWarningHtml = roadmap.deadline_realistic === false
      ? `<div class="alert alert-danger" style="display:block; background:#fffbeb; color:#92400e; border-color:#fde68a; margin-bottom:14px;">
          <strong>⏱️ Pace / Timeline Advisory:</strong> ${esc(roadmap.deadline_assessment || 'This deadline is tight for the requested scope.')}
          ${(roadmap.suggested_duration_days || roadmap.suggested_daily_hours) ? `
            <div style="margin-top:8px; display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
              <span>Suggested: <strong>${roadmap.suggested_duration_days || goalInput.duration_days} days</strong> at <strong>${roadmap.suggested_daily_hours || goalInput.daily_study_hours} hrs/day</strong></span>
              <button type="button" class="btn btn-secondary btn-sm" id="btnApplySuggestedPace">Apply Suggested Pace &amp; Regenerate</button>
            </div>` : ''}
        </div>`
      : (roadmap.deadline_assessment ? `<div style="padding:10px 12px; background:#f0fdf4; border:1px solid #bbf7d0; border-radius:8px; font-size:0.86rem; margin-bottom:12px;">✓ <strong>Timeline Assessment:</strong> ${esc(roadmap.deadline_assessment)}</div>` : '');

    const prereqs = Array.isArray(roadmap.prerequisites) && roadmap.prerequisites.length > 0
      ? `<div style="margin-bottom:12px; font-size:0.86rem;"><strong>Prerequisites:</strong> ${roadmap.prerequisites.map(p => `<span class="badge badge-info" style="margin-right:6px;">${esc(p)}</span>`).join('')}</div>`
      : '';

    const recs = Array.isArray(roadmap.recommendations) && roadmap.recommendations.length > 0
      ? `<div style="margin-bottom:14px; font-size:0.85rem; color:var(--text-secondary);"><strong>Mentor Recommendations:</strong><ul style="margin:4px 0 0 18px;">${roadmap.recommendations.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>`
      : '';

    let phasesHtml = '<div class="roadmap-timeline">';
    phases.forEach((p, pIdx) => {
      const pTasks = p.tasks || [];
      phasesHtml += `
        <div class="roadmap-phase-card">
          <div class="roadmap-phase-dot">${p.phase_number || (pIdx + 1)}</div>
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap; margin-bottom:6px;">
            <div>
              <h3 style="font-size:1rem; font-weight:700; color:var(--primary-navy);">Phase ${p.phase_number || (pIdx + 1)}: ${esc(p.title)}</h3>
              <p style="font-size:0.84rem; color:var(--text-secondary); margin-top:2px;">${esc(p.description || '')}</p>
            </div>
            <span class="badge badge-info">~${p.estimated_hours || 2} hrs</span>
          </div>
          ${p.milestone_summary ? `<div style="font-size:0.82rem; color:#1e3a8a; background:#eff6ff; padding:6px 10px; border-radius:6px; margin-bottom:10px;">🏁 <strong>Milestone Checkpoint:</strong> ${esc(p.milestone_summary)}</div>` : ''}
          <div>
            ${pTasks.map((t, tIdx) => `
              <div class="roadmap-task-item preview-task-row" data-p="${pIdx}" data-t="${tIdx}">
                <div style="flex:1; min-width:220px;">
                  <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-bottom:4px;">
                    <span class="badge badge-info">Day ${t.day_number || 1}</span>
                    <span class="badge badge-warning">${esc(t.task_type || 'Concept')}</span>
                    <span class="badge ${t.importance_level === 'Core' ? 'badge-danger' : 'badge-secondary'}">${esc(t.importance_level || 'Core')}</span>
                  </div>
                  <input type="text" class="form-control prev-task-title" value="${esc(t.title)}" style="font-weight:600; margin-bottom:4px;">
                  ${t.why_included ? `<div style="font-size:0.78rem; color:var(--text-muted);">Why: ${esc(t.why_included)}</div>` : ''}
                </div>
                <div style="display:flex; align-items:center; gap:6px;">
                  <input type="number" class="form-control prev-task-mins" value="${t.duration_minutes || 45}" min="10" max="360" style="width:78px;"> <span style="font-size:0.8rem;">min</span>
                  <button type="button" class="btn btn-secondary btn-sm btn-remove-prev-task" data-p="${pIdx}" data-t="${tIdx}">✕</button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    });
    phasesHtml += '</div>';

    previewCard.innerHTML = `
      <div class="card-header">
        <div>
          <h2 class="card-title">✨ Generated Roadmap Preview: ${esc(goalInput.title)}</h2>
          <div style="font-size:0.82rem; color:var(--text-muted); margin-top:2px;">
            Level: ${esc(goalInput.knowledge_level)} | Duration: ${goalInput.duration_days} days | Pace: ${goalInput.daily_study_hours} hrs/day
          </div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-success" id="btnAcceptRoadmap">✓ Accept Complete Roadmap</button>
          <button type="button" class="btn btn-primary btn-sm" id="btnRegenerateRoadmap">↻ Regenerate</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btnDiscardRoadmap">Discard</button>
        </div>
      </div>
      <p style="font-size:0.9rem; margin-bottom:12px;">${esc(roadmap.goal_summary || '')}</p>
      ${deadlineWarningHtml}
      ${prereqs}
      ${recs}
      ${phasesHtml}
    `;

    const applyPaceBtn = previewCard.querySelector('#btnApplySuggestedPace');
    if (applyPaceBtn) {
      applyPaceBtn.addEventListener('click', () => {
        if (roadmap.suggested_duration_days) document.getElementById('rmDurationDays').value = roadmap.suggested_duration_days;
        if (roadmap.suggested_daily_hours) document.getElementById('rmDailyHours').value = roadmap.suggested_daily_hours;
        requestAiRoadmapGeneration();
      });
    }

    previewCard.querySelectorAll('.btn-remove-prev-task').forEach(btn => {
      btn.addEventListener('click', () => {
        const pIdx = parseInt(btn.dataset.p, 10);
        const tIdx = parseInt(btn.dataset.t, 10);
        syncPreviewEditsToPending();
        if (pendingGeneratedRoadmap.phases[pIdx] && pendingGeneratedRoadmap.phases[pIdx].tasks) {
          pendingGeneratedRoadmap.phases[pIdx].tasks.splice(tIdx, 1);
          renderRoadmapPreview(pendingGoalInput, pendingGeneratedRoadmap);
        }
      });
    });

    previewCard.querySelector('#btnRegenerateRoadmap').addEventListener('click', () => {
      requestAiRoadmapGeneration();
    });

    previewCard.querySelector('#btnDiscardRoadmap').addEventListener('click', () => {
      pendingGeneratedRoadmap = null;
      pendingGoalInput = null;
      previewCard.style.display = 'none';
    });

    previewCard.querySelector('#btnAcceptRoadmap').addEventListener('click', async () => {
      syncPreviewEditsToPending();
      const acceptBtn = previewCard.querySelector('#btnAcceptRoadmap');
      acceptBtn.disabled = true;
      acceptBtn.textContent = 'Saving Roadmap...';

      const todayStr = new Date().toISOString().slice(0, 10);
      const saveRes = await API.post('/student/planner/roadmap/accept', {
        goalInput: pendingGoalInput,
        roadmap: pendingGeneratedRoadmap,
        start_date: todayStr
      });

      if (saveRes.ok && saveRes.success) {
        API.showToast('Complete learning roadmap saved to your planner!');
        selectedRoadmapGoalId = saveRes.goal_id;
        pendingGeneratedRoadmap = null;
        pendingGoalInput = null;
        previewCard.style.display = 'none';
        document.getElementById('formCreateRoadmapGoal').reset();
        document.getElementById('rmDurationDays').value = 14;
        document.getElementById('rmDailyHours').value = 2;
        if (rmCustomWrap) rmCustomWrap.style.display = 'none';
        loadPlannerOverview();
      } else {
        acceptBtn.disabled = false;
        acceptBtn.textContent = '✓ Accept Complete Roadmap';
        API.showToast(saveRes.message || 'Could not save roadmap', true);
      }
    });
  }

  function syncPreviewEditsToPending() {
    const previewCard = document.getElementById('roadmapPreviewCard');
    if (!previewCard || !pendingGeneratedRoadmap || !pendingGeneratedRoadmap.phases) return;
    previewCard.querySelectorAll('.preview-task-row').forEach(row => {
      const pIdx = parseInt(row.dataset.p, 10);
      const tIdx = parseInt(row.dataset.t, 10);
      const taskObj = pendingGeneratedRoadmap.phases[pIdx]?.tasks?.[tIdx];
      if (taskObj) {
        const titleInput = row.querySelector('.prev-task-title');
        const minsInput = row.querySelector('.prev-task-mins');
        if (titleInput && titleInput.value.trim()) taskObj.title = titleInput.value.trim();
        if (minsInput) taskObj.duration_minutes = Math.max(10, parseInt(minsInput.value || 45, 10));
      }
    });
  }

  document.getElementById('formCreateRoadmapGoal').addEventListener('submit', async (e) => {
    e.preventDefault();
    await requestAiRoadmapGeneration();
  });

  document.getElementById('btnSaveManualRoadmapGoal').addEventListener('click', async () => {
    const g = collectGoalFormInput();
    if (!g.title) return API.showToast('Please enter a learning goal title first.', true);
    const cat = (g.category === 'Other' && g.custom_category) ? g.custom_category : g.category;
    const res = await API.post('/student/planner/goals', {
      goal_type: 'roadmap',
      category: cat,
      title: g.title,
      description: g.description,
      knowledge_level: g.knowledge_level,
      duration_days: g.duration_days,
      daily_study_hours: g.daily_study_hours,
      specific_requirements: g.specific_requirements,
      target_date: g.target_date,
      is_roadmap: true,
      priority: 'High'
    });
    if (res.ok && res.success) {
      API.showToast('Custom learning goal created! You can now add phases/tasks or syllabus topics to it.');
      selectedRoadmapGoalId = res.goal_id;
      document.getElementById('formCreateRoadmapGoal').reset();
      document.getElementById('rmDurationDays').value = 14;
      document.getElementById('rmDailyHours').value = 2;
      if (rmCustomWrap) rmCustomWrap.style.display = 'none';
      loadPlannerOverview();
    } else {
      API.showToast(res.message || 'Could not create custom goal', true);
    }
  });

  // ---------------------------------------------------------------------
  // SAVED LEARNING ROADMAP VIEWER & IN-GOAL AI MENTOR
  // ---------------------------------------------------------------------
  document.getElementById('activeRoadmapSelect').addEventListener('change', (e) => {
    selectedRoadmapGoalId = e.target.value ? parseInt(e.target.value, 10) : null;
    renderActiveRoadmap();
  });

  async function renderActiveRoadmap() {
    const container = document.getElementById('activeRoadmapContainer');
    if (!container || !plannerData) return;

    const goals = plannerData.goals || [];
    const goal = goals.find(g => String(g.id) === String(selectedRoadmapGoalId));

    if (!goal) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">🗺️</div>
          <div class="empty-state-title">No Learning Roadmap Selected</div>
          <div class="empty-state-desc">Create a learning goal above to generate a structured visual roadmap with milestones, daily tasks, and your AI mentor.</div>
        </div>
      `;
      return;
    }

    const phases = goal.phases || [];
    const orphanTasks = (goal.tasks || []).filter(t => !t.phase_id);
    const totalTasks = goal.total_tasks || 0;
    const completedTasks = goal.completed_tasks || 0;
    const pct = goal.progress_pct || 0;
    const targetIso = goal.target_date ? new Date(goal.target_date).toISOString().slice(0, 10) : '';

    let timelineHtml = '';
    if (phases.length === 0 && orphanTasks.length === 0) {
      timelineHtml = `<div style="padding:16px; background:#f8fafc; border-radius:8px; border:1px solid var(--border-color); margin-bottom:16px; font-size:0.88rem; color:var(--text-muted);">
        No tasks or phases added to this goal yet. Add a task below or import from your Syllabus tab.
      </div>`;
    } else {
      timelineHtml = '<div class="roadmap-timeline">';
      phases.forEach(p => {
        const pTasks = p.tasks || [];
        const pPct = p.progress_pct || 0;
        const pDone = p.completed_count || 0;
        const pTotal = p.total_count || 0;
        timelineHtml += `
          <div class="roadmap-phase-card">
            <div class="roadmap-phase-dot">${p.phase_number}</div>
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap; margin-bottom:8px;">
              <div>
                <h3 style="font-size:1rem; font-weight:700; color:var(--primary-navy);">Phase ${p.phase_number}: ${esc(p.title)}</h3>
                ${p.description ? `<p style="font-size:0.84rem; color:var(--text-secondary); margin-top:2px;">${esc(p.description)}</p>` : ''}
              </div>
              <div style="text-align:right; min-width:130px;">
                <span class="badge ${pPct === 100 && pTotal > 0 ? 'badge-success' : 'badge-info'}">${pDone}/${pTotal} Tasks (${pPct}%)</span>
                <div class="progress-bar-bg" style="margin-top:6px;"><div class="progress-bar-fill" style="width:${pPct}%;"></div></div>
              </div>
            </div>
            ${p.milestone_summary ? `<div style="font-size:0.82rem; color:#1e3a8a; background:#eff6ff; padding:6px 10px; border-radius:6px; margin-bottom:10px;">🏁 <strong>Milestone:</strong> ${esc(p.milestone_summary)}</div>` : ''}
            <div>
              ${pTasks.map(t => renderRoadmapTaskRow(t)).join('')}
            </div>
          </div>
        `;
      });

      if (orphanTasks.length > 0) {
        timelineHtml += `
          <div class="roadmap-phase-card">
            <div class="roadmap-phase-dot">+</div>
            <h3 style="font-size:1rem; font-weight:700; color:var(--primary-navy); margin-bottom:8px;">Goal Study Tasks</h3>
            ${orphanTasks.map(t => renderRoadmapTaskRow(t)).join('')}
          </div>
        `;
      }
      timelineHtml += '</div>';
    }

    const phaseOptions = phases.map(p => `<option value="${p.id}">Phase ${p.phase_number}: ${esc(p.title)}</option>`).join('');

    container.innerHTML = `
      <div style="padding:16px; background:#f8fafc; border-radius:10px; border:1px solid var(--border-color); margin-bottom:18px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap;">
          <div style="flex:1; min-width:240px;">
            <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:6px;">
              <h3 style="font-size:1.15rem; font-weight:700; color:var(--primary-navy);">${esc(goal.title)}</h3>
              <span class="badge ${goal.status === 'completed' ? 'badge-success' : (goal.status === 'paused' ? 'badge-warning' : 'badge-info')}">${esc(goal.status)}</span>
              <span class="badge badge-info">${esc(goal.category)}</span>
              ${goal.knowledge_level ? `<span class="badge badge-secondary">${esc(goal.knowledge_level)}</span>` : ''}
            </div>
            ${goal.ai_summary || goal.description ? `<p style="font-size:0.88rem; color:var(--text-secondary); margin-bottom:8px;">${esc(goal.ai_summary || goal.description)}</p>` : ''}
            <div style="font-size:0.82rem; color:var(--text-muted);">
              ${goal.daily_study_hours ? `Daily Pace: <strong>${goal.daily_study_hours} hrs/day</strong>` : ''}
              ${goal.duration_days ? ` | Duration: <strong>${goal.duration_days} days</strong>` : ''}
              ${targetIso ? ` | Target Date: <strong>${targetIso}</strong>` : ''}
            </div>
          </div>
          <div style="min-width:190px; text-align:right;">
            <div style="font-size:1.25rem; font-weight:800; color:var(--primary-navy);">${pct}% Complete</div>
            <div style="font-size:0.8rem; color:var(--text-muted); margin-bottom:6px;">${completedTasks} of ${totalTasks} tasks completed</div>
            <div class="progress-bar-bg"><div class="progress-bar-fill" style="width:${pct}%;"></div></div>
          </div>
        </div>

        <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:14px; padding-top:12px; border-top:1px solid var(--border-color); align-items:center;">
          <button type="button" class="btn btn-secondary btn-sm" id="btnPauseResumeGoal">${goal.status === 'paused' ? '▶ Resume Goal' : '⏸ Pause Goal'}</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btnToggleRevisePanel">🔄 Revise My Roadmap</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btnReschedGoalMissed">📅 Reschedule Missed</button>
          <div style="display:flex; gap:4px; align-items:center; margin-left:auto;">
            <label style="font-size:0.78rem; color:var(--text-muted);">Deadline:</label>
            <input type="date" id="rmGoalEditDeadline" class="form-control" value="${targetIso}" style="width:145px; padding:4px 8px; font-size:0.82rem;">
            <button type="button" class="btn btn-primary btn-sm" id="btnUpdateGoalDeadline">Update</button>
          </div>
        </div>

        <div id="reviseRoadmapPanel" style="display:none; margin-top:14px; padding:12px; background:#fff; border:1px solid var(--border-color); border-radius:8px;">
          <h4 style="font-size:0.95rem; font-weight:700; margin-bottom:8px;">🔄 Revise Remaining Roadmap with AI</h4>
          <div class="form-grid">
            <div class="form-group">
              <label>New Daily Study Hours</label>
              <input type="number" id="reviseDailyHours" class="form-control" value="${goal.daily_study_hours || 2}" min="0.5" max="14" step="0.5">
            </div>
            <div class="form-group">
              <label>Remaining Days</label>
              <input type="number" id="reviseDurationDays" class="form-control" value="${goal.duration_days || 10}" min="1" max="180">
            </div>
            <div class="form-group">
              <label>Reason / Adjustment Request</label>
              <input type="text" id="reviseReason" class="form-control" placeholder="e.g. Missed 2 days, exams coming up, simplify advanced topics">
            </div>
          </div>
          <div style="display:flex; gap:8px; align-items:center;">
            <button type="button" class="btn btn-primary btn-sm" id="btnSubmitReviseRoadmap">✨ Revise Remaining Tasks</button>
            <span style="font-size:0.78rem; color:var(--text-muted);">Completed tasks are always preserved.</span>
          </div>
        </div>
      </div>

      ${timelineHtml}

      <div style="padding:14px; background:#f8fafc; border:1px solid var(--border-color); border-radius:8px; margin-bottom:20px;">
        <h4 style="font-size:0.92rem; font-weight:700; margin-bottom:10px;">➕ Add Custom Task to This Goal</h4>
        <div class="form-grid">
          <div class="form-group">
            <label>Task Title *</label>
            <input type="text" id="rmQuickTaskTitle" class="form-control" placeholder="e.g. Practice 5 LeetCode medium problems">
          </div>
          ${phases.length > 0 ? `<div class="form-group"><label>Phase</label><select id="rmQuickTaskPhase" class="form-control"><option value="">-- General Goal Task --</option>${phaseOptions}</select></div>` : ''}
          <div class="form-group">
            <label>Date</label>
            <input type="date" id="rmQuickTaskDate" class="form-control" value="${new Date().toISOString().slice(0, 10)}">
          </div>
          <div class="form-group">
            <label>Mins</label>
            <input type="number" id="rmQuickTaskMins" class="form-control" value="45" min="5" max="300">
          </div>
        </div>
        <button type="button" class="btn btn-success btn-sm" id="btnAddQuickRoadmapTask">+ Add Task to Roadmap</button>
      </div>

      <div class="card" style="margin-bottom:0; border:1px solid #bfdbfe; background:#f8fbff;">
        <div class="card-header" style="margin-bottom:10px;">
          <div>
            <span class="ai-badge" style="margin-bottom:4px; display:inline-block;">Contextual AI Mentor</span>
            <h3 class="card-title" style="font-size:1.05rem;">Ask Your AI Mentor About "${esc(goal.title)}"</h3>
          </div>
        </div>
        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:10px;">
          <label style="font-size:0.82rem; font-weight:600; color:var(--text-secondary);">Focus Task (Optional):</label>
          <select id="mentorTaskContextSelect" class="form-control" style="max-width:360px;">
            <option value="">-- Whole Goal Overview --</option>
            ${(goal.tasks || []).map(t => `<option value="${t.id}">Day ${t.day_number || '-'}: ${esc(t.title)} (${esc(t.status)})</option>`).join('')}
          </select>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px;">
          <button type="button" class="btn btn-secondary btn-sm btn-mentor-preset" data-type="explain_simple">Explain Simply</button>
          <button type="button" class="btn btn-secondary btn-sm btn-mentor-preset" data-type="give_examples">Give Examples</button>
          <button type="button" class="btn btn-secondary btn-sm btn-mentor-preset" data-type="prerequisites">What Prerequisites Needed?</button>
          <button type="button" class="btn btn-secondary btn-sm btn-mentor-preset" data-type="practice_questions">Practice Questions</button>
          <button type="button" class="btn btn-secondary btn-sm btn-mentor-preset" data-type="short_quiz">Short Quiz</button>
          <button type="button" class="btn btn-secondary btn-sm btn-mentor-preset" data-type="mini_project">Suggest Mini-Project</button>
          <button type="button" class="btn btn-secondary btn-sm btn-mentor-preset" data-type="reschedule_advice">How to Catch Up?</button>
          <button type="button" class="btn btn-secondary btn-sm btn-mentor-preset" data-type="explain_differently">Explain Differently</button>
        </div>
        <div id="mentorChatThread" class="mentor-chat-box">
          <div style="color:var(--text-muted); font-size:0.85rem;">Loading mentor conversation...</div>
        </div>
        <div style="display:flex; gap:8px; margin-top:10px;">
          <input type="text" id="mentorCustomInput" class="form-control" placeholder="Ask a doubt, request code walkthroughs, or ask how to approach this topic...">
          <button type="button" class="btn btn-primary" id="btnMentorSendCustom">Ask Mentor</button>
        </div>
      </div>
    `;

    bindActiveRoadmapEvents(container, goal);
    loadMentorChatHistory(goal.id);
  }

  function renderRoadmapTaskRow(t) {
    const isDone = t.status === 'completed';
    const schedStr = t.scheduled_date ? new Date(t.scheduled_date).toLocaleDateString() : '';
    const schedIso = t.scheduled_date ? new Date(t.scheduled_date).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
    return `
      <div class="roadmap-task-item" style="${isDone ? 'opacity:0.75; background:#f0fdf4;' : ''}">
        <div style="flex:1; min-width:220px;">
          <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-bottom:4px;">
            ${t.day_number ? `<span class="badge badge-info">Day ${t.day_number}</span>` : ''}
            ${t.task_type ? `<span class="badge badge-warning">${esc(t.task_type)}</span>` : ''}
            ${t.importance_level ? `<span class="badge ${t.importance_level === 'Core' ? 'badge-danger' : 'badge-secondary'}">${esc(t.importance_level)}</span>` : ''}
            <span class="badge ${isDone ? 'badge-success' : 'badge-warning'}">${esc(t.status)}</span>
          </div>
          <div style="font-weight:600; ${isDone ? 'text-decoration:line-through;' : ''}">${esc(t.title)}</div>
          <div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">
            Scheduled: ${schedStr} | ${t.actual_duration_minutes || 0}m / ${t.planned_duration_minutes || 45}m
            ${t.why_included ? ` — <em>${esc(t.why_included)}</em>` : ''}
          </div>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
          <button type="button" class="btn btn-success btn-sm btn-rm-toggle" data-id="${t.id}" data-next="${isDone ? 'pending' : 'completed'}">${isDone ? 'Undo' : '✓ Done'}</button>
          ${!isDone ? `<button type="button" class="btn btn-primary btn-sm btn-rm-timer" data-id="${t.id}" data-title="${esc(t.title)}" data-dur="${t.planned_duration_minutes || 45}">⏱️ Study</button>` : ''}
          <button type="button" class="btn btn-secondary btn-sm btn-rm-edit" data-id="${t.id}" data-title="${esc(t.title)}" data-date="${schedIso}" data-dur="${t.planned_duration_minutes || 45}">Edit</button>
          <button type="button" class="btn btn-secondary btn-sm btn-rm-del" data-id="${t.id}">✕</button>
        </div>
      </div>
    `;
  }

  function bindActiveRoadmapEvents(container, goal) {
    container.querySelector('#btnPauseResumeGoal')?.addEventListener('click', async () => {
      const nextStatus = goal.status === 'paused' ? 'active' : 'paused';
      const res = await API.put(`/student/planner/goals/${goal.id}`, { status: nextStatus });
      if (res.ok) { API.showToast(`Goal ${nextStatus}`); loadPlannerOverview(); }
    });

    container.querySelector('#btnUpdateGoalDeadline')?.addEventListener('click', async () => {
      const newDate = container.querySelector('#rmGoalEditDeadline').value;
      if (!newDate) return API.showToast('Select a valid deadline date', true);
      const res = await API.put(`/student/planner/goals/${goal.id}`, { target_date: newDate });
      if (res.ok) { API.showToast(`Target deadline updated to ${newDate}`); loadPlannerOverview(); }
    });

    container.querySelector('#btnReschedGoalMissed')?.addEventListener('click', async () => {
      const res = await API.post('/student/planner/tasks/reschedule-missed', {
        goal_id: goal.id,
        daily_hours: goal.daily_study_hours || 2
      });
      if (res.ok) {
        API.showToast(res.message || 'Rescheduled missed tasks');
        loadPlannerOverview();
      } else API.showToast(res.message || 'Could not reschedule tasks', true);
    });

    const revisePanel = container.querySelector('#reviseRoadmapPanel');
    container.querySelector('#btnToggleRevisePanel')?.addEventListener('click', () => {
      revisePanel.style.display = revisePanel.style.display === 'none' ? 'block' : 'none';
    });

    container.querySelector('#btnSubmitReviseRoadmap')?.addEventListener('click', async () => {
      const btn = container.querySelector('#btnSubmitReviseRoadmap');
      btn.disabled = true;
      btn.textContent = 'Revising Roadmap...';
      const res = await API.post(`/student/planner/roadmap/${goal.id}/revise`, {
        daily_study_hours: container.querySelector('#reviseDailyHours').value,
        duration_days: container.querySelector('#reviseDurationDays').value,
        revision_reason: container.querySelector('#reviseReason').value.trim(),
        apply_immediately: true
      });
      btn.disabled = false;
      btn.textContent = '✨ Revise Remaining Tasks';
      if (res.ok && res.success) {
        API.showToast('Roadmap revised based on your updated schedule!');
        loadPlannerOverview();
      } else {
        if (res.code === 'LLM_NOT_CONFIGURED') renderAiSetupNotice({ configured: false, message: res.message });
        API.showToast(res.message || 'Could not revise roadmap', true);
      }
    });

    container.querySelector('#btnAddQuickRoadmapTask')?.addEventListener('click', async () => {
      const title = container.querySelector('#rmQuickTaskTitle').value.trim();
      if (!title) return API.showToast('Enter a task title', true);
      const phaseEl = container.querySelector('#rmQuickTaskPhase');
      const res = await API.post('/student/planner/tasks', {
        goal_id: goal.id,
        phase_id: phaseEl ? (phaseEl.value || null) : null,
        category: goal.category || 'Personal Skill',
        title,
        scheduled_date: container.querySelector('#rmQuickTaskDate').value || new Date().toISOString().slice(0, 10),
        planned_duration_minutes: container.querySelector('#rmQuickTaskMins').value || 45,
        task_type: 'Study'
      });
      if (res.ok && res.success) {
        API.showToast('Task added to roadmap!');
        loadPlannerOverview();
      } else API.showToast(res.message || 'Failed to add task', true);
    });

    container.querySelectorAll('.btn-rm-toggle').forEach(btn => {
      btn.addEventListener('click', async () => {
        const res = await API.put(`/student/planner/tasks/${btn.dataset.id}`, { status: btn.dataset.next });
        if (res.ok) { API.showToast('Task progress updated!'); loadPlannerOverview(); }
      });
    });

    container.querySelectorAll('.btn-rm-timer').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelector('.sub-tab-btn[data-subpanel="pl-timer"]').click();
        document.getElementById('timerTaskSelect').value = btn.dataset.id;
        document.getElementById('timerTopicInput').value = btn.dataset.title;
        document.getElementById('timerDurationInput').value = btn.dataset.dur;
        resetTimerTo(parseInt(btn.dataset.dur, 10));
      });
    });

    container.querySelectorAll('.btn-rm-edit').forEach(btn => {
      btn.addEventListener('click', async () => {
        const newTitle = prompt('Edit task title:', btn.dataset.title);
        if (newTitle === null) return;
        const newMins = prompt('Edit planned duration (minutes):', btn.dataset.dur);
        if (newMins === null) return;
        const newDate = prompt('Edit scheduled date (YYYY-MM-DD):', btn.dataset.date);
        if (newDate === null) return;
        const res = await API.put(`/student/planner/tasks/${btn.dataset.id}`, {
          title: newTitle.trim() || btn.dataset.title,
          planned_duration_minutes: parseInt(newMins, 10) || parseInt(btn.dataset.dur, 10),
          scheduled_date: newDate.trim() || btn.dataset.date
        });
        if (res.ok) { API.showToast('Task updated'); loadPlannerOverview(); }
      });
    });

    container.querySelectorAll('.btn-rm-del').forEach(btn => {
      btn.addEventListener('click', async () => {
        const res = await API.delete(`/student/planner/tasks/${btn.dataset.id}`);
        if (res.ok) { API.showToast('Task deleted'); loadPlannerOverview(); }
      });
    });

    container.querySelectorAll('.btn-mentor-preset').forEach(btn => {
      btn.addEventListener('click', () => {
        askInGoalMentor(goal.id, btn.dataset.type, '');
      });
    });

    container.querySelector('#btnMentorSendCustom')?.addEventListener('click', () => {
      const inp = container.querySelector('#mentorCustomInput');
      const msg = inp.value.trim();
      if (!msg) return API.showToast('Enter a question for your AI Mentor.', true);
      inp.value = '';
      askInGoalMentor(goal.id, 'custom', msg);
    });
  }

  async function loadMentorChatHistory(goalId) {
    const thread = document.getElementById('mentorChatThread');
    if (!thread) return;
    const res = await API.get(`/student/planner/roadmap/${goalId}/mentor`);
    if (!res.ok) {
      thread.innerHTML = '<div style="color:var(--text-muted); font-size:0.85rem;">Unable to load mentor history.</div>';
      return;
    }
    const chats = res.chats || [];
    if (chats.length === 0) {
      thread.innerHTML = '<div style="color:var(--text-muted); font-size:0.85rem;">No mentor messages yet. Click any quick prompt above or type your own question below.</div>';
      return;
    }
    thread.innerHTML = chats.map(c => `
      <div class="mentor-msg-user"><strong>You:</strong> ${esc(c.user_message)}</div>
      <div class="mentor-msg-ai"><strong>AI Mentor:</strong><br>${esc(c.assistant_reply).replace(/\n/g, '<br>')}</div>
    `).join('');
    thread.scrollTop = thread.scrollHeight;
  }

  async function askInGoalMentor(goalId, promptType, customMsg) {
    const thread = document.getElementById('mentorChatThread');
    const taskSel = document.getElementById('mentorTaskContextSelect');
    const taskId = taskSel ? (taskSel.value || null) : null;

    if (thread) {
      thread.innerHTML += `<div style="font-size:0.82rem; color:var(--text-muted); margin-top:8px;">AI Mentor is thinking...</div>`;
      thread.scrollTop = thread.scrollHeight;
    }

    const res = await API.post(`/student/planner/roadmap/${goalId}/mentor`, {
      task_id: taskId,
      prompt_type: promptType,
      message: customMsg
    });

    if (!res.ok || !res.success) {
      if (res.code === 'LLM_NOT_CONFIGURED') renderAiSetupNotice({ configured: false, message: res.message });
      API.showToast(res.message || 'AI Mentor request failed', true);
      loadMentorChatHistory(goalId);
      return;
    }

    loadMentorChatHistory(goalId);
  }

  function renderGoals(goals) {
    const div = document.getElementById('plannerGoalsList');
    if (!goals || goals.length === 0) {
      div.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🎯</div><div class="empty-state-title">No Personal Study Goals Yet</div><div class="empty-state-desc">Create a learning roadmap or quick daily/weekly goal for subjects, exams, or personal skills.</div></div>`;
      return;
    }
    div.innerHTML = `<div class="table-responsive"><table><thead><tr><th>Goal</th><th>Scope &amp; Category</th><th>Subject / Level</th><th>Progress</th><th>Status</th><th>Actions</th></tr></thead><tbody>` +
      goals.map(g => {
        const pct = g.total_tasks > 0 ? `${g.completed_tasks}/${g.total_tasks} (${g.progress_pct}%)` : `${g.target_hours || 0} hrs`;
        return `<tr>
          <td><strong>${esc(g.title)}</strong>${g.is_roadmap ? ' <span class="badge badge-info">Roadmap</span>' : ''}</td>
          <td><span class="badge badge-info">${esc(g.goal_type)}</span> ${esc(g.category)}</td>
          <td>${esc(g.subject_code || g.knowledge_level || 'Personal')}</td>
          <td>${pct}</td>
          <td><span class="badge ${g.status === 'completed' ? 'badge-success' : (g.status === 'paused' ? 'badge-warning' : 'badge-info')}">${esc(g.status)}</span></td>
          <td style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-primary btn-sm btn-open-roadmap" data-id="${g.id}">Open</button>
            <button class="btn btn-secondary btn-sm btn-toggle-goal" data-id="${g.id}" data-status="${g.status === 'completed' ? 'active' : 'completed'}">${g.status === 'completed' ? 'Reopen' : 'Complete'}</button>
            <button class="btn btn-secondary btn-sm btn-del-goal" data-id="${g.id}">Delete</button>
          </td>
        </tr>`;
      }).join('') + '</tbody></table></div>';

    div.querySelectorAll('.btn-open-roadmap').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedRoadmapGoalId = parseInt(btn.dataset.id, 10);
        const sel = document.getElementById('activeRoadmapSelect');
        if (sel) sel.value = String(selectedRoadmapGoalId);
        renderActiveRoadmap();
        document.querySelector('.sub-tab-btn[data-subpanel="pl-ai"]').click();
      });
    });

    div.querySelectorAll('.btn-toggle-goal').forEach(btn => {
      btn.addEventListener('click', async () => {
        const res = await API.put(`/student/planner/goals/${btn.dataset.id}`, { status: btn.dataset.status });
        if (res.ok) { API.showToast('Goal updated'); loadPlannerOverview(); }
      });
    });

    div.querySelectorAll('.btn-del-goal').forEach(btn => {
      btn.addEventListener('click', async () => {
        const res = await API.delete(`/student/planner/goals/${btn.dataset.id}`);
        if (res.ok) { API.showToast('Goal deleted'); loadPlannerOverview(); }
      });
    });
  }

  function renderTasks(tasks) {
    const div = document.getElementById('plannerTasksList');
    const filter = document.getElementById('taskStatusFilter').value;
    const filtered = (tasks || []).filter(t => filter === 'all' || t.status === filter);

    if (filtered.length === 0) {
      div.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📅</div><div class="empty-state-title">No Study Tasks Scheduled</div><div class="empty-state-desc">Schedule a study task above, import syllabus topics, or generate a learning roadmap.</div></div>`;
      return;
    }

    div.innerHTML = `<div class="table-responsive"><table><thead><tr><th>Task / Topic</th><th>Goal / Category</th><th>Scheduled</th><th>Duration (Actual / Plan)</th><th>Status</th><th>Actions</th></tr></thead><tbody>` +
      filtered.map(t => {
        const dateStr = new Date(t.scheduled_date).toLocaleDateString();
        const isoDate = new Date(t.scheduled_date).toISOString().slice(0, 10);
        return `<tr>
          <td>
            <strong>${esc(t.title)}</strong>
            ${t.is_ai_suggested ? '<span class="badge badge-info" style="margin-left:4px;">AI Plan</span>' : ''}
            ${t.subject_code ? `<div style="font-size:0.78rem; color:var(--text-muted);">${esc(t.subject_code)} - ${esc(t.subject_name)}</div>` : ''}
          </td>
          <td>${t.goal_title ? `<div style="font-size:0.8rem; font-weight:600; color:#1e3a8a;">${esc(t.goal_title)}</div>` : ''}${esc(t.category)}</td>
          <td>
            ${dateStr} ${t.scheduled_time ? t.scheduled_time.slice(0, 5) : ''}
            ${t.status === 'pending' ? `<div style="margin-top:4px;"><input type="date" class="form-control resched-date" value="${isoDate}" style="padding:2px 6px; font-size:0.78rem; width:130px; display:inline-block;"> <button class="btn btn-secondary btn-sm btn-resched-task" data-id="${t.id}">Move</button></div>` : ''}
          </td>
          <td><strong>${t.actual_duration_minutes}m</strong> / ${t.planned_duration_minutes}m</td>
          <td><span class="badge ${t.status === 'completed' ? 'badge-success' : 'badge-warning'}">${esc(t.status)}</span></td>
          <td style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-success btn-sm btn-toggle-task" data-id="${t.id}" data-next="${t.status === 'completed' ? 'pending' : 'completed'}">${t.status === 'completed' ? 'Undo' : '✓ Done'}</button>
            ${t.status === 'pending' ? `<button class="btn btn-primary btn-sm btn-start-task-timer" data-id="${t.id}" data-title="${esc(t.title)}" data-dur="${t.planned_duration_minutes}">⏱️ Study</button>` : ''}
            <button class="btn btn-secondary btn-sm btn-del-task" data-id="${t.id}">Delete</button>
          </td>
        </tr>`;
      }).join('') + '</tbody></table></div>';

    div.querySelectorAll('.btn-toggle-task').forEach(btn => {
      btn.addEventListener('click', async () => {
        const res = await API.put(`/student/planner/tasks/${btn.dataset.id}`, { status: btn.dataset.next });
        if (res.ok) { API.showToast('Task status updated'); loadPlannerOverview(); }
      });
    });

    div.querySelectorAll('.btn-resched-task').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const newDate = e.target.closest('td').querySelector('.resched-date').value;
        if (!newDate) return;
        const res = await API.put(`/student/planner/tasks/${btn.dataset.id}`, { scheduled_date: newDate });
        if (res.ok) { API.showToast(`Task moved to ${newDate}`); loadPlannerOverview(); }
      });
    });

    div.querySelectorAll('.btn-start-task-timer').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelector('.sub-tab-btn[data-subpanel="pl-timer"]').click();
        document.getElementById('timerTaskSelect').value = btn.dataset.id;
        document.getElementById('timerTopicInput').value = btn.dataset.title;
        document.getElementById('timerDurationInput').value = btn.dataset.dur;
        resetTimerTo(parseInt(btn.dataset.dur, 10));
      });
    });

    div.querySelectorAll('.btn-del-task').forEach(btn => {
      btn.addEventListener('click', async () => {
        const res = await API.delete(`/student/planner/tasks/${btn.dataset.id}`);
        if (res.ok) { API.showToast('Task removed'); loadPlannerOverview(); }
      });
    });
  }

  document.getElementById('taskStatusFilter').addEventListener('change', () => {
    if (plannerData) renderTasks(plannerData.tasks);
  });

  document.getElementById('btnRescheduleAllMissed')?.addEventListener('click', async () => {
    const res = await API.post('/student/planner/tasks/reschedule-missed', { daily_hours: 2 });
    if (res.ok && res.success) {
      API.showToast(res.message || 'Rescheduled missed tasks!');
      loadPlannerOverview();
    } else API.showToast(res.message || 'Could not reschedule missed tasks', true);
  });

  function renderSyllabusIntegration(topics) {
    const div = document.getElementById('plannerSyllabusIntegration');
    if (!topics || topics.length === 0) {
      div.innerHTML = '<p style="color:var(--text-muted); font-size:0.86rem;">No structured syllabus topics uploaded by your teachers yet. Once teachers add unit topics under MST/Final Syllabus, you can import them here with one click.</p>';
      return;
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    div.innerHTML = `<div class="table-responsive"><table><thead><tr><th>Subject</th><th>Exam</th><th>Unit &amp; Topic</th><th>Status</th><th>Action</th></tr></thead><tbody>` +
      topics.map(tp => `<tr>
        <td><strong>${esc(tp.subject_code)}</strong></td>
        <td><span class="badge badge-info">${esc(tp.exam_type)}</span></td>
        <td><strong>${esc(tp.unit_name)}:</strong> ${esc(tp.topic_title)}</td>
        <td>${tp.is_topic_completed ? '<span class="badge badge-success">Completed</span>' : (tp.is_in_planner ? '<span class="badge badge-warning">In Planner</span>' : '<span class="badge badge-danger">Pending</span>')}</td>
        <td>
          <button class="btn btn-primary btn-sm btn-import-topic"
                  data-topic-id="${tp.id}"
                  data-subject-id="${tp.subject_id}"
                  data-exam="${esc(tp.exam_type)}"
                  data-title="${esc(tp.subject_code)}: ${esc(tp.topic_title)} (${esc(tp.unit_name)})">
            + Add to Plan
          </button>
        </td>
      </tr>`).join('') + '</tbody></table></div>';

    div.querySelectorAll('.btn-import-topic').forEach(btn => {
      btn.addEventListener('click', async () => {
        const cat = String(btn.dataset.exam).toUpperCase().includes('FINAL') ? 'Final Exam Preparation' : 'MST Preparation';
        const targetGoalId = document.getElementById('syllabusImportGoalSelect')?.value || null;
        const res = await API.post('/student/planner/tasks', {
          goal_id: targetGoalId,
          subject_id: btn.dataset.subjectId,
          syllabus_topic_id: btn.dataset.topicId,
          category: cat,
          title: btn.dataset.title,
          scheduled_date: todayStr,
          planned_duration_minutes: 45
        });
        if (res.ok && res.success) {
          API.showToast('Syllabus topic added to your study schedule!');
          loadPlannerOverview();
        }
      });
    });
  }

  document.getElementById('formAddGoal').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await API.post('/student/planner/goals', {
      goal_type: document.getElementById('goalType').value,
      category: document.getElementById('goalCategory').value,
      subject_id: document.getElementById('goalSubjectSelect').value || null,
      target_hours: document.getElementById('goalTargetHours').value,
      title: document.getElementById('goalTitle').value,
      priority: document.getElementById('goalPriority').value
    });
    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('formAddGoal').reset();
      loadPlannerOverview();
    } else API.showToast(res.message || 'Failed to add goal', true);
  });

  document.getElementById('formAddTask').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await API.post('/student/planner/tasks', {
      goal_id: document.getElementById('taskGoalSelect')?.value || null,
      category: document.getElementById('taskCategory').value,
      subject_id: document.getElementById('taskSubjectSelect').value || null,
      title: document.getElementById('taskTitle').value,
      scheduled_date: document.getElementById('taskDate').value,
      scheduled_time: document.getElementById('taskTime').value || null,
      planned_duration_minutes: document.getElementById('taskDuration').value
    });
    if (res.ok && res.success) {
      API.showToast(res.message);
      document.getElementById('taskTitle').value = '';
      loadPlannerOverview();
    } else API.showToast(res.message || 'Failed to schedule task', true);
  });

  // =====================================================================
  // STUDY TIMER (Start, Pause, Resume, Reset, Custom Duration, Alarm, DB Log)
  // =====================================================================
  let timerInterval = null;
  let timerPlannedSeconds = 45 * 60;
  let timerRemainingSeconds = 45 * 60;
  let timerElapsedSeconds = 0;
  let timerRunning = false;

  const timerDisplay = document.getElementById('timerDisplay');
  const timerStateBadge = document.getElementById('timerStateBadge');
  const btnStart = document.getElementById('btnTimerStart');
  const btnPause = document.getElementById('btnTimerPause');
  const btnResume = document.getElementById('btnTimerResume');

  function formatTimer(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function playCompletionAlarm() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [523.25, 659.25, 783.99].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.15, ctx.currentTime + i * 0.25);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.25 + 0.4);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.25);
        osc.stop(ctx.currentTime + i * 0.25 + 0.45);
      });
    } catch {}
  }

  function resetTimerTo(mins) {
    clearInterval(timerInterval);
    timerRunning = false;
    const validMins = Math.max(1, parseInt(mins || 45, 10));
    timerPlannedSeconds = validMins * 60;
    timerRemainingSeconds = timerPlannedSeconds;
    timerElapsedSeconds = 0;
    timerDisplay.textContent = formatTimer(timerRemainingSeconds);
    timerStateBadge.textContent = 'Ready';
    timerStateBadge.className = 'badge badge-info';
    btnStart.disabled = false;
    btnPause.disabled = true;
    btnResume.disabled = true;
  }

  document.getElementById('timerTaskSelect').addEventListener('change', (e) => {
    const opt = e.target.selectedOptions[0];
    if (opt && opt.value) {
      document.getElementById('timerTopicInput').value = opt.dataset.title || '';
      const dur = parseInt(opt.dataset.duration || 45, 10);
      document.getElementById('timerDurationInput').value = dur;
      resetTimerTo(dur);
    }
  });

  document.getElementById('timerDurationInput').addEventListener('change', (e) => {
    if (!timerRunning) resetTimerTo(e.target.value);
  });

  function startTimerTick() {
    clearInterval(timerInterval);
    timerRunning = true;
    timerStateBadge.textContent = 'Studying...';
    timerStateBadge.className = 'badge badge-success';
    btnStart.disabled = true;
    btnPause.disabled = false;
    btnResume.disabled = true;

    timerInterval = setInterval(async () => {
      if (timerRemainingSeconds > 0) {
        timerRemainingSeconds--;
        timerElapsedSeconds++;
        timerDisplay.textContent = formatTimer(timerRemainingSeconds);
      } else {
        clearInterval(timerInterval);
        timerRunning = false;
        timerStateBadge.textContent = 'Completed!';
        timerStateBadge.className = 'badge badge-success';
        btnStart.disabled = false;
        btnPause.disabled = true;
        btnResume.disabled = true;
        playCompletionAlarm();
        API.showToast('Study timer completed! Recording your study session...');
        await saveTimerSessionToDB(true);
      }
    }, 1000);
  }

  btnStart.addEventListener('click', () => {
    if (timerElapsedSeconds === 0) {
      resetTimerTo(document.getElementById('timerDurationInput').value);
    }
    startTimerTick();
  });

  btnPause.addEventListener('click', () => {
    clearInterval(timerInterval);
    timerRunning = false;
    timerStateBadge.textContent = 'Paused';
    timerStateBadge.className = 'badge badge-warning';
    btnPause.disabled = true;
    btnResume.disabled = false;
  });

  btnResume.addEventListener('click', () => {
    startTimerTick();
  });

  document.getElementById('btnTimerReset').addEventListener('click', () => {
    resetTimerTo(document.getElementById('timerDurationInput').value);
  });

  async function saveTimerSessionToDB(markCompleted = false) {
    const taskSel = document.getElementById('timerTaskSelect');
    const taskId = taskSel.value || null;
    const subjectId = taskId ? (taskSel.selectedOptions[0].dataset.subject || null) : null;
    const topicTitle = document.getElementById('timerTopicInput').value || 'Focused Study Session';
    const plannedMins = parseInt(document.getElementById('timerDurationInput').value || 45, 10);
    const actualMins = Math.max(1, Math.round(timerElapsedSeconds / 60));

    if (timerElapsedSeconds < 10 && !markCompleted) {
      return API.showToast('Study for at least a short duration before saving, or use timer completion.', true);
    }

    const res = await API.post('/student/planner/sessions', {
      task_id: taskId,
      subject_id: subjectId,
      topic_title: topicTitle,
      planned_minutes: plannedMins,
      actual_minutes: actualMins,
      mark_completed: markCompleted
    });

    if (res.ok && res.success) {
      API.showToast(res.message);
      resetTimerTo(plannedMins);
      loadPlannerOverview();
    } else {
      API.showToast(res.message || 'Could not record study session', true);
    }
  }

  document.getElementById('btnTimerSaveSession').addEventListener('click', () => saveTimerSessionToDB(false));

  // (Legacy static AI assistant replaced by AI Personalized Learning Roadmap & Mentor above)

  // =====================================================================
  // PROGRESS TRACKING CHART & SESSION HISTORY
  // =====================================================================
  function renderProgressChartAndHistory(weeklyChart, sessions) {
    const canvas = document.getElementById('studyProgressChart');
    if (weeklyChart && weeklyChart.length > 0) {
      if (studyProgressChartInstance) studyProgressChartInstance.destroy();
      studyProgressChartInstance = new Chart(canvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels: weeklyChart.map(d => d.label),
          datasets: [{
            label: 'Study Hours',
            data: weeklyChart.map(d => d.hours),
            backgroundColor: '#2563eb',
            borderRadius: 6
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: { y: { beginAtZero: true, title: { display: true, text: 'Hours' } } }
        }
      });
    }

    const histDiv = document.getElementById('studySessionsHistory');
    if (!sessions || sessions.length === 0) {
      histDiv.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⏱️</div><div class="empty-state-title">No Study Sessions Logged Yet</div><div class="empty-state-desc">Use the Study Timer to record actual study duration and build your consistency streak.</div></div>`;
    } else {
      histDiv.innerHTML = `<div class="table-responsive"><table><thead><tr><th>Date</th><th>Topic</th><th>Subject</th><th>Planned</th><th>Actual Studied</th></tr></thead><tbody>` +
        sessions.map(s => `<tr>
          <td>${new Date(s.session_date).toLocaleDateString()}</td>
          <td><strong>${s.topic_title}</strong></td>
          <td>${s.subject_code || 'Personal'}</td>
          <td>${s.planned_minutes} min</td>
          <td><span class="badge badge-success">${s.actual_minutes} min</span></td>
        </tr>`).join('') + '</tbody></table></div>';
    }
  }

  // Notifications Modal
  async function loadNotifications() {
    const res = await API.get('/student/notifications');
    const badge = document.getElementById('notifBadge');
    const modalList = document.getElementById('notifModalList');

    if (res.ok && res.notifications) {
      const unread = res.notifications.filter(n => !n.is_read);
      if (unread.length > 0) {
        badge.style.display = 'inline-block';
        badge.textContent = unread.length;
      } else {
        badge.style.display = 'none';
      }

      modalList.innerHTML = res.notifications.length === 0
        ? '<p style="text-align: center; color: var(--text-muted); padding: 24px;">No notifications yet.</p>'
        : res.notifications.map(n => `
          <div style="padding: 12px; border-bottom: 1px solid var(--border-color); ${n.is_read ? 'opacity: 0.7;' : 'font-weight: 600;'}">
            <div style="font-size: 0.92rem;">${n.title}</div>
            <div style="font-size: 0.85rem; color: var(--text-secondary); margin-top: 2px;">${n.message}</div>
            <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 4px;">${new Date(n.created_at).toLocaleString()}</div>
          </div>
        `).join('');
    }
  }

  document.getElementById('btnNotifications').addEventListener('click', () => {
    document.getElementById('notifModal').style.display = 'flex';
  });
  document.getElementById('btnCloseNotifModal').addEventListener('click', () => {
    document.getElementById('notifModal').style.display = 'none';
  });

  // Initial Data Load
  loadAllStudentData();
});
