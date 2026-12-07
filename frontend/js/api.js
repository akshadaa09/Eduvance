/**
 * Eduvance SPMS - Global API Helper & Authentication Wrapper
 */

const API_BASE_URL = window.location.origin + '/api';

const API = {
  getToken() {
    return localStorage.getItem('eduvance_token');
  },

  getUser() {
    const userStr = localStorage.getItem('eduvance_user');
    try {
      return userStr ? JSON.parse(userStr) : null;
    } catch {
      return null;
    }
  },

  setSession(token, user) {
    localStorage.setItem('eduvance_token', token);
    localStorage.setItem('eduvance_user', JSON.stringify(user));
  },

  clearSession() {
    localStorage.removeItem('eduvance_token');
    localStorage.removeItem('eduvance_user');
    window.location.href = '/login.html';
  },

  async request(endpoint, options = {}) {
    const token = this.getToken();
    const headers = options.headers || {};

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    // If payload is FormData, do not set Content-Type header (browser sets boundary)
    if (!(options.body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    try {
      const response = await fetch(`${API_BASE_URL}${endpoint}`, {
        ...options,
        headers
      });

      const data = await response.json().catch(() => ({}));

      if (response.status === 401 || response.status === 403) {
        if (window.location.pathname !== '/login.html' && window.location.pathname !== '/index.html' && window.location.pathname !== '/register.html') {
          console.warn('Authentication expired or unauthorized access.');
          // If 401, redirect to login
          if (response.status === 401) {
            this.clearSession();
          }
        }
      }

      return { status: response.status, ok: response.ok, ...data };
    } catch (err) {
      console.error('API Request Failure:', err);
      return { ok: false, success: false, message: 'Network connection failed. Please ensure the backend server is running.' };
    }
  },

  // HTTP Helper methods
  get(endpoint) {
    return this.request(endpoint, { method: 'GET' });
  },

  post(endpoint, body) {
    return this.request(endpoint, {
      method: 'POST',
      body: body instanceof FormData ? body : JSON.stringify(body)
    });
  },

  put(endpoint, body) {
    return this.request(endpoint, {
      method: 'PUT',
      body: body instanceof FormData ? body : JSON.stringify(body)
    });
  },

  delete(endpoint) {
    return this.request(endpoint, { method: 'DELETE' });
  },

  // Auth Guard: Verifies token and role
  requireAuth(expectedRole) {
    const token = this.getToken();
    const user = this.getUser();

    if (!token || !user) {
      window.location.href = '/login.html';
      return null;
    }

    if (expectedRole && user.role !== expectedRole) {
      alert(`Access denied. This portal is for ${expectedRole} accounts only.`);
      window.location.href = `/${user.role}/index.html`;
      return null;
    }

    return user;
  },

  // UI Toast Notification
  showToast(message, isError = false) {
    let toast = document.getElementById('global-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'global-toast';
      toast.style.cssText = `
        position: fixed;
        bottom: 24px;
        right: 24px;
        padding: 12px 20px;
        border-radius: 8px;
        font-size: 0.9rem;
        font-weight: 500;
        z-index: 9999;
        box-shadow: 0 4px 12px rgba(0,0,0,0.15);
        transition: opacity 0.3s ease, transform 0.3s ease;
        opacity: 0;
        transform: translateY(10px);
        color: #fff;
      `;
      document.body.appendChild(toast);
    }

    toast.style.backgroundColor = isError ? '#ef4444' : '#10b981';
    toast.textContent = message;
    toast.style.opacity = '1';
    toast.style.transform = 'translateY(0)';

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
    }, 4000);
  },

  // Shared Expandable Sidebar Navigation Controller
  initSidebarNavigation(onNavigate) {
    const groups = document.querySelectorAll('.nav-group');
    const directLinks = document.querySelectorAll('.sidebar-nav > .nav-link');
    const sublinks = document.querySelectorAll('.nav-sublink');
    const sections = document.querySelectorAll('.tab-section');

    function activateTab(tabId, subpanelId = null, focusId = null, extraAction = null) {
      sections.forEach(s => s.classList.remove('active'));
      const targetSec = document.getElementById(tabId);
      if (targetSec) targetSec.classList.add('active');

      if (subpanelId && targetSec) {
        const subBtn = targetSec.querySelector(`.sub-tab-btn[data-subpanel="${subpanelId}"]`);
        if (subBtn) {
          const groupBtns = subBtn.closest('.sub-tabs').querySelectorAll('.sub-tab-btn');
          groupBtns.forEach(b => b.classList.remove('active'));
          targetSec.querySelectorAll('.sub-panel').forEach(p => p.classList.remove('active'));
          subBtn.classList.add('active');
          const panel = document.getElementById(subpanelId);
          if (panel) panel.classList.add('active');
        }
      }

      if (focusId) {
        const focusEl = document.getElementById(focusId);
        if (focusEl) setTimeout(() => focusEl.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
      }

      if (typeof onNavigate === 'function') {
        onNavigate(tabId, subpanelId, extraAction);
      }
    }

    // Toggle parent dropdowns
    groups.forEach(group => {
      const parent = group.querySelector('.nav-parent');
      if (parent) {
        parent.addEventListener('click', () => {
          group.classList.toggle('open');
        });
      }
    });

    // Direct top-level links
    directLinks.forEach(link => {
      link.addEventListener('click', () => {
        directLinks.forEach(l => l.classList.remove('active'));
        sublinks.forEach(s => s.classList.remove('active'));
        groups.forEach(g => g.classList.remove('has-active'));
        link.classList.add('active');
        activateTab(link.dataset.tab);
      });
    });

    // Submenu links (keep parent dropdown expanded!)
    sublinks.forEach(sub => {
      sub.addEventListener('click', () => {
        directLinks.forEach(l => l.classList.remove('active'));
        sublinks.forEach(s => s.classList.remove('active'));
        groups.forEach(g => g.classList.remove('has-active'));

        sub.classList.add('active');
        const parentGroup = sub.closest('.nav-group');
        if (parentGroup) {
          parentGroup.classList.add('open');
          parentGroup.classList.add('has-active');
        }

        activateTab(sub.dataset.tab, sub.dataset.subpanel || null, sub.dataset.focus || null, sub.dataset.filter || null);
      });
    });

    // Sync sidebar when user clicks an in-page sub-tab button
    document.querySelectorAll('.sub-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const subpanel = btn.dataset.subpanel;
        const matchingSub = document.querySelector(`.nav-sublink[data-subpanel="${subpanel}"]:not([data-focus]):not([data-filter])`)
          || document.querySelector(`.nav-sublink[data-subpanel="${subpanel}"]`);
        if (matchingSub) {
          directLinks.forEach(l => l.classList.remove('active'));
          sublinks.forEach(s => s.classList.remove('active'));
          groups.forEach(g => g.classList.remove('has-active'));
          matchingSub.classList.add('active');
          const pg = matchingSub.closest('.nav-group');
          if (pg) {
            pg.classList.add('open');
            pg.classList.add('has-active');
          }
        }
      });
    });
  }
};
