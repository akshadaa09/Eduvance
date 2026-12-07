/**
 * Eduvance SPMS - Parent Portal JavaScript Controller (Strictly READ-ONLY)
 */

document.addEventListener('DOMContentLoaded', async () => {
  const currentUser = API.requireAuth('parent');
  if (!currentUser) return;

  // Chart instances
  let attChartInstance = null;
  let marksChartInstance = null;

  // User Profile
  document.getElementById('userName').textContent = currentUser.full_name;
  document.getElementById('userAvatar').textContent = currentUser.full_name.charAt(0).toUpperCase();

  // Navigation
  const tabTitle = document.getElementById('tabTitle');
  const tabSubtitle = document.getElementById('tabSubtitle');

  const tabMeta = {
    'tab-overview': { title: 'Child Academic Overview', subtitle: 'Read-only view of your child\'s attendance, subjects, test scores, and feedback' },
    'tab-attendance': { title: 'Class Attendance', subtitle: 'Subject-wise class attendance and overall eligibility status' },
    'tab-records': { title: 'Academic Records', subtitle: 'Subject-wise performance, MST marks, syllabus, and assignments status' },
    'tab-remarks': { title: 'Teacher Remarks', subtitle: 'Academic, discipline, and participation feedback from instructors' }
  };

  API.initSidebarNavigation((targetTab) => {
    if (tabMeta[targetTab]) {
      tabTitle.textContent = tabMeta[targetTab].title;
      tabSubtitle.textContent = tabMeta[targetTab].subtitle;
    }
    if (targetTab === 'tab-attendance' && attChartInstance) attChartInstance.resize();
    if (targetTab === 'tab-records' && marksChartInstance) marksChartInstance.resize();
  });

  // Sub-tabs switching inside Academic Records
  document.querySelectorAll('.sub-tabs').forEach(group => {
    const buttons = group.querySelectorAll('.sub-tab-btn');
    const parentSection = group.closest('.tab-section');
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        buttons.forEach(b => b.classList.remove('active'));
        parentSection.querySelectorAll('.sub-panel').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(btn.dataset.subpanel).classList.add('active');
        if (btn.dataset.subpanel === 'prec-marks' && marksChartInstance) marksChartInstance.resize();
      });
    });
  });

  document.getElementById('btnLogout').addEventListener('click', () => API.clearSession());
  document.getElementById('btnRefresh').addEventListener('click', () => {
    loadAllParentData();
    API.showToast('Data refreshed');
  });

  // =====================================================================
  // LOAD ALL PARENT DATA (READ-ONLY)
  // =====================================================================
  async function loadAllParentData() {
    await Promise.all([
      loadOverview(),
      loadAttendance(),
      loadMarks(),
      loadSyllabus(),
      loadActivities(),
      loadRemarks(),
      loadAiSummary()
    ]);
  }

  // 1. Overview & Subject Pills
  async function loadOverview() {
    const res = await API.get('/parent/dashboard');
    if (res.ok && res.data) {
      const child = res.data.child;
      document.getElementById('childName').textContent = child.student_name;
      document.getElementById('childEnroll').textContent = child.enrollment_number;
      document.getElementById('childSection').textContent = child.section_name;
      document.getElementById('childSem').textContent = `Semester ${child.semester_number}`;
      document.getElementById('childSession').textContent = child.session_name;
      document.getElementById('childJoinDate').textContent = child.official_enrollment_date || '—';
      document.getElementById('childRelation').textContent = `Parent of ${child.student_name}`;

      const attPct = res.data.attendance.overallPercentage;
      const attDisplay = res.data.attendance.displayPercentage || (attPct !== null && attPct !== undefined ? `${attPct}%` : 'Not Available');
      document.getElementById('childOverallAttendance').textContent = attDisplay;
      document.getElementById('statOverviewAtt').textContent = attDisplay;

      const subText = document.getElementById('statOverviewAttSub');
      if (res.data.attendance.totalConducted === 0 || attPct === null) {
        subText.textContent = 'No eligible classes conducted yet';
        subText.style.color = 'var(--text-muted)';
      } else if (attPct >= 75.0) {
        subText.textContent = 'Meets Criteria (≥ 75%)';
        subText.style.color = '#10b981';
      } else {
        subText.textContent = 'Attendance Shortage (< 75%)';
        subText.style.color = '#ef4444';
      }

      const assignedSubjects = res.data.assignedSubjects || [];
      document.getElementById('statOverviewSubjects').textContent = assignedSubjects.length;
      document.getElementById('statOverviewMarks').textContent = res.data.publishedMarks ? res.data.publishedMarks.length : 0;
      document.getElementById('statOverviewPending').textContent = res.data.pendingAssignmentsCount || 0;

      // Render Assigned Subjects in Overview
      const subDiv = document.getElementById('parentAssignedSubjects');
      const pillsDiv = document.getElementById('pSubjectPills');

      if (assignedSubjects.length === 0) {
        subDiv.innerHTML = '<p style="color:var(--text-muted); font-size:0.88rem;">No subjects assigned yet.</p>';
        pillsDiv.innerHTML = '<p style="color:var(--text-muted); font-size:0.88rem;">No subjects assigned yet.</p>';
      } else {
        subDiv.innerHTML = `<div class="table-responsive"><table><thead><tr><th>Subject Code</th><th>Subject Name</th><th>Assigned Teacher</th><th>Action</th></tr></thead><tbody>` +
          assignedSubjects.map(s => `<tr>
            <td><strong>${s.subject_code}</strong></td>
            <td>${s.subject_name}</td>
            <td>${s.teacher_name || 'Pending allocation'}</td>
            <td><button class="btn btn-secondary btn-sm btn-parent-jump" data-id="${s.subject_id}">View Records</button></td>
          </tr>`).join('') + '</tbody></table></div>';

        subDiv.querySelectorAll('.btn-parent-jump').forEach(btn => {
          btn.addEventListener('click', () => {
            document.querySelector('.nav-link[data-tab="tab-records"]').click();
            document.querySelector('.sub-tab-btn[data-subpanel="prec-subject"]').click();
            loadChildSubjectDetail(btn.dataset.id);
          });
        });

        // Subject pills in Academic Records
        pillsDiv.innerHTML = assignedSubjects.map(s => `
          <button class="subject-pill" data-subject-id="${s.subject_id}">
            <div style="font-weight:700; color:var(--primary-navy);">${s.subject_code}</div>
            <div style="font-size:0.84rem; color:var(--text-secondary);">${s.subject_name}</div>
            <div style="font-size:0.75rem; color:var(--text-muted); margin-top:4px;">${s.teacher_name || 'Teacher pending'}</div>
          </button>
        `).join('');

        pillsDiv.querySelectorAll('.subject-pill').forEach(pill => {
          pill.addEventListener('click', () => {
            loadChildSubjectDetail(pill.dataset.subjectId);
          });
        });

        const first = pillsDiv.querySelector('.subject-pill');
        if (first) loadChildSubjectDetail(first.dataset.subjectId);
      }

      // Remarks Preview
      const remContainer = document.getElementById('parentOverviewRemarks');
      if (!res.data.remarks || res.data.remarks.length === 0) {
        remContainer.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon">💬</div>
            <div class="empty-state-title">No Teacher Remarks Yet</div>
            <div class="empty-state-desc">Observations and feedback from subject instructors will be displayed here.</div>
          </div>
        `;
      } else {
        remContainer.innerHTML = '<div style="display: flex; flex-direction: column; gap: 10px;">' +
          res.data.remarks.map(r => `
            <div style="padding: 12px; background: #f8fafc; border-radius: var(--radius-sm); border-left: 3px solid var(--accent-blue);">
              <div style="font-weight: 700; color: var(--primary-navy); font-size: 0.9rem;">
                ${r.subject_name} (${r.subject_code}) <span class="badge badge-info">${r.remark_category || 'Academic'}</span>
              </div>
              <div style="font-size: 0.88rem; color: var(--text-primary); margin: 4px 0;">${r.remark_text}</div>
              ${r.improvement_suggestion ? `<div style="font-size: 0.82rem; color: var(--accent-blue);"><strong>Guidance:</strong> ${r.improvement_suggestion}</div>` : ''}
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 4px;">By ${r.teacher_name} • ${new Date(r.created_at).toLocaleDateString()}</div>
            </div>
          `).join('') + '</div>';
      }
    }
  }

  // Subject-wise child detail (Read-only)
  async function loadChildSubjectDetail(subjectId) {
    const detailDiv = document.getElementById('pSubjectDetail');
    detailDiv.innerHTML = '<p style="color:var(--text-muted); padding:16px;">Loading subject records...</p>';

    document.querySelectorAll('#pSubjectPills .subject-pill').forEach(p => {
      p.classList.toggle('active', p.dataset.subjectId === String(subjectId));
    });

    const res = await API.get(`/parent/subjects/${subjectId}/records`);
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
            Subject Teacher: <strong>${subject.teacher_name || 'Not assigned'}</strong>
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

    html += `<h4 style="margin-bottom:8px;">📝 Published MST Marks</h4>`;
    if (marks.length === 0) {
      html += `<p style="color:var(--text-muted); font-size:0.86rem; margin-bottom:16px;">No published marks yet for this subject.</p>`;
    } else {
      html += `<div class="table-responsive" style="margin-bottom:16px;"><table><thead><tr><th>Exam</th><th>Score</th><th>%</th><th>Remarks</th></tr></thead><tbody>` +
        marks.map(m => `<tr><td><span class="badge badge-info">${m.exam_type}</span></td><td><strong>${m.marks_obtained}/${m.max_marks}</strong></td><td>${((m.marks_obtained / m.max_marks) * 100).toFixed(1)}%</td><td>${m.remarks || '—'}</td></tr>`).join('') +
        '</tbody></table></div>';
    }

    html += `<h4 style="margin-bottom:8px;">📄 Syllabus</h4>`;
    if (syllabusDocs.length === 0 && syllabusTopics.length === 0) {
      html += `<p style="color:var(--text-muted); font-size:0.86rem; margin-bottom:16px;">No syllabus uploaded yet.</p>`;
    } else {
      if (syllabusDocs.length > 0) {
        html += syllabusDocs.map(d => `<div style="padding:8px 12px; border:1px solid var(--border-color); border-radius:6px; margin-bottom:8px; display:flex; justify-content:space-between; align-items:center;">
          <div><strong>${d.exam_name}</strong> — ${d.description || ''}</div>
          ${d.file_path ? `<a href="/${d.file_path}" target="_blank" class="btn btn-secondary btn-sm">📥 PDF</a>` : ''}
        </div>`).join('');
      }
      if (syllabusTopics.length > 0) {
        html += `<div class="table-responsive" style="margin-bottom:16px;"><table><thead><tr><th>Exam</th><th>Unit</th><th>Topic</th></tr></thead><tbody>` +
          syllabusTopics.map(t => `<tr><td>${t.exam_type}</td><td>${t.unit_name}</td><td>${t.topic_title}</td></tr>`).join('') +
          '</tbody></table></div>';
      }
    }

    html += `<h4 style="margin-bottom:8px;">📁 Assignments & PPTs Status</h4>`;
    if (activities.length === 0) {
      html += `<p style="color:var(--text-muted); font-size:0.86rem; margin-bottom:16px;">No assignments posted yet.</p>`;
    } else {
      html += `<div class="table-responsive" style="margin-bottom:16px;"><table><thead><tr><th>Title</th><th>Type</th><th>Deadline</th><th>Status</th><th>Score</th></tr></thead><tbody>` +
        activities.map(a => `<tr>
          <td><strong>${a.title}</strong></td>
          <td>${a.activity_type}</td>
          <td>${new Date(a.deadline).toLocaleDateString()}</td>
          <td>${a.submission_status ? `<span class="badge badge-success">${a.submission_status}</span>` : '<span class="badge badge-danger">Pending</span>'}</td>
          <td>${a.evaluated_marks !== null && a.evaluated_marks !== undefined ? `${a.evaluated_marks}/${a.max_marks}` : '—'}</td>
        </tr>`).join('') + '</tbody></table></div>';
    }

    html += `<h4 style="margin-bottom:8px;">💬 Teacher Remarks</h4>`;
    if (remarks.length === 0) {
      html += `<p style="color:var(--text-muted); font-size:0.86rem;">No teacher remarks recorded for this subject.</p>`;
    } else {
      html += remarks.map(r => `<div style="padding:10px 12px; border-left:3px solid #7c3aed; background:#f8fafc; border-radius:4px; margin-bottom:8px; font-size:0.88rem;">
        <span class="badge badge-info">${r.remark_category || 'Academic'}</span> ${r.remark_text}
      </div>`).join('');
    }

    detailDiv.innerHTML = html;
  }

  // 2. Attendance
  async function loadAttendance() {
    const res = await API.get('/parent/attendance');
    const tbody = document.getElementById('pAttTableBody');
    const emptyNotice = document.getElementById('pAttTableEmpty');
    const chartCanvas = document.getElementById('parentAttChart');
    const chartEmpty = document.getElementById('pAttChartEmpty');
    const alertBox = document.getElementById('pAttShortageAlert');

    if (res.ok && res.data) {
      const overall = res.data.overall;
      document.getElementById('pAttConducted').textContent = overall.totalConducted;
      document.getElementById('pAttPresent').textContent = overall.totalPresent;
      document.getElementById('pAttPercentage').textContent = overall.displayPercentage || (overall.percentage !== null ? `${overall.percentage}%` : 'Not Available');

      const crit = document.getElementById('pAttCriteria');
      if (overall.totalConducted === 0 || overall.percentage === null) {
        crit.textContent = `No conducted classes since ${res.data.official_enrollment_date || 'enrollment'}`;
        crit.style.color = 'var(--text-muted)';
      } else if (overall.percentage >= 75.0) {
        crit.textContent = `Eligible for Exams (≥ 75%) • Joined ${res.data.official_enrollment_date || ''}`;
        crit.style.color = '#10b981';
      } else {
        crit.textContent = `Below 75% Requirement • Joined ${res.data.official_enrollment_date || ''}`;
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

      if (subjects.length === 0) {
        tbody.innerHTML = '';
        emptyNotice.style.display = 'block';
        chartCanvas.style.display = 'none';
        chartEmpty.style.display = 'block';
        if (attChartInstance) attChartInstance.destroy();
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
              <td>${!hasClasses ? '<span class="badge badge-info">Not Available</span>' : (isEligible ? '<span class="badge badge-success">Eligible</span>' : '<span class="badge badge-danger">Shortage Alert</span>')}</td>
            </tr>
          `;
        }).join('');

        if (attChartInstance) attChartInstance.destroy();
        attChartInstance = new Chart(chartCanvas.getContext('2d'), {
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
    }
  }

  // 3B. Marks
  async function loadMarks() {
    const res = await API.get('/parent/marks');
    const tbody = document.getElementById('pMarksTableBody');
    const emptyNotice = document.getElementById('pMarksTableEmpty');
    const chartCanvas = document.getElementById('parentMarksChart');
    const chartEmpty = document.getElementById('pMarksChartEmpty');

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
          if (!subjectMap[m.subject_code]) subjectMap[m.subject_code] = { mst1: 0, mst2: 0 };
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
              { label: 'MST-1', data: subCodes.map(c => subjectMap[c].mst1), backgroundColor: '#6366f1', borderRadius: 4 },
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

  // 3C. Syllabus
  async function loadSyllabus() {
    const res = await API.get('/parent/syllabus');
    const tbody = document.getElementById('pSyllabusTableBody');
    const emptyNotice = document.getElementById('pSyllabusEmpty');

    if (res.ok && res.syllabus) {
      if (res.syllabus.length === 0) {
        tbody.innerHTML = '';
        emptyNotice.style.display = 'block';
      } else {
        emptyNotice.style.display = 'none';
        tbody.innerHTML = res.syllabus.map(s => `
          <tr>
            <td><strong>${s.subject_code}</strong> - ${s.subject_name}</td>
            <td><span class="badge badge-info">${s.exam_name}</span></td>
            <td>${s.exam_date ? new Date(s.exam_date).toLocaleDateString() : 'TBA'}</td>
            <td>${s.description || '—'}</td>
            <td>${s.file_path ? `<a href="/${s.file_path}" target="_blank" class="btn btn-secondary btn-sm">📥 Download PDF</a>` : '—'}</td>
          </tr>
        `).join('');
      }
    }
  }

  // 3D. Assignments & PPTs
  async function loadActivities() {
    const res = await API.get('/parent/activities');
    const tbody = document.getElementById('pActivitiesTableBody');
    const emptyNotice = document.getElementById('pActivitiesEmpty');

    if (res.ok && res.activities) {
      if (res.activities.length === 0) {
        tbody.innerHTML = '';
        emptyNotice.style.display = 'block';
      } else {
        emptyNotice.style.display = 'none';
        tbody.innerHTML = res.activities.map(a => {
          const isMaterial = ['Notes', 'Study Material'].includes(a.activity_type);
          return `<tr>
            <td><strong>${a.title}</strong></td>
            <td>${a.subject_code}</td>
            <td><span class="badge badge-info">${a.activity_type}</span></td>
            <td>${new Date(a.deadline).toLocaleDateString()}</td>
            <td>${isMaterial ? '<span class="badge badge-info">Material</span>' : (a.submission_status ? `<span class="badge badge-success">${a.submission_status}</span>` : '<span class="badge badge-danger">Pending</span>')}</td>
            <td>${a.evaluated_marks !== null && a.evaluated_marks !== undefined ? `<strong>${a.evaluated_marks}/${a.max_marks}</strong> ${a.teacher_feedback || ''}` : '—'}</td>
          </tr>`;
        }).join('');
      }
    }
  }

  // 4. Remarks
  async function loadRemarks() {
    const res = await API.get('/parent/remarks');
    const container = document.getElementById('pRemarksContainer');
    const emptyNotice = document.getElementById('pRemarksEmpty');

    if (res.ok && res.remarks) {
      if (res.remarks.length === 0) {
        container.innerHTML = '';
        emptyNotice.style.display = 'block';
      } else {
        emptyNotice.style.display = 'none';
        container.innerHTML = '<div style="display: flex; flex-direction: column; gap: 14px;">' +
          res.remarks.map(rem => `
            <div class="card" style="margin-bottom: 0; border-left: 4px solid #7c3aed;">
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
              ${rem.improvement_suggestion ? `<div class="suggestion-box" style="border-left-color: #7c3aed;"><strong>💡 Suggested Focus:</strong> ${rem.improvement_suggestion}</div>` : ''}
            </div>
          `).join('') + '</div>';
      }
    }
  }

  // 5. Verified AI Summary inside Child Overview (No separate AI sidebar tab)
  async function loadAiSummary() {
    const res = await API.get('/ai/insights');
    const contentDiv = document.getElementById('parentAiSummaryContent');
    if (res.ok && res.insights) {
      const insights = res.insights;
      if (insights.status === 'insufficient_data') {
        contentDiv.innerHTML = `<p style="color:var(--text-muted); font-size:0.9rem;">${insights.message}</p>`;
        return;
      }

      let html = `<p style="font-size:0.92rem; color:var(--text-primary); margin-bottom:12px;">${insights.summary}</p>`;
      if (insights.weak_subjects && insights.weak_subjects.length > 0) {
        html += `<div style="margin-bottom:10px;"><strong style="font-size:0.86rem; color:#dc2626;">Areas Needing Support:</strong> ` +
          insights.weak_subjects.map(w => `<span class="badge badge-danger" style="margin-right:6px;">${w.subject_name} (${w.average_percentage}%)</span>`).join('') +
          `</div>`;
      }
      if (insights.suggestions && insights.suggestions.length > 0) {
        html += insights.suggestions.slice(0, 3).map(s => `<div class="suggestion-box" style="border-left-color:#7c3aed;">${s}</div>`).join('');
      }
      contentDiv.innerHTML = html;
    }
  }

  // Initial Load
  loadAllParentData();
});
