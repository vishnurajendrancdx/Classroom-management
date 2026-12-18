/* ==========================================================================
   js/auth.js  -  login, logout, persistent demo session, role guards and
                  accessibility preferences
   --------------------------------------------------------------------------
   DEMO AUTHENTICATION ONLY.
   The session is just a small object in localStorage so the prototype can
   show the right pages. It is NOT security. In production FastAPI must check
   the real credentials, issue a signed token and check the user's role on
   every single request. Never trust the role stored in the browser.

   This file is the only place (besides api.js) that touches localStorage,
   and only for two things: the login session and the display preferences.
   ========================================================================== */
(function () {
  'use strict';

  var SESSION_KEY = 'campus.session.v1';
  var PREFS_KEY = 'campus.prefs.v1';

  /* ------------------------------------------------------------------ */
  /* Role settings: what each role types on the login page                */
  /* ------------------------------------------------------------------ */
  var ROLES = {
    student: {
      label: 'Student', home: 'student.html', needsPassword: true,
      idLabel: 'Register ID', idPlaceholder: 'e.g. 23IT101', idHint: 'Your college register number.',
      inputMode: 'text', autocomplete: 'username',
      validateId: function (v) { return /^[0-9]{2}[A-Za-z]{2,4}[0-9]{3}$/.test(v) ? '' : 'Enter a Register ID like 23IT101.'; }
    },
    teacher: {
      label: 'Teacher', home: 'faculty.html', needsPassword: true,
      idLabel: 'Teacher ID', idPlaceholder: 'e.g. T-IT-01', idHint: 'Your staff ID issued by the college.',
      inputMode: 'text', autocomplete: 'username',
      validateId: function (v) { return /^T-[A-Za-z]{2,4}-[0-9]{2}$/.test(v) ? '' : 'Enter a Teacher ID like T-IT-01.'; }
    },
    admin: {
      label: 'Admin', home: 'admin.html', needsPassword: true,
      idLabel: 'Admin ID', idPlaceholder: 'Shared admin ID', idHint: 'One shared ID for the campus admin office.',
      inputMode: 'text', autocomplete: 'username',
      validateId: function (v) { return v.length >= 3 ? '' : 'Enter the Admin ID.'; }
    },
    worker: {
      label: 'Worker', home: 'worker.html', needsPassword: false,
      idLabel: 'Phone number', idPlaceholder: '10-digit mobile number', idHint: 'No password and no OTP. Just your phone number.',
      inputMode: 'numeric', autocomplete: 'tel',
      validateId: function (v) { return /^[0-9]{10}$/.test(v.replace(/[\s-]/g, '')) ? '' : 'Enter your 10-digit phone number.'; }
    }
  };

  /* ------------------------------------------------------------------ */
  /* Accessibility preferences (saved and restored on every page)         */
  /* ------------------------------------------------------------------ */
  var DEFAULT_PREFS = { fontSize: 'normal', highContrast: false, reducedMotion: false };
  var FONT_SIZES = ['normal', 'large', 'xlarge'];

  function readJson(key) {
    try { var raw = window.localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  function writeJson(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode: preference simply is not kept */ }
  }

  function getPrefs() {
    var saved = readJson(PREFS_KEY) || {};
    return {
      fontSize: FONT_SIZES.indexOf(saved.fontSize) !== -1 ? saved.fontSize : DEFAULT_PREFS.fontSize,
      highContrast: !!saved.highContrast,
      reducedMotion: !!saved.reducedMotion
    };
  }
  /** Put the preferences on <html> as data attributes. style.css does the rest. */
  function applyPrefs(prefs) {
    var root = document.documentElement;
    root.setAttribute('data-font-size', prefs.fontSize);
    root.setAttribute('data-contrast', prefs.highContrast ? 'high' : 'normal');
    root.setAttribute('data-motion', prefs.reducedMotion ? 'reduced' : 'normal');
  }
  function setPrefs(changes) {
    var prefs = getPrefs();
    Object.keys(changes).forEach(function (k) { prefs[k] = changes[k]; });
    writeJson(PREFS_KEY, prefs);
    applyPrefs(prefs);
    return prefs;
  }
  function resetPrefs() {
    writeJson(PREFS_KEY, DEFAULT_PREFS);
    applyPrefs(DEFAULT_PREFS);
    return getPrefs();
  }
  applyPrefs(getPrefs());      // restore immediately so the page does not jump later

  /* ------------------------------------------------------------------ */
  /* Session                                                             */
  /* ------------------------------------------------------------------ */
  function getSession() {
    var s = readJson(SESSION_KEY);
    return s && s.user && s.role && ROLES[s.role] ? s : null;
  }
  function saveSession(role, result) {
    var session = { role: role, user: result.user, token: result.token, loginAt: new Date().toISOString() };
    writeJson(SESSION_KEY, session);
    window.CampusAPI.setAuthToken(session.token);
    return session;
  }
  function clearSession() {
    try { window.localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
    window.CampusAPI.setAuthToken(null);
  }
  function loginUrl(role, reason) {
    return 'login.html?role=' + encodeURIComponent(role) + (reason ? '&reason=' + encodeURIComponent(reason) : '');
  }

  /** Check the fields before anything is sent. Returns { id: '...', password: '...' } with error texts ('' = fine). */
  function validateCredentials(role, id, password) {
    var cfg = ROLES[role];
    var errors = { id: '', password: '' };
    var value = String(id || '').trim();
    if (!value) errors.id = cfg.idLabel + ' is required.';
    else errors.id = cfg.validateId(value);
    if (cfg.needsPassword) {
      if (!password) errors.password = 'Password is required.';
      else if (password.length < 6) errors.password = 'Password must be at least 6 characters.';
    }
    return errors;
  }

  /** Role-aware login. Resolves with the session, rejects with an ApiError (401 = wrong details). */
  function login(role, id, password) {
    var cfg = ROLES[role];
    if (!cfg) return Promise.reject(new window.CampusAPI.ApiError(400, 'Unknown role.'));
    var credentials = { id: String(id || '').trim() };
    if (role === 'worker') credentials.id = credentials.id.replace(/[\s-]/g, '');
    if (cfg.needsPassword) credentials.password = password;
    return window.CampusAPI.login(role, credentials).then(function (result) { return saveSession(role, result); });
  }

  function logout() {
    clearSession();
    window.location.href = 'index.html';
  }

  /**
   * Role guard for the four role pages.
   * Returns the session when the logged-in user has the right role,
   * otherwise sends the browser to the login page and returns null.
   */
  function requireRole(role) {
    var session = getSession();
    if (session && session.role === role) return session;
    window.location.replace(loginUrl(role, session ? 'wrong-role' : 'login-required'));
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* index.html : role selection                                         */
  /* ------------------------------------------------------------------ */
  function initLandingPage() {
    var session = getSession();
    var box = document.getElementById('resume-session');
    if (!session || !box) return;
    var cfg = ROLES[session.role];
    box.hidden = false;
    document.getElementById('resume-text').textContent = 'You are logged in as ' + session.user.name + ' (' + cfg.label + ').';
    document.getElementById('resume-continue').setAttribute('href', cfg.home);
    document.getElementById('resume-logout').addEventListener('click', function () {
      clearSession();
      box.hidden = true;
      var status = document.getElementById('landing-status');
      if (status) status.textContent = 'You have been logged out.';
    });
  }

  /* ------------------------------------------------------------------ */
  /* login.html : one page, four roles                                   */
  /* ------------------------------------------------------------------ */
  function initLoginPage() {
    var params = new URLSearchParams(window.location.search);
    var role = params.get('role');
    if (!ROLES[role]) { window.location.replace('index.html'); return; }
    var cfg = ROLES[role];

    var session = getSession();
    if (session && session.role === role) { window.location.replace(cfg.home); return; }

    var form = document.getElementById('login-form');
    var idInput = document.getElementById('login-id');
    var pwInput = document.getElementById('login-password');
    var pwGroup = document.getElementById('password-group');
    var idError = document.getElementById('login-id-error');
    var pwError = document.getElementById('login-password-error');
    var message = document.getElementById('login-message');
    var submit = document.getElementById('login-submit');
    var toggle = document.getElementById('toggle-password');

    // Role-specific texts and fields
    document.body.setAttribute('data-role', role);
    document.title = cfg.label + ' login · Classroom Management';
    document.getElementById('login-title').textContent = cfg.label + ' login';
    document.getElementById('login-subtitle').textContent = role === 'worker'
      ? 'Enter your phone number to see your jobs.'
      : 'Enter your ' + cfg.idLabel + ' and password.';
    document.getElementById('login-id-label').textContent = cfg.idLabel;
    document.getElementById('login-id-hint').textContent = cfg.idHint;
    idInput.setAttribute('placeholder', cfg.idPlaceholder);
    idInput.setAttribute('inputmode', cfg.inputMode);
    idInput.setAttribute('autocomplete', cfg.autocomplete);
    if (role === 'worker') { idInput.setAttribute('type', 'tel'); idInput.setAttribute('maxlength', '14'); }
    pwGroup.hidden = !cfg.needsPassword;
    pwInput.disabled = !cfg.needsPassword;
    submit.textContent = role === 'worker' ? 'Open my jobs' : 'Log in';

    function setMessage(text, kind) {
      message.textContent = text || '';
      message.className = 'alert alert--' + (kind || 'info');
      message.hidden = !text;
    }
    function showFieldError(input, errorEl, text) {
      errorEl.textContent = text;
      errorEl.hidden = !text;
      input.setAttribute('aria-invalid', text ? 'true' : 'false');
    }

    var reason = params.get('reason');
    if (reason === 'login-required') setMessage('Please log in to open that page.', 'info');
    else if (reason === 'wrong-role' && session) {
      setMessage('You are logged in as ' + ROLES[session.role].label + '. Log in as ' + cfg.label + ' to open that page.', 'warn');
    } else if (reason === 'expired') setMessage('Your session ended. Please log in again.', 'warn');

    // Inline validation while typing (only after a first error was shown)
    idInput.addEventListener('input', function () {
      if (idInput.getAttribute('aria-invalid') === 'true') showFieldError(idInput, idError, validateCredentials(role, idInput.value, pwInput.value).id);
    });
    pwInput.addEventListener('input', function () {
      if (pwInput.getAttribute('aria-invalid') === 'true') showFieldError(pwInput, pwError, validateCredentials(role, idInput.value, pwInput.value).password);
    });
    idInput.addEventListener('blur', function () {
      if (idInput.value.trim()) showFieldError(idInput, idError, validateCredentials(role, idInput.value, pwInput.value).id);
    });

    // Show / hide password
    toggle.addEventListener('click', function () {
      var show = pwInput.getAttribute('type') === 'password';
      pwInput.setAttribute('type', show ? 'text' : 'password');
      toggle.textContent = show ? 'Hide' : 'Show';
      toggle.setAttribute('aria-pressed', show ? 'true' : 'false');
      toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var errors = validateCredentials(role, idInput.value, pwInput.value);
      showFieldError(idInput, idError, errors.id);
      if (cfg.needsPassword) showFieldError(pwInput, pwError, errors.password);
      if (errors.id || errors.password) {
        setMessage('Please correct the highlighted field' + (errors.id && errors.password ? 's' : '') + '.', 'danger');
        (errors.id ? idInput : pwInput).focus();
        return;
      }
      submit.disabled = true;
      var oldText = submit.textContent;
      submit.textContent = 'Checking…';
      setMessage('', 'info');
      login(role, idInput.value, pwInput.value).then(function (s) {
        setMessage('Welcome, ' + s.user.name + '. Opening your page…', 'success');
        window.setTimeout(function () { window.location.href = cfg.home; }, 400);
      }).catch(function (err) {
        submit.disabled = false;
        submit.textContent = oldText;
        setMessage(err && err.message ? err.message : 'Login failed. Please try again.', 'danger');
        (cfg.needsPassword ? pwInput : idInput).focus();
      });
    });

    // DEMO ONLY: list of sample accounts. Comes from api.js mock data; empty when a real backend is used.
    var demoBox = document.getElementById('demo-accounts');
    var demoList = document.getElementById('demo-accounts-list');
    window.CampusAPI.getDemoAccounts(role).then(function (accounts) {
      if (!accounts.length) { demoBox.hidden = true; return; }
      demoBox.hidden = false;
      demoList.innerHTML = '';
      accounts.forEach(function (acc) {
        var li = document.createElement('li');
        var text = document.createElement('span');
        text.className = 'demo-account-text';
        var strong = document.createElement('strong');
        strong.textContent = acc.id;
        text.appendChild(strong);
        text.appendChild(document.createTextNode(
          (acc.password ? ' / ' + acc.password : '') + ' · ' + acc.name + ' (' + acc.hint + ')'));
        var use = document.createElement('button');
        use.type = 'button';
        use.className = 'btn btn-secondary btn-sm';
        use.textContent = 'Use';
        use.setAttribute('aria-label', 'Fill in demo account ' + acc.id);
        use.addEventListener('click', function () {
          idInput.value = acc.id;
          if (cfg.needsPassword) pwInput.value = acc.password || '';
          showFieldError(idInput, idError, '');
          showFieldError(pwInput, pwError, '');
          setMessage('Demo details filled in. Press ' + submit.textContent + '.', 'info');
          submit.focus();
        });
        li.appendChild(text);
        li.appendChild(use);
        demoList.appendChild(li);
      });
    }).catch(function () { demoBox.hidden = true; });

    idInput.focus();
  }

  /* ------------------------------------------------------------------ */
  /* Start-up                                                            */
  /* ------------------------------------------------------------------ */
  var existing = getSession();
  window.CampusAPI.setAuthToken(existing ? existing.token : null);
  // Real backend answered 401: the token is no longer valid.
  window.CampusAPI.onUnauthorized(function () {
    var s = getSession();
    clearSession();
    if (s && document.body.getAttribute('data-page') !== 'login') window.location.replace(loginUrl(s.role, 'expired'));
  });

  window.CampusAuth = {
    ROLES: ROLES,
    FONT_SIZES: FONT_SIZES,
    getSession: getSession,
    login: login,
    logout: logout,
    requireRole: requireRole,
    validateCredentials: validateCredentials,
    getPrefs: getPrefs,
    setPrefs: setPrefs,
    resetPrefs: resetPrefs
  };

  document.addEventListener('DOMContentLoaded', function () {
    var page = document.body.getAttribute('data-page');
    if (page === 'landing') initLandingPage();
    if (page === 'login') initLoginPage();
  });
})();
