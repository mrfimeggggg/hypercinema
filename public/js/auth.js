// HYPERCINEMA — session / trial / subscription helpers

const Auth = {
  getSession() {
    try {
      return JSON.parse(localStorage.getItem('hypercinema_session') || 'null');
    } catch {
      return null;
    }
  },

  getUser() {
    try {
      return JSON.parse(localStorage.getItem('hypercinema_user') || 'null');
    } catch {
      return null;
    }
  },

  setSession(session, user) {
    if (session) localStorage.setItem('hypercinema_session', JSON.stringify(session));
    if (user) localStorage.setItem('hypercinema_user', JSON.stringify(user));
  },

  updateUser(partial) {
    const user = { ...(this.getUser() || {}), ...partial };
    localStorage.setItem('hypercinema_user', JSON.stringify(user));
    return user;
  },

  isLoggedIn() {
    return Boolean(this.getSession());
  },

  /** true if logged in and trial/plan still valid */
  canWatch() {
    if (!this.isLoggedIn()) return false;
    const user = this.getUser();
    if (!user) return true;
    if (user.planEnds && Date.now() < user.planEnds) return true;
    if (user.plan && user.plan !== 'trial') {
      // plan without end date — allow
      if (!user.planEnds) return true;
    }
    if (user.trial && user.trialEnds) {
      return Date.now() < user.trialEnds;
    }
    return true;
  },

  trialExpired() {
    const user = this.getUser();
    if (user?.planEnds && user.plan && user.plan !== 'trial') {
      return Date.now() >= user.planEnds;
    }
    return Boolean(user?.trial && user.trialEnds && Date.now() >= user.trialEnds);
  },

  requireWatch(onAllowed) {
    if (this.canWatch()) {
      onAllowed();
      return;
    }
    if (this.trialExpired()) {
      this.showGate('Your access has ended. Choose a plan to keep watching.', [
        { label: 'View plans', href: '/pricing', primary: true },
        { label: 'Not now', close: true }
      ]);
      return;
    }
    this.showGate('Create a free account to watch. New members get a 1-day trial.', [
      { label: 'Create account', href: '/register', primary: true },
      { label: 'Sign in', href: '/login' },
      { label: 'Not now', close: true }
    ]);
  },

  showGate(message, actions) {
    let el = document.getElementById('auth-gate');
    if (!el) {
      el = document.createElement('div');
      el.id = 'auth-gate';
      el.className = 'auth-gate';
      document.body.appendChild(el);
    }
    el.innerHTML = `
      <div class="auth-gate-backdrop" data-gate-close></div>
      <div class="auth-gate-panel" role="dialog" aria-modal="true">
        <div class="auth-gate-icon" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
            <rect x="3" y="11" width="18" height="11" rx="2"/>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
          </svg>
        </div>
        <h3>Sign in required</h3>
        <p>${message}</p>
        <div class="auth-gate-actions"></div>
      </div>
    `;
    const box = el.querySelector('.auth-gate-actions');
    actions.forEach((a) => {
      if (a.close) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-ghost';
        b.textContent = a.label;
        b.addEventListener('click', () => el.classList.remove('open'));
        box.appendChild(b);
      } else {
        const link = document.createElement('a');
        link.href = a.href;
        link.className = a.primary ? 'btn btn-primary' : 'btn btn-ghost';
        link.textContent = a.label;
        box.appendChild(link);
      }
    });
    el.querySelector('[data-gate-close]')?.addEventListener('click', () => el.classList.remove('open'));
    el.classList.add('open');
  },

  async refreshUser() {
    const session = this.getSession();
    if (!session?.token) return null;
    try {
      const res = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${session.token}` } });
      if (!res.ok) return null;
      const user = await res.json();
      this.updateUser(user);
      return user;
    } catch {
      return null;
    }
  },

  async logout() {
    const session = this.getSession();
    if (session?.token) { try { await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${session.token}` } }); } catch (_) {} }
    localStorage.removeItem('hypercinema_session');
    localStorage.removeItem('hypercinema_user');
    location.href = '/';
  }
};
