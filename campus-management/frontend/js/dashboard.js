/* ==========================================================================
   js/dashboard.js  -  shared page shell for the four role pages
   --------------------------------------------------------------------------
   window.CampusUI gives the other files:
     - small UI helpers (escape, badges, toast, modal, confirm, loading/empty)
     - section navigation (registerSection / showSection / refresh)
     - notifications (in-app panel + browser Notification API in foreground)
     - the Accessibility settings panel
   It also draws the role dashboards (student, teacher, admin overview,
   worker profile) and the weekly timetable.

   Load order in the HTML:  api.js, auth.js, dashboard.js, classroom.js,
   reservation.js, maintenance.js  (all with "defer").
   ========================================================================== */
(function () {
  'use strict';

  var API = window.CampusAPI;
  var Auth = window.CampusAuth;
  var U = API.util;
  var C = API.constants;
  var ROLE = document.body.getAttribute('data-role');      // which role page this is

  var state = {
    session: null,
    sections: {},            // name -> { title, init(ctx), show(ctx) }
    current: null,
    initDone: {},
    notifications: [],
    seenNotificationIds: null,
    refreshTimer: null
  };

  /* ------------------------------------------------------------------ */
  /* 1. Small helpers                                                     */
  /* ------------------------------------------------------------------ */
  /** Always escape text that came from users or data before putting it in innerHTML. */
  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function qs(selector, root) { return (root || document).querySelector(selector); }
  function qsa(selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); }

  /** <option> list. items: ['A', 'B'] or [{ value, label }]. */
  function optionsHtml(items, selected, placeholder) {
    var out = placeholder !== undefined && placeholder !== null ? '<option value="">' + esc(placeholder) + '</option>' : '';
    items.forEach(function (item) {
      var value = typeof item === 'object' ? item.value : item;
      var label = typeof item === 'object' ? item.label : item;
      out += '<option value="' + esc(value) + '"' + (String(value) === String(selected) ? ' selected' : '') + '>' + esc(label) + '</option>';
    });
    return out;
  }
  var buildingOptions = function () { return C.BUILDINGS.map(function (b) { return { value: b.id, label: b.name + ' (' + b.departments.join(', ') + ')' }; }); };
  var floorOptions = function () { return C.FLOORS.map(function (f) { return { value: f.id, label: f.name }; }); };
  var periodOptions = function () { return C.PERIODS.map(function (p) { return { value: p.id, label: U.periodLabel(p.id) }; }); };

  function badge(text, tone) { return '<span class="badge badge--' + tone + '">' + esc(text) + '</span>'; }
  function priorityBadge(p) {
    return badge(p + ' priority', { Low: 'grey', Medium: 'blue', High: 'amber', Critical: 'red' }[p] || 'grey');
  }
  function issueStatusBadge(s) {
    return badge(s, { 'Reported': 'amber', 'Accepted': 'blue', 'In Progress': 'indigo', 'Finished': 'green' }[s] || 'grey');
  }
  function bookingStatusBadge(b) {
    if (b.status === 'declined' && b.alternative && b.alternative.state === 'offered') return badge('Declined · alternative offered', 'amber');
    return badge({ pending: 'Pending', approved: 'Approved', declined: 'Declined', cancelled: 'Cancelled' }[b.status] || b.status,
      { pending: 'amber', approved: 'green', declined: 'red', cancelled: 'grey' }[b.status] || 'grey');
  }
  function roomStateBadge(stateName) {
    return badge({ available: 'Available', booked: 'Booked', 'class': 'Scheduled class', blocked: 'Unavailable' }[stateName] || stateName,
      { available: 'green', booked: 'blue', 'class': 'grey', blocked: 'red' }[stateName] || 'grey');
  }
  function facilityChips(ids) {
    if (!ids || !ids.length) return '<span class="muted">None listed</span>';
    return '<ul class="chip-list">' + ids.map(function (id) { return '<li class="chip">' + esc(U.facilityLabel(id)) + '</li>'; }).join('') + '</ul>';
  }

  function loadingHtml(text) { return '<p class="loading" role="status"><span class="spinner" aria-hidden="true"></span>' + esc(text || 'Loading…') + '</p>'; }
  function emptyHtml(title, text) {
    return '<div class="empty"><p class="empty-title">' + esc(title) + '</p>' + (text ? '<p class="muted">' + esc(text) + '</p>' : '') + '</div>';
  }
  function errorMessage(err) { return err && err.message ? err.message : 'Something went wrong. Please try again.'; }

  /**
   * Standard "load then draw" helper with loading and error states.
   * container: element, loader: () => Promise, draw: (data) => void
   */
  function load(container, loader, draw) {
    if (!container) return Promise.resolve();
    if (!container.hasChildNodes() || qs('.error-box', container)) container.innerHTML = loadingHtml();
    container.setAttribute('aria-busy', 'true');
    return loader().then(function (data) {
      container.removeAttribute('aria-busy');
      draw(data);
    }).catch(function (err) {
      container.removeAttribute('aria-busy');
      container.innerHTML = '<div class="alert alert--danger error-box" role="alert"><p>' + esc(errorMessage(err)) +
        '</p><button type="button" class="btn btn-secondary btn-sm" data-retry>Try again</button></div>';
      qs('[data-retry]', container).addEventListener('click', function () { load(container, loader, draw); });
    });
  }

  /** Read a form into a plain object. Checkbox groups (same name) become arrays. */
  function readForm(form) {
    var data = {};
    qsa('input, select, textarea', form).forEach(function (el) {
      if (!el.name || el.disabled) return;
      if (el.type === 'checkbox') {
        if (qsa('input[type="checkbox"][name="' + el.name + '"]', form).length > 1) {
          data[el.name] = data[el.name] || [];
          if (el.checked) data[el.name].push(el.value);
        } else { data[el.name] = el.checked; }
      } else if (el.type === 'radio') {
        if (el.checked) data[el.name] = el.value;
      } else if (el.type !== 'file') {
        data[el.name] = el.value;
      }
    });
    return data;
  }
  /** Show or clear an inline error under a field. Expects <p class="error" data-error-for="fieldName"> in the form. */
  function setFieldError(form, name, message) {
    var box = qs('[data-error-for="' + name + '"]', form);
    var input = qs('[name="' + name + '"]', form);
    if (box) { box.textContent = message || ''; box.hidden = !message; }
    if (input) input.setAttribute('aria-invalid', message ? 'true' : 'false');
  }
  function clearFieldErrors(form) {
    qsa('[data-error-for]', form).forEach(function (box) { box.textContent = ''; box.hidden = true; });
    qsa('[aria-invalid="true"]', form).forEach(function (el) { el.setAttribute('aria-invalid', 'false'); });
  }
  /** Show several errors { name: message } and focus the first one. Returns true when there were errors. */
  function showFieldErrors(form, errors) {
    clearFieldErrors(form);
    var names = Object.keys(errors).filter(function (k) { return errors[k]; });
    names.forEach(function (name) { setFieldError(form, name, errors[name]); });
    if (names.length) {
      var first = qs('[name="' + names[0] + '"]', form);
      if (first) first.focus();
    }
    return names.length > 0;
  }
  /** Form-level message box: <p class="alert" data-form-message hidden>. */
  function setFormMessage(form, text, kind) {
    var box = qs('[data-form-message]', form);
    if (!box) return;
    box.className = 'alert alert--' + (kind || 'info');
    box.innerHTML = text || '';
    box.hidden = !text;
  }
  function setBusy(button, busy, busyText) {
    if (!button) return;
    if (busy) { button.setAttribute('data-label', button.textContent); button.textContent = busyText || 'Please wait…'; button.disabled = true; }
    else { button.textContent = button.getAttribute('data-label') || button.textContent; button.disabled = false; }
  }

  /** Segmented buttons used for tabs and for building / floor switches. */
  function renderSegmented(container, items, current, onChange) {
    container.classList.add('segmented');
    container.setAttribute('role', 'group');
    container.innerHTML = items.map(function (item) {
      return '<button type="button" class="seg-btn" data-value="' + esc(item.value) + '" aria-pressed="' + (String(item.value) === String(current)) + '">' +
        esc(item.label) + (item.count !== undefined ? ' <span class="count">' + item.count + '</span>' : '') + '</button>';
    }).join('');
    qsa('.seg-btn', container).forEach(function (btn) {
      btn.addEventListener('click', function () {
        qsa('.seg-btn', container).forEach(function (b) { b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });
        onChange(btn.getAttribute('data-value'));
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* 2. Screen-reader announcements, toasts, modal dialogs                */
  /* ------------------------------------------------------------------ */
  function ensureRegion(id, className, attrs) {
    var el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.id = id; el.className = className;
      Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
      document.body.appendChild(el);
    }
    return el;
  }
  /** Polite status message for screen readers (no visual change). */
  function announce(text) {
    var region = ensureRegion('sr-status', 'sr-only', { role: 'status', 'aria-live': 'polite' });
    region.textContent = '';
    window.setTimeout(function () { region.textContent = text; }, 50);
  }
  /** Short visible message at the bottom of the screen. kind: success | info | warn | danger */
  function toast(text, kind) {
    var region = ensureRegion('toast-region', 'toast-region', { 'aria-live': 'polite', role: 'status' });
    var item = document.createElement('div');
    item.className = 'toast toast--' + (kind || 'info');
    var span = document.createElement('span');
    span.textContent = text;
    var close = document.createElement('button');
    close.type = 'button'; close.className = 'toast-close'; close.setAttribute('aria-label', 'Dismiss message'); close.textContent = '×';
    close.addEventListener('click', function () { item.remove(); });
    item.appendChild(span); item.appendChild(close);
    region.appendChild(item);
    window.setTimeout(function () { item.remove(); }, kind === 'danger' ? 9000 : 6000);
  }

  var modalCount = 0;
  /**
   * Accessible modal dialog.
   * options: { title, bodyHtml, size: 'lg', actions: [{ label, variant, onClick(api), autoClose }], onClose }
   * Returns { el, body, close(), setError(text) }.
   */
  function openModal(options) {
    var previousFocus = document.activeElement;
    var id = 'modal-title-' + (++modalCount);
    var backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML =
      '<div class="modal' + (options.size === 'lg' ? ' modal--lg' : '') + '" role="dialog" aria-modal="true" aria-labelledby="' + id + '" tabindex="-1">' +
        '<div class="modal-head"><h2 id="' + id + '">' + esc(options.title) + '</h2>' +
          '<button type="button" class="btn btn-ghost modal-close" aria-label="Close dialog">×</button></div>' +
        '<div class="modal-body">' + (options.bodyHtml || '') + '</div>' +
        '<p class="alert alert--danger modal-error" role="alert" hidden></p>' +
        '<div class="modal-foot"></div>' +
      '</div>';
    var dialog = qs('.modal', backdrop);
    var foot = qs('.modal-foot', backdrop);
    var errorBox = qs('.modal-error', backdrop);
    var closed = false;

    var api = {
      el: dialog,
      body: qs('.modal-body', backdrop),
      close: function () {
        if (closed) return;
        closed = true;
        backdrop.remove();
        if (!qs('.modal-backdrop')) document.body.classList.remove('modal-open');
        if (previousFocus && document.contains(previousFocus) && previousFocus.focus) previousFocus.focus();
        if (options.onClose) options.onClose();
      },
      setError: function (text) { errorBox.textContent = text || ''; errorBox.hidden = !text; if (text) errorBox.scrollIntoView({ block: 'nearest' }); }
    };

    (options.actions || [{ label: 'Close', variant: 'secondary' }]).forEach(function (action) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-' + (action.variant || 'secondary');
      btn.textContent = action.label;
      btn.addEventListener('click', function () {
        if (!action.onClick) { api.close(); return; }
        api.setError('');
        var result = action.onClick(api, btn);
        // onClick may return a promise: show a busy button and surface errors inside the dialog.
        if (result && typeof result.then === 'function') {
          setBusy(btn, true);
          result.then(function (keepOpen) { setBusy(btn, false); if (keepOpen !== false) api.close(); })
            .catch(function (err) { setBusy(btn, false); api.setError(errorMessage(err)); });
        }
      });
      foot.appendChild(btn);
    });

    qs('.modal-close', backdrop).addEventListener('click', api.close);
    backdrop.addEventListener('mousedown', function (e) { if (e.target === backdrop) api.close(); });
    dialog.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); api.close(); return; }
      if (e.key !== 'Tab') return;
      // Keep keyboard focus inside the dialog.
      var focusable = qsa('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', dialog)
        .filter(function (el) { return el.offsetParent !== null; });
      if (!focusable.length) { e.preventDefault(); return; }
      var first = focusable[0], last = focusable[focusable.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    // Pressing Enter inside a dialog form acts like pressing the main (last) button instead of reloading the page.
    api.body.addEventListener('submit', function (e) {
      e.preventDefault();
      var buttons = qsa('.btn', foot);
      if (buttons.length) buttons[buttons.length - 1].click();
    });

    document.body.appendChild(backdrop);
    document.body.classList.add('modal-open');
    var firstField = qs('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])', api.body);
    (firstField || dialog).focus();
    return api;
  }

  /** Yes / no question. Resolves true or false. */
  function confirmDialog(options) {
    return new Promise(function (resolve) {
      var answered = false;
      openModal({
        title: options.title,
        bodyHtml: '<p>' + esc(options.message) + '</p>' + (options.detailHtml || ''),
        actions: [
          { label: options.cancelLabel || 'Cancel', variant: 'secondary' },
          { label: options.confirmLabel || 'Confirm', variant: options.danger ? 'danger' : 'primary',
            onClick: function (m) { answered = true; m.close(); resolve(true); } }
        ],
        onClose: function () { if (!answered) resolve(false); }
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* 3. Sections and navigation                                           */
  /* ------------------------------------------------------------------ */
  /**
   * Other files register what a section does:
   *   CampusUI.registerSection('find', { init: fn(ctx), show: fn(ctx) });
   * init runs once (wire up forms), show runs every time the section opens
   * and whenever data changes while it is open.
   */
  function registerSection(name, definition) { state.sections[name] = definition; }

  function sectionEl(name) { return qs('.page-section[data-section="' + name + '"]'); }
  function context(name) { return { user: state.session.user, role: ROLE, el: sectionEl(name) }; }

  function runShow(name) {
    var def = state.sections[name];
    if (!def || !sectionEl(name)) return;
    try {
      if (!state.initDone[name]) { state.initDone[name] = true; if (def.init) def.init(context(name)); }
      if (def.show) def.show(context(name));
    } catch (err) {
      console.error(err);
      toast('This section could not be displayed: ' + errorMessage(err), 'danger');
    }
  }

  function showSection(name, options) {
    options = options || {};
    var target = sectionEl(name);
    if (!target) { name = defaultSection(); target = sectionEl(name); }
    qsa('.page-section').forEach(function (s) { s.hidden = s !== target; });
    qsa('[data-nav]').forEach(function (link) {
      if (link.getAttribute('data-nav') === name) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    });
    state.current = name;
    var heading = qs('h1', target);
    document.title = (heading ? heading.textContent + ' · ' : '') + Auth.ROLES[ROLE].label + ' · Classroom Management';
    closeMenu();
    runShow(name);
    if (options.focus !== false && heading) { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); window.scrollTo(0, 0); }
    if (window.location.hash !== '#' + name) window.history.replaceState(null, '', '#' + name);
  }
  function defaultSection() {
    var first = qs('.page-section');
    return first ? first.getAttribute('data-section') : null;
  }
  /** Redraw the open section (after data changed). Debounced so several saves cause one redraw. */
  function refresh() {
    window.clearTimeout(state.refreshTimer);
    state.refreshTimer = window.setTimeout(function () {
      if (state.current) runShow(state.current);
      loadNotifications();
    }, 120);
  }

  function closeMenu() {
    var sidebar = document.getElementById('sidebar'), toggle = document.getElementById('menu-toggle');
    if (sidebar) sidebar.classList.remove('is-open');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  }

  function initShell() {
    var user = state.session.user;
    qsa('[data-user-name]').forEach(function (el) { el.textContent = user.name; });
    qsa('[data-user-sub]').forEach(function (el) {
      el.textContent = ROLE === 'student' ? user.loginId + ' · ' + user.department + ' Year ' + user.year
        : ROLE === 'teacher' ? user.loginId + ' · ' + user.department
        : ROLE === 'worker' ? user.skills.join(', ') : 'Admin office';
    });
    qsa('[data-action="logout"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        confirmDialog({ title: 'Log out?', message: 'You will need to log in again to use this page.', confirmLabel: 'Log out' })
          .then(function (yes) { if (yes) Auth.logout(); });
      });
    });
    // Any element with data-goto="section" navigates (dashboard cards, quick links).
    document.addEventListener('click', function (e) {
      var link = e.target.closest ? e.target.closest('[data-goto]') : null;
      if (link) { e.preventDefault(); showSection(link.getAttribute('data-goto')); }
    });
    qsa('[data-nav]').forEach(function (link) {
      link.addEventListener('click', function (e) { e.preventDefault(); showSection(link.getAttribute('data-nav')); });
    });
    var toggle = document.getElementById('menu-toggle'), sidebar = document.getElementById('sidebar');
    if (toggle && sidebar) {
      toggle.addEventListener('click', function () {
        var open = !sidebar.classList.contains('is-open');
        sidebar.classList.toggle('is-open', open);
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    }
    window.addEventListener('hashchange', function () {
      var name = window.location.hash.replace('#', '');
      if (name && name !== state.current && sectionEl(name)) showSection(name);
    });
    updateClock();
    window.setInterval(updateClock, 30000);
  }

  /** "Now: P3 10:15–11:00" text in the top bar. */
  function nowText() {
    var now = U.periodNow();
    if (now.weekend) return 'Weekend · no classes today';
    if (now.current) return 'Now: ' + U.periodLabel(now.current.id);
    if (now.breakLabel) return 'Now: ' + now.breakLabel + (now.next ? ' · next ' + U.periodLabel(now.next.id) : '');
    if (now.next) return 'Classes start at ' + now.next.start;
    return 'Classes are over for today';
  }
  function updateClock() { qsa('[data-period-now]').forEach(function (el) { el.textContent = nowText(); }); }

  /* ------------------------------------------------------------------ */
  /* 4. Notifications                                                     */
  /* ------------------------------------------------------------------ */
  function browserNotificationState() {
    if (!('Notification' in window)) return 'unsupported';
    return window.Notification.permission;      // 'granted' | 'denied' | 'default'
  }
  /**
   * Foreground browser notification. Works only while this page is open.
   * True background push would need a service worker and a push subscription,
   * which are intentionally not part of this 13-file prototype.
   */
  function showBrowserNotification(n) {
    if (browserNotificationState() !== 'granted') return;
    try { new window.Notification(n.title, { body: n.body, tag: n.id }); } catch (e) { /* some mobile browsers only allow this from a service worker */ }
  }
  function requestBrowserNotifications() {
    if (browserNotificationState() === 'unsupported') {
      toast('This browser does not support notifications. In-app notifications still work.', 'warn');
      return Promise.resolve('unsupported');
    }
    return Promise.resolve(window.Notification.requestPermission()).then(function (result) {
      if (result === 'granted') toast('Browser alerts are on while this page is open.', 'success');
      else toast('Browser alerts are blocked. You can still read notifications in the app.', 'warn');
      return result;
    });
  }

  function loadNotifications() {
    if (!state.session) return;
    API.getNotifications(state.session.user).then(function (items) {
      var firstLoad = state.seenNotificationIds === null;
      if (firstLoad) state.seenNotificationIds = {};
      items.forEach(function (n) {
        if (!state.seenNotificationIds[n.id]) {
          state.seenNotificationIds[n.id] = true;
          if (!firstLoad && !n.read) {
            toast(n.title, n.kind === 'critical' ? 'danger' : 'info');
            showBrowserNotification(n);
          }
        }
      });
      state.notifications = items;
      drawNotifications();
    }).catch(function () { /* notifications are not essential: stay quiet */ });
  }

  function drawNotifications() {
    var unread = state.notifications.filter(function (n) { return !n.read; }).length;
    var count = document.getElementById('notif-count');
    var button = document.getElementById('notif-button');
    if (count) { count.textContent = unread; count.hidden = unread === 0; }
    if (button) button.setAttribute('aria-label', 'Notifications, ' + unread + ' unread');
    var panel = document.getElementById('notif-panel');
    if (!panel || panel.hidden) return;
    var permission = browserNotificationState();
    var list = state.notifications.length ? '<ul class="notif-list">' + state.notifications.map(function (n) {
      return '<li class="notif-item' + (n.read ? '' : ' is-unread') + (n.kind === 'critical' ? ' is-critical' : '') + '">' +
        '<p class="notif-title">' + (n.read ? '' : '<span class="sr-only">Unread: </span>') + esc(n.title) + '</p>' +
        '<p class="notif-body">' + esc(n.body) + '</p>' +
        '<p class="notif-meta">' + esc(U.formatDateTime(n.at)) +
          (n.read ? '' : ' · <button type="button" class="link-btn" data-read="' + esc(n.id) + '">Mark as read</button>') + '</p></li>';
    }).join('') + '</ul>' : emptyHtml('No notifications yet', 'Updates about your requests and reports appear here.');
    panel.innerHTML =
      '<div class="notif-head"><h2>Notifications</h2>' +
        '<div class="btn-row">' + (unread ? '<button type="button" class="btn btn-secondary btn-sm" data-read-all>Mark all read</button>' : '') +
        '<button type="button" class="btn btn-ghost btn-sm" data-close-notif aria-label="Close notifications">Close</button></div></div>' +
      (permission === 'default' ? '<p class="notif-hint">Want a browser alert too? <button type="button" class="link-btn" data-enable-browser>Turn on browser alerts</button> (only while this page is open).</p>' : '') +
      list;
  }

  function initNotifications() {
    var button = document.getElementById('notif-button');
    var panel = document.getElementById('notif-panel');
    if (!button || !panel) return;
    function setOpen(open) {
      panel.hidden = !open;
      button.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) { drawNotifications(); panel.setAttribute('tabindex', '-1'); panel.focus(); }
    }
    button.addEventListener('click', function () { setOpen(panel.hidden); });
    panel.addEventListener('keydown', function (e) { if (e.key === 'Escape') { setOpen(false); button.focus(); } });
    panel.addEventListener('click', function (e) {
      var t = e.target;
      if (t.hasAttribute('data-close-notif')) { setOpen(false); button.focus(); }
      else if (t.hasAttribute('data-read-all')) API.markAllNotificationsRead(state.session.user).then(loadNotifications);
      else if (t.hasAttribute('data-read')) API.markNotificationRead(state.session.user, t.getAttribute('data-read')).then(loadNotifications);
      else if (t.hasAttribute('data-enable-browser')) requestBrowserNotifications().then(drawNotifications);
    });
    loadNotifications();
    // Poll so queued "next break" notices appear when their time comes.
    window.setInterval(loadNotifications, 20000);
  }

  /* ------------------------------------------------------------------ */
  /* 5. Accessibility settings panel (every role page)                    */
  /* ------------------------------------------------------------------ */
  function drawAccessibility(container) {
    if (!container) return;
    var prefs = Auth.getPrefs();
    var permission = browserNotificationState();
    var sizeLabels = { normal: 'Normal', large: 'Large', xlarge: 'Extra large' };
    container.innerHTML =
      '<div class="card"><h2 class="card-title">Display</h2>' +
        '<fieldset class="field"><legend>Text size</legend><div class="check-group">' +
          Auth.FONT_SIZES.map(function (size) {
            return '<label class="check"><input type="radio" name="a11y-font" value="' + size + '"' + (prefs.fontSize === size ? ' checked' : '') + '> <span>' + sizeLabels[size] + '</span></label>';
          }).join('') + '</div></fieldset>' +
        '<label class="switch-row"><input type="checkbox" id="a11y-contrast"' + (prefs.highContrast ? ' checked' : '') + '>' +
          '<span><strong>High contrast</strong><br><span class="muted">Black and white with stronger borders.</span></span></label>' +
        '<label class="switch-row"><input type="checkbox" id="a11y-motion"' + (prefs.reducedMotion ? ' checked' : '') + '>' +
          '<span><strong>Reduce motion</strong><br><span class="muted">Turns off transitions and smooth scrolling.</span></span></label>' +
        '<p><button type="button" class="btn btn-secondary" id="a11y-reset">Restore default display settings</button></p>' +
        '<p class="muted">Your choices are saved on this device and used on every page.</p></div>' +
      '<div class="card"><h2 class="card-title">Browser alerts</h2>' +
        '<p>' + ({
          granted: 'Browser alerts are <strong>on</strong>. You get an alert for new notifications while this page is open.',
          denied: 'Browser alerts are <strong>blocked</strong> in your browser settings. In-app notifications still work.',
          'default': 'Browser alerts are <strong>off</strong>.',
          unsupported: 'This browser does not support browser alerts. In-app notifications still work.'
        })[permission] + '</p>' +
        (permission === 'default' ? '<p><button type="button" class="btn btn-primary" id="a11y-notify">Turn on browser alerts</button></p>' : '') +
        '<p class="muted">Alerts only appear while this page is open. Alerts when the page is closed are not part of this prototype.</p></div>' +
      (API.isMock() ? '<div class="card"><h2 class="card-title"><span class="demo-tag">DEMO</span> Sample data</h2>' +
        '<p>All records are sample data stored in this browser. Resetting restores the original rooms, requests and complaints.</p>' +
        '<p><button type="button" class="btn btn-danger" id="a11y-reset-data">Reset demo data</button></p></div>' : '');

    qsa('input[name="a11y-font"]', container).forEach(function (radio) {
      radio.addEventListener('change', function () { Auth.setPrefs({ fontSize: radio.value }); announce('Text size set to ' + sizeLabels[radio.value]); });
    });
    qs('#a11y-contrast', container).addEventListener('change', function (e) {
      Auth.setPrefs({ highContrast: e.target.checked }); announce('High contrast ' + (e.target.checked ? 'on' : 'off'));
    });
    qs('#a11y-motion', container).addEventListener('change', function (e) {
      Auth.setPrefs({ reducedMotion: e.target.checked }); announce('Reduce motion ' + (e.target.checked ? 'on' : 'off'));
    });
    qs('#a11y-reset', container).addEventListener('click', function () {
      Auth.resetPrefs(); drawAccessibility(container); toast('Display settings restored.', 'success');
    });
    var notifyBtn = qs('#a11y-notify', container);
    if (notifyBtn) notifyBtn.addEventListener('click', function () { requestBrowserNotifications().then(function () { drawAccessibility(container); }); });
    var resetData = qs('#a11y-reset-data', container);
    if (resetData) resetData.addEventListener('click', function () {
      confirmDialog({ title: 'Reset demo data?', message: 'All requests, complaints and room changes made in this browser will be replaced by the original sample data.', confirmLabel: 'Reset', danger: true })
        .then(function (yes) { if (yes) return API.resetDemoData().then(function () { toast('Demo data was reset.', 'success'); }); })
        .catch(function (err) { toast(errorMessage(err), 'danger'); });
    });
  }
  registerSection('accessibility', { show: function (ctx) { drawAccessibility(qs('#a11y-panel', ctx.el)); } });

  /* ------------------------------------------------------------------ */
  /* 6. Timetable helpers                                                 */
  /* ------------------------------------------------------------------ */
  /** Weekly grid. mode 'student' shows subject + room, mode 'teacher' also shows the batch. */
  function timetableHtml(entries, mode) {
    var today = new Date().getDay();
    var days = [1, 2, 3, 4, 5];
    var cell = {};
    entries.forEach(function (e) { cell[e.day + '-' + e.period] = e; });
    var html = '<div class="table-wrap" tabindex="0" role="region" aria-label="Weekly timetable, scroll sideways on small screens">' +
      '<table class="table timetable"><caption class="sr-only">Weekly timetable by period</caption><thead><tr><th scope="col">Period</th>' +
      days.map(function (d) { return '<th scope="col"' + (d === today ? ' class="is-today"' : '') + '>' + C.WEEKDAYS[d] + (d === today ? ' <span class="sr-only">(today)</span>' : '') + '</th>'; }).join('') +
      '</tr></thead><tbody>';
    C.DAY_SCHEDULE.forEach(function (slot) {
      if (slot.kind === 'break') {
        html += '<tr class="tt-break"><th scope="row">' + esc(slot.label) + '<span class="tt-time">' + slot.start + '–' + slot.end + '</span></th><td colspan="5">' + esc(slot.label) + '</td></tr>';
        return;
      }
      var p = U.getPeriod(slot.id);
      html += '<tr><th scope="row">' + p.label + '<span class="tt-time">' + p.start + '–' + p.end + '</span></th>';
      days.forEach(function (d) {
        var e = cell[d + '-' + p.id];
        html += '<td' + (d === today ? ' class="is-today"' : '') + '>' + (e
          ? '<span class="tt-subject">' + esc(e.subject) + '</span><span class="tt-room">' + esc(e.roomCode) + '</span>' +
            (mode === 'teacher' ? '<span class="tt-batch">' + esc(e.department + ' Y' + e.year + '-' + e.section) + '</span>' : '')
          : '<span class="muted">Free</span>') + '</td>';
      });
      html += '</tr>';
    });
    return html + '</tbody></table></div>';
  }

  /** The date whose classes should be previewed: today while classes are still running, otherwise the next working day. */
  function previewDay() {
    var now = U.periodNow();
    var today = U.todayStr();
    if (!now.weekend && !now.afterHours) return { date: today, isToday: true };
    return { date: U.workingDay(U.addDays(today, 1), 0), isToday: false };
  }
  /** Find the lesson happening now and the next one, from a list of timetable entries. */
  function nowAndNext(entries) {
    var now = U.periodNow();
    var todayDow = new Date().getDay();
    var todays = entries.filter(function (e) { return e.day === todayDow; }).sort(function (a, b) { return a.period - b.period; });
    var mins = new Date().getHours() * 60 + new Date().getMinutes();
    var current = now.current ? todays.filter(function (e) { return e.period === now.current.id; })[0] || null : null;
    var next = todays.filter(function (e) { return U.toMinutes(U.getPeriod(e.period).start) > mins; })[0] || null;
    var nextDate = U.todayStr();
    if (!next || now.weekend) {
      nextDate = U.workingDay(U.addDays(U.todayStr(), 1), 0);
      var dow = U.weekday(nextDate);
      next = entries.filter(function (e) { return e.day === dow; }).sort(function (a, b) { return a.period - b.period; })[0] || null;
    }
    return { current: current, next: next, nextDate: nextDate, nextIsToday: nextDate === U.todayStr() };
  }
  function dayListHtml(entries, date, mode) {
    var dow = U.weekday(date);
    var byPeriod = {};
    entries.filter(function (e) { return e.day === dow; }).forEach(function (e) { byPeriod[e.period] = e; });
    return '<ol class="day-list">' + C.PERIODS.map(function (p) {
      var e = byPeriod[p.id];
      return '<li class="day-item' + (e ? '' : ' is-free') + '"><span class="day-period">' + p.label + '<span class="tt-time">' + p.start + '–' + p.end + '</span></span>' +
        '<span class="day-what">' + (e ? '<strong>' + esc(e.subject) + '</strong>' + (mode === 'teacher' ? ' · ' + esc(e.department + ' Year ' + e.year + '-' + e.section) : '') : '<span class="muted">Free period</span>') + '</span>' +
        '<span class="day-room">' + (e ? esc(e.roomCode) : '') + '</span></li>';
    }).join('') + '</ol>';
  }
  var DEMO_TIMETABLE_NOTE = '<p class="alert alert--info" role="note"><span class="demo-tag">DEMO</span> This timetable is sample data for demonstration. It is not the official college timetable.</p>';
  var OUT_OF_SCOPE = '<div class="alert alert--warn" role="note"><p><strong>First-year timetables are not part of this system yet.</strong></p>' +
    '<p>This portal currently covers 2nd, 3rd and 4th-year batches. You can still find classrooms and report issues. Please contact your department office for your timetable.</p></div>';
  function inScope(user) { return C.YEARS_IN_SCOPE.indexOf(Number(user.year)) !== -1; }

  /* ------------------------------------------------------------------ */
  /* 7. Role dashboards                                                   */
  /* ------------------------------------------------------------------ */
  function statCard(value, label, goto, tone) {
    return '<a class="stat' + (tone ? ' stat--' + tone : '') + '" href="#' + goto + '" data-goto="' + goto + '">' +
      '<span class="stat-value">' + esc(value) + '</span><span class="stat-label">' + esc(label) + '</span></a>';
  }

  /* ---- Student ---- */
  if (ROLE === 'student') {
    registerSection('dashboard', {
      show: function (ctx) {
        var box = qs('#student-dashboard', ctx.el), user = ctx.user;
        var home = U.homeBuilding(user.department);
        var profile = '<div class="card"><h2 class="card-title">My details</h2><dl class="kv">' +
          '<dt>Name</dt><dd>' + esc(user.name) + '</dd><dt>Register ID</dt><dd>' + esc(user.loginId) + '</dd>' +
          '<dt>Department</dt><dd>' + esc(user.department) + '</dd><dt>Year</dt><dd>' + esc(user.year) + '</dd>' +
          '<dt>Section</dt><dd>' + esc(user.section) + '</dd><dt>Home building</dt><dd>' + esc(U.buildingName(home)) + '</dd></dl></div>';
        if (!inScope(user)) { box.innerHTML = OUT_OF_SCOPE + profile; return; }
        load(box, function () {
          return Promise.all([API.getTimetable(user), API.getIssues({ reporterId: user.id })]);
        }, function (res) {
          var entries = res[0], complaints = res[1];
          var nn = nowAndNext(entries), day = previewDay(), now = U.periodNow();
          var open = complaints.filter(function (c) { return c.status !== 'Finished'; }).length;
          box.innerHTML =
            '<div class="grid grid-2">' +
              '<div class="card card--accent"><h2 class="card-title">Now and next</h2>' +
                '<p class="now-line">' + esc(nowText()) + '</p>' +
                (nn.current ? '<p><span class="label">Current class</span><strong>' + esc(nn.current.subject) + '</strong> in <strong>' + esc(nn.current.roomCode) + '</strong></p>'
                  : '<p><span class="label">Current class</span>' + (now.current ? 'Free period' : 'No class right now') + '</p>') +
                (nn.next ? '<p><span class="label">Next class</span><strong>' + esc(nn.next.subject) + '</strong> in <strong>' + esc(nn.next.roomCode) + '</strong><br>' +
                  '<span class="muted">' + (nn.nextIsToday ? 'Today' : esc(U.formatDate(nn.nextDate))) + ', ' + esc(U.periodLabel(nn.next.period)) + '</span></p>'
                  : '<p><span class="label">Next class</span>Nothing scheduled</p>') +
              '</div>' + profile +
            '</div>' +
            '<div class="card"><div class="card-head"><h2 class="card-title">' + (day.isToday ? 'Today\'s classes' : 'Classes on ' + esc(U.formatDate(day.date))) +
              ' <span class="demo-tag">DEMO</span></h2><a class="btn btn-secondary btn-sm" href="#timetable" data-goto="timetable">Full timetable</a></div>' +
              dayListHtml(entries, day.date, 'student') + '</div>' +
            '<div class="stat-grid">' +
              statCard(open, 'Open complaints', 'complaints') +
              '<a class="stat" href="#find" data-goto="find"><span class="stat-value stat-value--text">Find</span><span class="stat-label">Free classrooms</span></a>' +
              '<a class="stat" href="#report" data-goto="report"><span class="stat-value stat-value--text">Report</span><span class="stat-label">A maintenance issue</span></a>' +
            '</div>';
        });
      }
    });
    registerSection('timetable', {
      show: function (ctx) {
        var box = qs('#student-timetable', ctx.el), user = ctx.user;
        if (!inScope(user)) { box.innerHTML = OUT_OF_SCOPE; return; }
        load(box, function () { return API.getTimetable(user); }, function (entries) {
          box.innerHTML = DEMO_TIMETABLE_NOTE + '<p class="muted">' + esc(U.batchLabel(user)) + '</p>' +
            (entries.length ? timetableHtml(entries, 'student') : emptyHtml('No timetable found', 'There is no sample timetable for your batch.'));
        });
      }
    });
  }

  /* ---- Teacher ---- */
  if (ROLE === 'teacher') {
    registerSection('dashboard', {
      show: function (ctx) {
        var box = qs('#teacher-dashboard', ctx.el), user = ctx.user;
        var home = U.homeBuilding(user.department);
        load(box, function () {
          return Promise.all([
            API.getTeacherSchedule(user.id),
            API.getBookingRequests({ teacherId: user.id }),
            API.getIssues({ building: home, active: true }),
            API.getClassrooms({ building: home, status: 'unavailable' })
          ]);
        }, function (res) {
          var entries = res[0], requests = res[1], issues = res[2], blockedRooms = res[3];
          var day = previewDay(), today = U.todayStr();
          var pending = requests.filter(function (r) { return r.status === 'pending'; });
          var upcoming = requests.filter(function (r) { return r.status === 'approved' && r.date >= today; })
            .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
          var alternatives = requests.filter(function (r) { return r.status === 'declined' && r.alternative && r.alternative.state === 'offered'; });
          var classesThatDay = entries.filter(function (e) { return e.day === U.weekday(day.date); }).length;

          box.innerHTML =
            '<div class="stat-grid">' +
              statCard(classesThatDay, day.isToday ? 'Classes today' : 'Classes next working day', 'dashboard') +
              statCard(pending.length, 'Requests awaiting admin', 'requests', pending.length ? 'warn' : '') +
              statCard(upcoming.length, 'Approved extra classes', 'requests') +
            '</div>' +
            (alternatives.length ? '<div class="alert alert--warn" role="note"><p><strong>' + alternatives.length + ' request' + (alternatives.length > 1 ? 's have' : ' has') +
              ' an alternative suggested by admin.</strong> <a href="#requests" data-goto="requests">Review in My Requests</a></p></div>' : '') +
            '<div class="grid grid-2">' +
              '<div class="card"><h2 class="card-title">' + (day.isToday ? 'Upcoming classes today' : 'Classes on ' + esc(U.formatDate(day.date))) + ' <span class="demo-tag">DEMO</span></h2>' +
                dayListHtml(entries, day.date, 'teacher') +
                (upcoming.length ? '<h3>Approved extra classes</h3><ul class="list">' + upcoming.slice(0, 4).map(function (r) {
                  return '<li class="list-item"><strong>' + esc(r.purpose) + '</strong><br><span class="muted">' + esc(U.formatDate(r.date)) + ' · ' + esc(U.periodsLabel(r.periods)) +
                    ' · Room ' + esc(r.roomCode) + '</span></li>';
                }).join('') + '</ul>' : '') + '</div>' +
              '<div>' +
                '<div class="card"><div class="card-head"><h2 class="card-title">Awaiting admin decision</h2><a class="btn btn-secondary btn-sm" href="#request" data-goto="request">New request</a></div>' +
                  (pending.length ? '<ul class="list">' + pending.map(function (r) {
                    return '<li class="list-item"><strong>' + esc(r.id) + '</strong> ' + bookingStatusBadge(r) + '<br>' + esc(r.purpose) + '<br><span class="muted">' +
                      esc(U.formatDate(r.date)) + ' · ' + esc(U.periodsLabel(r.periods)) + ' · ' + esc(r.department + ' Year ' + r.year + '-' + r.section) + '</span></li>';
                  }).join('') + '</ul>' : emptyHtml('Nothing is waiting', 'New classroom requests appear here until admin decides.')) + '</div>' +
                '<div class="card"><h2 class="card-title">Maintenance notices · ' + esc(U.buildingName(home)) + '</h2>' +
                  (blockedRooms.length ? '<ul class="list">' + blockedRooms.map(function (r) {
                    return '<li class="list-item">' + badge('Unavailable', 'red') + ' <strong>' + esc(r.code) + '</strong> ' + esc(r.name) + '<br><span class="muted">' + esc(r.statusReason) + '</span></li>';
                  }).join('') + '</ul>' : '') +
                  (issues.length ? '<ul class="list">' + issues.slice(0, 5).map(function (i) {
                    return '<li class="list-item"><strong>' + esc(i.locationLabel) + '</strong> · ' + esc(i.category) + '<br>' + priorityBadge(i.priority) + ' ' + issueStatusBadge(i.status) +
                      ' <span class="muted">' + esc(U.formatDateTime(i.createdAt)) + '</span></li>';
                  }).join('') + '</ul>' : (blockedRooms.length ? '' : emptyHtml('No open maintenance issues', 'Your building has no active reports.'))) + '</div>' +
              '</div>' +
            '</div>';
        });
      }
    });
  }

  /* ---- Admin overview ---- */
  if (ROLE === 'admin') {
    registerSection('overview', {
      show: function (ctx) {
        var box = qs('#admin-overview', ctx.el);
        load(box, function () { return API.getOverview(); }, function (o) {
          var c = o.counts;
          var alerts = '';
          o.criticalIssues.forEach(function (i) {
            alerts += '<li class="alert alert--danger"><p><strong>CRITICAL: ' + esc(i.category) + ' at ' + esc(i.locationLabel) + '</strong> (' + esc(i.id) + ', ' + esc(i.status) + ')</p>' +
              '<p>' + esc(i.description) + '</p>' +
              (i.locationType === 'room' ? '<p>' + (i.affectedBookings.length ? '<strong>' + i.affectedBookings.length + ' upcoming approved booking' + (i.affectedBookings.length > 1 ? 's' : '') + '</strong> in this room need a decision.' : 'No upcoming approved bookings in this room.') +
                ' Room is ' + (i.roomStatus === 'unavailable' ? '<strong>blocked</strong>.' : 'still open for use.') + '</p>' : '') +
              '<button type="button" class="btn btn-danger btn-sm" data-open-issue="' + esc(i.id) + '">Review and act</button></li>';
          });
          o.awaitingRoomCheck.forEach(function (i) {
            alerts += '<li class="alert alert--warn"><p><strong>' + esc(i.claimedByName) + ' marked ' + esc(i.id) + ' Finished</strong> (' + esc(i.category) + ' at ' + esc(i.locationLabel) + ').</p>' +
              '<p>Check the room and confirm when it is safe and available again.</p>' +
              '<button type="button" class="btn btn-secondary btn-sm" data-open-issue="' + esc(i.id) + '">Open report</button></li>';
          });
          o.queuedNotices.forEach(function (n) {
            alerts += '<li class="alert alert--info"><p><strong>Campus notice queued for the next break</strong> (' + esc(U.formatDateTime(n.deliverAt)) + ')</p><p>' + esc(n.title) + ': ' + esc(n.body) + '</p></li>';
          });
          box.innerHTML =
            '<p class="muted">Room numbers are for <strong>' + esc(o.slot.label) + '</strong>. ' + c.inClass + ' more rooms have a scheduled class in that period.</p>' +
            '<div class="stat-grid stat-grid--6">' +
              statCard(c.available, 'Available rooms', 'floorplan', 'ok') +
              statCard(c.booked, 'Booked rooms', 'bookings') +
              statCard(c.blocked, 'Blocked rooms', 'classrooms', c.blocked ? 'warn' : '') +
              statCard(c.pendingRequests, 'Pending booking requests', 'bookings', c.pendingRequests ? 'warn' : '') +
              statCard(c.activeIssues, 'Active maintenance reports', 'maintenance') +
              statCard(c.criticalIssues, 'Critical issues', 'maintenance', c.criticalIssues ? 'danger' : '') +
            '</div>' +
            '<div class="grid grid-2">' +
              '<div class="card"><h2 class="card-title">Urgent alerts</h2>' +
                (alerts ? '<ul class="alert-list">' + alerts + '</ul>' : emptyHtml('No urgent alerts', 'Critical issues and finished jobs that need your check appear here.')) + '</div>' +
              '<div class="card"><h2 class="card-title">Recent activity</h2>' +
                (o.activity.length ? '<ol class="activity">' + o.activity.map(function (a) {
                  return '<li><span class="activity-time">' + esc(U.formatDateTime(a.at)) + '</span><span>' + esc(a.text) + '</span></li>';
                }).join('') + '</ol>' : emptyHtml('No activity yet')) + '</div>' +
            '</div>';
          qsa('[data-open-issue]', box).forEach(function (btn) {
            btn.addEventListener('click', function () {
              if (window.CampusMaintenance) window.CampusMaintenance.openIssue(btn.getAttribute('data-open-issue'));
            });
          });
        });
      }
    });
  }

  /* ---- Worker profile (also holds the accessibility settings: the worker page has only four sections) ---- */
  if (ROLE === 'worker') {
    registerSection('profile', {
      show: function (ctx) {
        var box = qs('#worker-profile', ctx.el);
        load(box, function () { return API.getWorker(ctx.user.id); }, function (w) {
          box.innerHTML =
            '<div class="card"><dl class="kv kv--big">' +
              '<dt>Name</dt><dd>' + esc(w.name) + '</dd>' +
              '<dt>Phone</dt><dd>' + esc(w.phone) + '</dd>' +
              '<dt>My skills</dt><dd>' + w.skills.map(function (s) { return '<span class="chip">' + esc(s) + '</span>'; }).join(' ') + '</dd>' +
              '<dt>My buildings</dt><dd>' + w.buildings.map(function (b) { return '<span class="chip">' + esc(U.buildingName(b)) + '</span>'; }).join(' ') + '</dd>' +
              '<dt>Jobs finished</dt><dd>' + w.finishedCount + '</dd></dl>' +
              '<p class="muted">You only see jobs that match your skills and buildings. The admin office can change them. Need help on a job? Call another worker directly.</p></div>' +
            '<h2>Display settings</h2><div id="a11y-panel"></div>' +
            '<p><button type="button" class="btn btn-secondary btn-xl btn-block" data-worker-logout>Log out</button></p>';
          drawAccessibility(qs('#a11y-panel', box));
          qs('[data-worker-logout]', box).addEventListener('click', function () {
            confirmDialog({ title: 'Log out?', message: 'You will need your phone number to log in again.', confirmLabel: 'Log out' })
              .then(function (yes) { if (yes) Auth.logout(); });
          });
        });
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* 8. Public namespace + page start                                     */
  /* ------------------------------------------------------------------ */
  window.CampusUI = {
    role: ROLE,
    user: function () { return state.session ? state.session.user : null; },
    esc: esc, qs: qs, qsa: qsa,
    optionsHtml: optionsHtml, buildingOptions: buildingOptions, floorOptions: floorOptions, periodOptions: periodOptions,
    badge: badge, priorityBadge: priorityBadge, issueStatusBadge: issueStatusBadge, bookingStatusBadge: bookingStatusBadge,
    roomStateBadge: roomStateBadge, facilityChips: facilityChips,
    loadingHtml: loadingHtml, emptyHtml: emptyHtml, errorMessage: errorMessage, load: load,
    readForm: readForm, setFieldError: setFieldError, clearFieldErrors: clearFieldErrors, showFieldErrors: showFieldErrors,
    setFormMessage: setFormMessage, setBusy: setBusy, renderSegmented: renderSegmented,
    announce: announce, toast: toast, openModal: openModal, confirmDialog: confirmDialog,
    registerSection: registerSection, showSection: showSection, refresh: refresh,
    currentSection: function () { return state.current; },
    timetableHtml: timetableHtml
  };

  document.addEventListener('DOMContentLoaded', function () {
    if (document.body.getAttribute('data-page') !== 'app') return;
    // ROLE GUARD: wrong role or not logged in -> login page. (Demo only; FastAPI must enforce roles for real.)
    state.session = Auth.requireRole(ROLE);
    if (!state.session) return;
    document.body.classList.add('is-ready');
    initShell();
    initNotifications();
    API.onDataChange(refresh);
    var wanted = window.location.hash.replace('#', '');
    showSection(sectionEl(wanted) ? wanted : defaultSection(), { focus: false });
  });
})();
