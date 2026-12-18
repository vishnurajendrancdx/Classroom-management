/* ==========================================================================
   js/reservation.js  -  classroom requests
   --------------------------------------------------------------------------
   Sections registered here:
     faculty.html -> "request"   teacher submits requirements (never a room)
     faculty.html -> "requests"  Pending / Approved / Declined
     admin.html   -> "bookings"  admin allocates the final room, declines
                                 with a reason, or suggests an alternative
   Rules shown in the UI and enforced again by the backend (api.js mock):
     - only teachers request rooms, only admin picks the room
     - only APPROVED bookings block a room; pending requests do not
     - no double booking of a room for the same date and period
     - the room must hold the expected strength
   ========================================================================== */
(function () {
  'use strict';

  var API = window.CampusAPI, UI = window.CampusUI;
  var U = API.util, C = API.constants;
  var esc = UI.esc, qs = UI.qs, qsa = UI.qsa;

  /* ------------------------------------------------------------------ */
  /* Shared display helpers                                               */
  /* ------------------------------------------------------------------ */
  function periodsFull(ids) { return ids.map(function (p) { return U.periodLabel(p); }).join(', '); }
  function batchText(b) { return b.department + ' · Year ' + b.year + ' · Section ' + b.section; }
  function roomText(room) {
    return room ? room.code + ' · ' + room.name + ' · ' + U.buildingName(room.building) + ', ' + U.floorName(room.floor) : '';
  }
  function requestFactsHtml(b, forAdmin) {
    return '<dl class="kv">' +
      (forAdmin ? '<dt>Requested by</dt><dd>' + esc(b.teacherName) + '</dd>' : '') +
      '<dt>Date</dt><dd>' + esc(U.formatDate(b.date)) + '</dd>' +
      '<dt>Periods</dt><dd>' + esc(periodsFull(b.periods)) + '</dd>' +
      '<dt>Batch</dt><dd>' + esc(batchText(b)) + (forAdmin ? ' <span class="muted">(home: ' + esc(U.buildingName(U.homeBuilding(b.department))) + ')</span>' : '') + '</dd>' +
      '<dt>Expected strength</dt><dd>' + b.strength + ' students</dd>' +
      '<dt>Facilities needed</dt><dd>' + UI.facilityChips(b.facilities) + '</dd>' +
      (b.notes ? '<dt>Notes</dt><dd>' + esc(b.notes) + '</dd>' : '') +
      '<dt>Submitted</dt><dd>' + esc(U.formatDateTime(b.createdAt)) + '</dd></dl>';
  }
  function periodChecksHtml(name, selected, idPrefix) {
    return C.PERIODS.map(function (p) {
      return '<label class="check"><input type="checkbox" name="' + name + '" value="' + p.id + '" id="' + idPrefix + p.id + '"' +
        (selected.indexOf(p.id) !== -1 ? ' checked' : '') + '> <span><strong>' + p.label + '</strong> ' + p.start + '–' + p.end + '</span></label>';
    }).join('');
  }

  /**
   * Client-side checks for a request before it is sent (the backend repeats them).
   * Returns { fieldName: 'message' } - empty messages mean the field is fine.
   */
  function validateRequest(v) {
    var errors = { date: '', periods: '', department: '', year: '', section: '', strength: '', purpose: '' };
    var today = U.todayStr();
    if (!v.date) errors.date = 'Choose a date.';
    else if (v.date < today) errors.date = 'The date cannot be in the past.';
    else if (U.isWeekend(v.date)) errors.date = 'Classes run Monday to Friday. Choose a working day.';
    var periods = (v.periods || []).map(Number);
    if (!periods.length) errors.periods = 'Choose at least one period.';
    else if (v.date === today) {
      var mins = new Date().getHours() * 60 + new Date().getMinutes();
      var over = periods.filter(function (p) { return U.toMinutes(U.getPeriod(p).end) <= mins; });
      if (over.length) errors.periods = U.periodsLabel(over) + ' ' + (over.length > 1 ? 'are' : 'is') + ' already over today.';
    }
    if (C.DEPARTMENTS.indexOf(v.department) === -1) errors.department = 'Choose a department.';
    if (C.YEARS_IN_SCOPE.indexOf(Number(v.year)) === -1) errors.year = 'Choose year 2, 3 or 4.';
    if (!/^[A-Za-z]$/.test(String(v.section || '').trim())) errors.section = 'Enter one letter, for example A.';
    var n = Number(v.strength);
    if (String(v.strength).trim() === '' || !Number.isInteger(n) || n < 1 || n > 200) errors.strength = 'Enter a whole number between 1 and 200.';
    if (String(v.purpose || '').trim().length < 3) errors.purpose = 'Describe the purpose or subject.';
    return errors;
  }

  /* ------------------------------------------------------------------ */
  /* TEACHER: Request Classroom                                           */
  /* ------------------------------------------------------------------ */
  if (UI.role === 'teacher') {
    UI.registerSection('request', {
      init: function (ctx) {
        var form = qs('#request-form', ctx.el), user = ctx.user;
        qs('#req-periods', form).innerHTML = periodChecksHtml('periods', [], 'req-p');
        qs('#req-facilities', form).innerHTML = C.FACILITIES.map(function (f) {
          return '<label class="check"><input type="checkbox" name="facilities" value="' + f.id + '"> <span>' + esc(f.label) + '</span></label>';
        }).join('');
        qs('#req-department', form).innerHTML = UI.optionsHtml(C.DEPARTMENTS, user.department);
        qs('#req-year', form).innerHTML = UI.optionsHtml(C.YEARS_IN_SCOPE.map(function (y) { return { value: y, label: 'Year ' + y }; }), 2);
        var dateInput = qs('#req-date', form);
        dateInput.min = U.todayStr();
        dateInput.value = U.workingDay(U.addDays(U.todayStr(), 1), 0);

        var hintTimer = null;
        form.addEventListener('change', function () {
          window.clearTimeout(hintTimer);
          hintTimer = window.setTimeout(function () { drawAvailabilityHint(form); }, 200);
        });
        form.addEventListener('reset', function () {
          window.setTimeout(function () {
            dateInput.value = U.workingDay(U.addDays(U.todayStr(), 1), 0);
            qs('#req-department', form).value = user.department;
            UI.clearFieldErrors(form); UI.setFormMessage(form, ''); drawAvailabilityHint(form);
          }, 0);
        });
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          submitRequest(form, user);
        });
      }
    });
  }

  /** Friendly hint only: how many rooms look free right now. Admin still decides. */
  function drawAvailabilityHint(form) {
    var box = qs('#req-availability', form), v = UI.readForm(form);
    var periods = (v.periods || []).map(Number);
    if (!v.date || !periods.length || U.isWeekend(v.date) || v.date < U.todayStr()) { box.hidden = true; return; }
    API.getRoomMatches({ date: v.date, periods: periods, strength: Number(v.strength) || 65, facilities: v.facilities || [], department: v.department })
      .then(function (matches) {
        var suitable = matches.filter(function (m) { return m.suitable; });
        var home = suitable.filter(function (m) { return m.homeBuilding; }).length;
        box.hidden = false;
        box.className = 'alert alert--' + (suitable.length ? 'info' : 'warn');
        box.textContent = suitable.length
          ? 'Right now ' + suitable.length + ' room' + (suitable.length > 1 ? 's match' : ' matches') + ' these periods (' + home + ' in the home building). Admin makes the final choice.'
          : 'No room currently matches all of this for the chosen periods. You can still submit; admin may suggest another room or period.';
      }).catch(function () { box.hidden = true; });
  }

  function submitRequest(form, user) {
    var v = UI.readForm(form);
    UI.setFormMessage(form, '');
    if (UI.showFieldErrors(form, validateRequest(v))) {
      UI.setFormMessage(form, 'Please correct the highlighted fields.', 'danger');
      return;
    }
    var periods = v.periods.map(Number);
    var button = qs('#req-submit', form);
    UI.setBusy(button, true, 'Checking…');

    // Period conflict checks on the teacher's own side: existing requests and own timetable.
    Promise.all([API.getBookingRequests({ teacherId: user.id }), API.getTeacherSchedule(user.id)]).then(function (res) {
      var mine = res[0].filter(function (b) {
        return b.date === v.date && (b.status === 'pending' || b.status === 'approved') && b.periods.some(function (p) { return periods.indexOf(p) !== -1; });
      })[0];
      if (mine) {
        UI.setFieldError(form, 'periods', 'You already have request ' + mine.id + ' (' + mine.status + ') for ' + U.periodsLabel(mine.periods) + ' on this date.');
        throw { handled: true };
      }
      var dow = U.weekday(v.date);
      var teaching = res[1].filter(function (e) { return e.day === dow && periods.indexOf(e.period) !== -1; });
      if (!teaching.length) return true;
      return UI.confirmDialog({
        title: 'You have a scheduled class then',
        message: 'Your timetable already has: ' + teaching.map(function (e) { return 'P' + e.period + ' ' + e.subject + ' (' + e.roomCode + ')'; }).join('; ') + '. Send the request anyway?',
        confirmLabel: 'Send anyway'
      });
    }).then(function (go) {
      if (!go) throw { handled: true };
      return API.createBookingRequest({
        teacherId: user.id, date: v.date, periods: periods, department: v.department, year: Number(v.year), section: v.section,
        strength: Number(v.strength), purpose: v.purpose, facilities: v.facilities || [], notes: v.notes
      });
    }).then(function (booking) {
      UI.setBusy(button, false);
      form.reset();
      window.setTimeout(function () {
        UI.setFormMessage(form, 'Request <strong>' + esc(booking.id) + '</strong> was sent. Status: <strong>Pending</strong>. Admin will allocate a room. ' +
          '<a href="#requests" data-goto="requests">Open My Requests</a>', 'success');
      }, 10);
      UI.toast('Request ' + booking.id + ' sent. Status: Pending.', 'success');
    }).catch(function (err) {
      UI.setBusy(button, false);
      if (err && err.handled) return;
      UI.setFormMessage(form, esc(UI.errorMessage(err)), 'danger');
    });
  }

  /* ------------------------------------------------------------------ */
  /* TEACHER: My Requests                                                 */
  /* ------------------------------------------------------------------ */
  var teacherTab = 'pending';

  if (UI.role === 'teacher') {
    UI.registerSection('requests', { show: function (ctx) { drawMyRequests(ctx); } });
  }

  function drawMyRequests(ctx) {
    var list = qs('#my-requests', ctx.el), tabs = qs('#my-requests-tabs', ctx.el);
    UI.load(list, function () { return API.getBookingRequests({ teacherId: ctx.user.id }); }, function (all) {
      var groups = {
        pending: all.filter(function (b) { return b.status === 'pending'; }),
        approved: all.filter(function (b) { return b.status === 'approved'; }),
        declined: all.filter(function (b) { return b.status === 'declined' || b.status === 'cancelled'; })
      };
      UI.renderSegmented(tabs, [
        { value: 'pending', label: 'Pending', count: groups.pending.length },
        { value: 'approved', label: 'Approved', count: groups.approved.length },
        { value: 'declined', label: 'Declined', count: groups.declined.length }
      ], teacherTab, function (v) { teacherTab = v; drawMyRequests(ctx); });

      var items = groups[teacherTab];
      if (!items.length) {
        list.innerHTML = UI.emptyHtml({ pending: 'No pending requests', approved: 'No approved requests yet', declined: 'No declined requests' }[teacherTab],
          teacherTab === 'pending' ? 'Use Request Classroom to ask for a room.' : '');
        return;
      }
      list.innerHTML = '<ul class="card-list">' + items.map(function (b) {
        var extra = '';
        if (b.status === 'pending') {
          extra = '<p class="alert alert--info">Waiting for admin. The room is chosen by admin based on availability, capacity and facilities.</p>' +
            '<div class="btn-row"><button type="button" class="btn btn-secondary btn-sm" data-withdraw="' + esc(b.id) + '">Withdraw request</button></div>';
        } else if (b.status === 'approved') {
          extra = '<div class="alert alert--success"><p><strong>Allocated room:</strong> ' + esc(roomText(b.room)) + '</p><p><strong>Periods:</strong> ' + esc(periodsFull(b.periods)) + ' on ' + esc(U.formatDate(b.date)) + '</p>' +
            (b.decisionReason ? '<p><strong>Admin note:</strong> ' + esc(b.decisionReason) + '</p>' : '') + '</div>';
        } else {
          extra = '<div class="alert alert--danger"><p><strong>' + (b.status === 'cancelled' ? 'Cancelled' : 'Admin\'s reason') + ':</strong> ' + esc(b.decisionReason) + '</p></div>';
          var alt = b.alternative;
          if (alt) {
            extra += '<div class="alert alert--warn"><p><strong>Alternative suggested by admin</strong></p>' +
              '<p>Room <strong>' + esc(alt.roomCode) + '</strong> on <strong>' + esc(U.formatDate(alt.date)) + '</strong>, ' + esc(periodsFull(alt.periods)) + '</p>' +
              (alt.note ? '<p>' + esc(alt.note) + '</p>' : '') +
              (alt.state === 'offered'
                ? '<div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-accept-alt="' + esc(b.id) + '">Accept alternative</button>' +
                  '<button type="button" class="btn btn-secondary btn-sm" data-reject-alt="' + esc(b.id) + '">No, thank you</button></div>'
                : '<p class="muted">You did not take this alternative.</p>') + '</div>';
          }
        }
        return '<li class="card"><div class="card-head"><h2 class="card-title">' + esc(b.purpose) + '</h2>' + UI.bookingStatusBadge(b) + '</div>' +
          '<p class="muted">' + esc(b.id) + (b.decidedAt ? ' · decided ' + esc(U.formatDateTime(b.decidedAt)) : '') + '</p>' + requestFactsHtml(b, false) + extra + '</li>';
      }).join('') + '</ul>';

      qsa('[data-withdraw]', list).forEach(function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-withdraw');
          UI.confirmDialog({ title: 'Withdraw request ' + id + '?', message: 'Admin will no longer allocate a room for it.', confirmLabel: 'Withdraw', danger: true })
            .then(function (yes) { if (yes) return API.updateBookingRequest(id, { action: 'cancel', byTeacher: true }).then(function () { teacherTab = 'declined'; UI.toast('Request ' + id + ' withdrawn.', 'success'); }); })
            .catch(function (err) { UI.toast(UI.errorMessage(err), 'danger'); });
        });
      });
      qsa('[data-accept-alt]', list).forEach(function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-accept-alt');
          UI.setBusy(btn, true);
          API.updateBookingRequest(id, { action: 'accept_alternative' }).then(function (b) {
            teacherTab = 'approved';
            UI.toast('Alternative accepted. ' + b.roomCode + ' is booked for you.', 'success');
          }).catch(function (err) { UI.setBusy(btn, false); UI.toast(UI.errorMessage(err), 'danger'); });
        });
      });
      qsa('[data-reject-alt]', list).forEach(function (btn) {
        btn.addEventListener('click', function () {
          API.updateBookingRequest(btn.getAttribute('data-reject-alt'), { action: 'reject_alternative' })
            .then(function () { UI.toast('Noted. The request stays declined.', 'info'); })
            .catch(function (err) { UI.toast(UI.errorMessage(err), 'danger'); });
        });
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* ADMIN: Booking Requests                                              */
  /* ------------------------------------------------------------------ */
  var adminTab = 'pending';

  if (UI.role === 'admin') {
    UI.registerSection('bookings', { show: function (ctx) { drawAdminBookings(ctx); } });
  }

  function matchCriteria(b) {
    return { date: b.date, periods: b.periods, strength: b.strength, facilities: b.facilities, department: b.department, excludeBookingId: b.id };
  }

  function drawAdminBookings(ctx) {
    var list = qs('#bookings-list', ctx.el), tabs = qs('#bookings-tabs', ctx.el);
    UI.load(list, function () {
      return API.getBookingRequests({}).then(function (all) {
        var pending = all.filter(function (b) { return b.status === 'pending'; });
        // Suggested rooms for every pending request (one call each; the backend does the conflict checks).
        return Promise.all(pending.map(function (b) { return API.getRoomMatches(matchCriteria(b)); })).then(function (matches) {
          var byId = {};
          pending.forEach(function (b, i) { byId[b.id] = matches[i]; });
          return { all: all, matches: byId };
        });
      });
    }, function (data) {
      var today = U.todayStr();
      var groups = {
        pending: data.all.filter(function (b) { return b.status === 'pending'; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; }),
        approved: data.all.filter(function (b) { return b.status === 'approved'; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; }),
        closed: data.all.filter(function (b) { return b.status === 'declined' || b.status === 'cancelled'; })
      };
      UI.renderSegmented(tabs, [
        { value: 'pending', label: 'Pending', count: groups.pending.length },
        { value: 'approved', label: 'Approved', count: groups.approved.length },
        { value: 'closed', label: 'Declined / cancelled', count: groups.closed.length }
      ], adminTab, function (v) { adminTab = v; drawAdminBookings(ctx); });

      var items = groups[adminTab];
      if (!items.length) {
        list.innerHTML = UI.emptyHtml({ pending: 'No pending requests', approved: 'No approved bookings', closed: 'Nothing declined or cancelled' }[adminTab],
          adminTab === 'pending' ? 'New teacher requests appear here.' : '');
        return;
      }
      list.innerHTML = (adminTab === 'pending' ? '<p class="alert alert--info" role="note">Pending requests do not block any room. A room is only blocked once you approve.</p>' : '') +
        '<ul class="card-list">' + items.map(function (b) {
          var body = '';
          if (b.status === 'pending') {
            var suitable = (data.matches[b.id] || []).filter(function (m) { return m.suitable; });
            var homeCount = suitable.filter(function (m) { return m.homeBuilding; }).length;
            body = '<h3>Suggested matching rooms</h3>' + (suitable.length
              ? '<ul class="suggest-list">' + suitable.slice(0, 4).map(function (m) {
                  return '<li><strong>' + esc(m.room.code) + '</strong> ' + esc(m.room.name) + ' · ' + m.room.capacity + ' seats · ' +
                    (m.homeBuilding ? UI.badge('Home building', 'green') : UI.badge('Other building', 'amber')) + '</li>';
                }).join('') + '</ul>' +
                (homeCount === 0 ? '<p class="alert alert--warn">No suitable room is free in the home building. A room in the other building can be considered.</p>' : '')
              : '<p class="alert alert--warn">No room is free with enough seats and all requested facilities. Open "Allocate a room" to see every room, or suggest an alternative.</p>') +
              '<div class="btn-row"><button type="button" class="btn btn-primary" data-allocate="' + esc(b.id) + '">Allocate a room</button>' +
              '<button type="button" class="btn btn-secondary" data-suggest="' + esc(b.id) + '">Suggest alternative</button>' +
              '<button type="button" class="btn btn-danger" data-decline="' + esc(b.id) + '">Decline</button></div>';
          } else if (b.status === 'approved') {
            body = '<div class="alert alert--success"><p><strong>Allocated room:</strong> ' + esc(roomText(b.room)) + '</p></div>' +
              (b.date >= today ? '<div class="btn-row"><button type="button" class="btn btn-secondary btn-sm" data-reassign="' + esc(b.id) + '">Move to another room</button>' +
                '<button type="button" class="btn btn-secondary btn-sm" data-plan="' + esc(b.id) + '">View on floor plan</button>' +
                '<button type="button" class="btn btn-danger btn-sm" data-cancel="' + esc(b.id) + '">Cancel booking</button></div>' : '<p class="muted">This booking is in the past.</p>');
          } else {
            body = '<div class="alert alert--danger"><p><strong>Reason:</strong> ' + esc(b.decisionReason) + '</p></div>' +
              (b.alternative ? '<p>Alternative suggested: <strong>' + esc(b.alternative.roomCode) + '</strong> on ' + esc(U.formatDate(b.alternative.date)) + ', ' + esc(U.periodsLabel(b.alternative.periods)) +
                ' · ' + ({ offered: 'waiting for the teacher', accepted: 'accepted', dismissed: 'not taken by the teacher' })[b.alternative.state] + '</p>' : '');
          }
          return '<li class="card"><div class="card-head"><h2 class="card-title">' + esc(b.purpose) + '</h2>' + UI.bookingStatusBadge(b) + '</div>' +
            '<p class="muted">' + esc(b.id) + '</p>' + requestFactsHtml(b, true) + body + '</li>';
        }).join('') + '</ul>';

      var find = function (id) { return data.all.filter(function (b) { return b.id === id; })[0]; };
      qsa('[data-allocate]', list).forEach(function (btn) { btn.addEventListener('click', function () { openAllocation(find(btn.getAttribute('data-allocate')), 'approve'); }); });
      qsa('[data-reassign]', list).forEach(function (btn) { btn.addEventListener('click', function () { openAllocation(find(btn.getAttribute('data-reassign')), 'reassign'); }); });
      qsa('[data-decline]', list).forEach(function (btn) { btn.addEventListener('click', function () { openDecline(find(btn.getAttribute('data-decline'))); }); });
      qsa('[data-suggest]', list).forEach(function (btn) { btn.addEventListener('click', function () { openSuggest(find(btn.getAttribute('data-suggest'))); }); });
      qsa('[data-cancel]', list).forEach(function (btn) { btn.addEventListener('click', function () { openCancel(find(btn.getAttribute('data-cancel'))); }); });
      qsa('[data-plan]', list).forEach(function (btn) {
        btn.addEventListener('click', function () { var b = find(btn.getAttribute('data-plan')); window.CampusClassrooms.showOnPlan(b.roomCode, b.date, b.periods[0]); });
      });
    });
  }

  /**
   * Admin picks the final room. mode 'approve' for a pending request,
   * mode 'reassign' to move an approved booking (for example after a critical issue).
   */
  function openAllocation(booking, mode, presetReason) {
    var isMove = mode === 'reassign';
    var modal = UI.openModal({
      title: (isMove ? 'Move booking ' : 'Allocate a room for ') + booking.id,
      size: 'lg',
      bodyHtml: '<form novalidate><p><strong>' + esc(booking.purpose) + '</strong> · ' + esc(booking.teacherName) + '<br>' +
        esc(U.formatDate(booking.date)) + ' · ' + esc(periodsFull(booking.periods)) + ' · ' + esc(batchText(booking)) + ' · ' + booking.strength + ' students</p>' +
        '<p>Facilities needed: ' + (booking.facilities.length ? esc(booking.facilities.map(U.facilityLabel).join(', ')) : 'none') +
        (isMove ? ' · currently in <strong>' + esc(booking.roomCode) + '</strong>' : '') + '</p>' +
        '<fieldset class="field"><legend>Choose the room</legend><div data-rooms>' + UI.loadingHtml('Checking every room for conflicts…') + '</div>' +
        '<p class="error" data-error-for="roomCode" hidden></p></fieldset>' +
        '<div class="field"><label for="alloc-note">' + (isMove ? 'Reason for the move (sent to the teacher and the batch)' : 'Note for the teacher (optional)') + '</label>' +
        '<input id="alloc-note" name="note" type="text" maxlength="160" value="' + esc(presetReason || '') + '"><p class="error" data-error-for="note" hidden></p></div></form>',
      actions: [
        { label: 'Cancel', variant: 'secondary' },
        { label: isMove ? 'Move booking' : 'Approve and allocate', variant: 'primary', onClick: function (m) {
          var form = qs('form', m.body), v = UI.readForm(form);
          var errors = { roomCode: v.roomCode ? '' : 'Choose a room.', note: isMove && String(v.note).trim().length < 3 ? 'Give a short reason for the move.' : '' };
          if (UI.showFieldErrors(form, errors)) { if (errors.roomCode) m.setError('Choose a room from the list.'); return; }
          var chosen = qs('input[name="roomCode"]:checked', form);
          var missing = chosen.getAttribute('data-missing');
          var proceed = missing && !isMove
            ? UI.confirmDialog({ title: 'Facilities missing', message: v.roomCode + ' does not have: ' + missing + '. Approve anyway?', confirmLabel: 'Approve anyway' })
            : Promise.resolve(true);
          return proceed.then(function (yes) {
            if (!yes) return false;                       // keep the dialog open
            var payload = isMove ? { action: 'reassign', roomCode: v.roomCode, reason: v.note }
              : { action: 'approve', roomCode: v.roomCode, note: v.note, allowMissingFacilities: !!missing };
            return API.updateBookingRequest(booking.id, payload).then(function (b) {
              UI.toast(isMove ? booking.id + ' moved to ' + b.roomCode + '. Teacher and batch were notified.' : booking.id + ' approved: ' + b.roomCode + ' allocated.', 'success');
            });
          });
        } }
      ]
    });

    API.getRoomMatches(matchCriteria(booking)).then(function (matches) {
      var host = qs('[data-rooms]', modal.body);
      if (!host) return;
      var anyHome = matches.some(function (m) { return m.suitable && m.homeBuilding; });
      host.innerHTML = (anyHome ? '' : '<p class="alert alert--warn">No fully suitable room is free in the home building (' + esc(U.buildingName(U.homeBuilding(booking.department))) + '). Rooms in the other building are listed too.</p>') +
        '<ul class="room-options">' + matches.filter(function (m) { return !(isMove && m.room.code === booking.roomCode); }).map(function (m) {
          var room = m.room, blocked = !m.free || !m.capacityOk;
          var notes = [];
          if (!m.free) notes.push('<span class="text-danger">Not free: ' + esc(m.conflicts.map(function (c) { return 'P' + c.period + ' ' + c.detail; }).join('; ')) + '</span>');
          else notes.push('Free in ' + esc(U.periodsLabel(booking.periods)));
          if (!m.capacityOk) notes.push('<span class="text-danger">Too small (' + room.capacity + ' seats for ' + booking.strength + ')</span>');
          else notes.push(esc(window.CampusClassrooms.capacityText(room)));
          if (m.missingFacilities.length) notes.push('<span class="text-warn">Missing: ' + esc(m.missingFacilities.map(U.facilityLabel).join(', ')) + '</span>');
          if (m.activeIssues.length) notes.push('<span class="text-warn">' + m.activeIssues.length + ' open maintenance report' + (m.activeIssues.length > 1 ? 's' : '') + ' (' + esc(m.activeIssues.map(function (i) { return i.category + ', ' + i.priority; }).join('; ')) + ')</span>');
          return '<li><label class="room-option' + (blocked ? ' is-disabled' : '') + '"><input type="radio" name="roomCode" value="' + esc(room.code) + '"' + (blocked ? ' disabled' : '') +
            ' data-missing="' + esc(m.missingFacilities.map(U.facilityLabel).join(', ')) + '">' +
            '<span class="room-option-main"><strong>' + esc(room.code) + '</strong> ' + esc(room.name) + ' ' +
              (m.homeBuilding ? UI.badge('Home building', 'green') : UI.badge('Other building', 'amber')) + (m.suitable ? ' ' + UI.badge('Good match', 'blue') : '') +
              '<br><span class="muted">' + esc(U.buildingName(room.building)) + ', ' + esc(U.floorName(room.floor)) + '</span><br>' + notes.join(' · ') + '</span></label></li>';
        }).join('') + '</ul>';
    }).catch(function (err) { modal.setError(UI.errorMessage(err)); });
  }

  function openDecline(booking) {
    UI.openModal({
      title: 'Decline request ' + booking.id,
      bodyHtml: '<form novalidate><p>' + esc(booking.purpose) + ' · ' + esc(booking.teacherName) + ' · ' + esc(U.formatDate(booking.date)) + ', ' + esc(U.periodsLabel(booking.periods)) + '</p>' +
        '<div class="field"><label for="decline-reason">Reason (required, shown to the teacher)</label>' +
        '<textarea id="decline-reason" name="reason" rows="3" maxlength="300" required></textarea><p class="error" data-error-for="reason" hidden></p></div></form>',
      actions: [
        { label: 'Cancel', variant: 'secondary' },
        { label: 'Decline request', variant: 'danger', onClick: function (m) {
          var form = qs('form', m.body), v = UI.readForm(form);
          if (UI.showFieldErrors(form, { reason: v.reason.trim().length < 3 ? 'A reason is required to decline.' : '' })) return;
          return API.updateBookingRequest(booking.id, { action: 'decline', reason: v.reason })
            .then(function () { UI.toast(booking.id + ' declined. The teacher was notified.', 'success'); });
        } }
      ]
    });
  }

  function openSuggest(booking) {
    var modal = UI.openModal({
      title: 'Suggest an alternative for ' + booking.id,
      size: 'lg',
      bodyHtml: '<form novalidate><p>The request is declined as asked, and the teacher can accept this alternative room or period instead.</p>' +
        '<div class="field"><label for="sug-reason">Why the request cannot be approved as asked (required)</label>' +
          '<textarea id="sug-reason" name="reason" rows="2" maxlength="300" required></textarea><p class="error" data-error-for="reason" hidden></p></div>' +
        '<div class="field"><label for="sug-date">Alternative date</label><input id="sug-date" name="date" type="date" min="' + U.todayStr() + '" value="' + esc(booking.date) + '" required>' +
          '<p class="error" data-error-for="date" hidden></p></div>' +
        '<fieldset class="field"><legend>Alternative periods</legend><div class="check-group">' + periodChecksHtml('periods', booking.periods, 'sug-p') + '</div>' +
          '<p class="error" data-error-for="periods" hidden></p></fieldset>' +
        '<div class="field"><label for="sug-room">Alternative room (free and large enough for ' + booking.strength + ')</label><select id="sug-room" name="roomCode"></select>' +
          '<p class="hint" data-room-hint></p><p class="error" data-error-for="roomCode" hidden></p></div>' +
        '<div class="field"><label for="sug-note">Note for the teacher (optional)</label><input id="sug-note" name="note" type="text" maxlength="160"></div></form>',
      actions: [
        { label: 'Cancel', variant: 'secondary' },
        { label: 'Send alternative', variant: 'primary', onClick: function (m) {
          var form = qs('form', m.body), v = UI.readForm(form);
          var errors = {
            reason: v.reason.trim().length < 3 ? 'A reason is required.' : '',
            date: !v.date ? 'Choose a date.' : v.date < U.todayStr() ? 'The date cannot be in the past.' : U.isWeekend(v.date) ? 'Choose a working day.' : '',
            periods: (v.periods || []).length ? '' : 'Choose at least one period.',
            roomCode: v.roomCode ? '' : 'Choose a room. If none is listed, change the date or periods.'
          };
          if (UI.showFieldErrors(form, errors)) return;
          return API.updateBookingRequest(booking.id, { action: 'suggest', reason: v.reason, roomCode: v.roomCode, date: v.date, periods: v.periods.map(Number), note: v.note })
            .then(function () { UI.toast('Alternative sent to ' + booking.teacherName + '.', 'success'); });
        } }
      ]
    });
    var form = qs('form', modal.body);
    function loadRooms() {
      var v = UI.readForm(form), select = qs('#sug-room', form), hint = qs('[data-room-hint]', form);
      var periods = (v.periods || []).map(Number);
      if (!v.date || !periods.length) { select.innerHTML = ''; hint.textContent = 'Choose a date and at least one period to list free rooms.'; return; }
      hint.textContent = 'Checking rooms…';
      API.getRoomMatches({ date: v.date, periods: periods, strength: booking.strength, facilities: booking.facilities, department: booking.department, excludeBookingId: booking.id })
        .then(function (matches) {
          var free = matches.filter(function (m) { return m.free && m.capacityOk; });
          select.innerHTML = UI.optionsHtml(free.map(function (m) {
            return { value: m.room.code, label: m.room.code + ' · ' + m.room.name + ' · ' + m.room.capacity + ' seats' + (m.homeBuilding ? '' : ' · other building') +
              (m.missingFacilities.length ? ' · missing ' + m.missingFacilities.map(U.facilityLabel).join(', ') : '') };
          }), '', free.length ? 'Choose a room' : 'No free room');
          hint.textContent = free.length + ' room' + (free.length === 1 ? ' is' : 's are') + ' free for ' + U.formatDate(v.date) + ', ' + U.periodsLabel(periods) + '.';
        }).catch(function (err) { hint.textContent = UI.errorMessage(err); });
    }
    qs('#sug-date', form).addEventListener('change', loadRooms);
    qsa('input[name="periods"]', form).forEach(function (box) { box.addEventListener('change', loadRooms); });
    loadRooms();
  }

  /** Cancel an approved booking (admin). The teacher and the student batch are notified by the backend. */
  function openCancel(booking, presetReason) {
    UI.openModal({
      title: 'Cancel booking ' + booking.id,
      bodyHtml: '<form novalidate><p>' + esc(booking.purpose) + ' · ' + esc(booking.teacherName) + '<br>' + esc(booking.roomCode || '') + ' · ' + esc(U.formatDate(booking.date)) + ', ' + esc(U.periodsLabel(booking.periods)) + '</p>' +
        '<p class="alert alert--info">A notice goes to ' + esc(booking.teacherName) + ' and to ' + esc(batchText(booking)) + ' only.</p>' +
        '<div class="field"><label for="cancel-reason">Reason (required)</label><textarea id="cancel-reason" name="reason" rows="3" maxlength="300" required>' + esc(presetReason || '') + '</textarea>' +
        '<p class="error" data-error-for="reason" hidden></p></div></form>',
      actions: [
        { label: 'Keep booking', variant: 'secondary' },
        { label: 'Cancel booking', variant: 'danger', onClick: function (m) {
          var form = qs('form', m.body), v = UI.readForm(form);
          if (UI.showFieldErrors(form, { reason: v.reason.trim().length < 3 ? 'A reason is required.' : '' })) return;
          return API.updateBookingRequest(booking.id, { action: 'cancel', reason: v.reason })
            .then(function () { UI.toast(booking.id + ' cancelled. Teacher and batch were notified.', 'success'); });
        } }
      ]
    });
  }

  window.CampusReservations = {
    validateRequest: validateRequest,
    openAllocation: openAllocation,
    openCancel: openCancel,
    periodsFull: periodsFull,
    batchText: batchText
  };
})();
