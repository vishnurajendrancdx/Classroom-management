/* ==========================================================================
   js/classroom.js  -  rooms: availability search, admin floor plan,
                       room inspection sketch and room management
   --------------------------------------------------------------------------
   Sections registered here:
     student.html  -> "find"        (view only: students cannot book rooms)
     admin.html    -> "floorplan"   (rough black-and-white 2D sketch)
     admin.html    -> "classrooms"  (list, search, add, edit)
   All data comes from CampusAPI. Nothing here talks to fetch or localStorage.
   ========================================================================== */
(function () {
  'use strict';

  var API = window.CampusAPI, UI = window.CampusUI;
  var U = API.util, C = API.constants;
  var esc = UI.esc, qs = UI.qs, qsa = UI.qsa;

  /* ------------------------------------------------------------------ */
  /* Shared helpers                                                       */
  /* ------------------------------------------------------------------ */
  /** A sensible date + period to look at first: now, the next period, or the next working day's first period. */
  function defaultSlot() {
    var now = U.periodNow();
    var period = now.current || now.next;
    if (period) return { date: U.todayStr(), period: period.id };
    return { date: U.workingDay(U.addDays(U.todayStr(), 1), 0), period: 1 };
  }
  function capacityText(room) {
    return room.capacity + ' seats' + (room.capacityIsDemo ? ' (demo value)' : '');
  }
  function roomTypeLabel(room) { return C.ROOM_TYPES[room.type] || 'Room'; }
  function issueSummaryHtml(issues) {
    if (!issues.length) return '';
    return '<ul class="restriction-list">' + issues.map(function (i) {
      return '<li><strong>' + esc(i.category) + '</strong> · ' + esc(i.status) + ' · ' + esc(i.priority) + ' priority <span class="muted">(' + esc(i.id) + ')</span></li>';
    }).join('') + '</ul>';
  }

  /* ------------------------------------------------------------------ */
  /* STUDENT: Find Classrooms (view only)                                 */
  /* ------------------------------------------------------------------ */
  if (UI.role === 'student') {
    UI.registerSection('find', {
      init: function (ctx) {
        var form = qs('#find-form', ctx.el);
        var slot = defaultSlot();
        qs('#find-building', form).innerHTML = UI.optionsHtml(UI.buildingOptions(), U.homeBuilding(ctx.user.department), 'Both buildings');
        qs('#find-floor', form).innerHTML = UI.optionsHtml(UI.floorOptions(), '', 'All floors');
        qs('#find-period', form).innerHTML = UI.optionsHtml(UI.periodOptions(), slot.period);
        qs('#find-date', form).value = slot.date;
        qs('#find-date', form).min = U.todayStr();
        form.addEventListener('submit', function (e) { e.preventDefault(); });
        form.addEventListener('change', function () { drawFind(ctx.el); });
        qs('#find-search', form).addEventListener('input', function () { drawFind(ctx.el); });
        qs('#find-reset', form).addEventListener('click', function () {
          var s = defaultSlot();
          qs('#find-building', form).value = U.homeBuilding(ctx.user.department);
          qs('#find-floor', form).value = ''; qs('#find-state', form).value = ''; qs('#find-search', form).value = '';
          qs('#find-date', form).value = s.date; qs('#find-period', form).value = s.period;
          drawFind(ctx.el);
        });
      },
      show: function (ctx) { drawFind(ctx.el); }
    });
  }

  function drawFind(sectionEl) {
    var form = qs('#find-form', sectionEl), results = qs('#find-results', sectionEl), summary = qs('#find-summary', sectionEl);
    var f = UI.readForm(form);
    if (!f.date) { results.innerHTML = UI.emptyHtml('Choose a date', 'Pick a date to see which rooms are free.'); summary.textContent = ''; return; }
    UI.load(results, function () {
      return API.getAvailability({ date: f.date, period: f.period, building: f.building, floor: f.floor, search: f.search });
    }, function (rows) {
      var free = rows.filter(function (r) { return r.state === 'available'; }).length;
      var shown = f.state ? rows.filter(function (r) { return f.state === 'available' ? r.state === 'available' : r.state !== 'available'; }) : rows;
      summary.textContent = free + ' of ' + rows.length + ' rooms are available on ' + U.formatDate(f.date) + ', ' + U.periodLabel(f.period) +
        (U.isWeekend(f.date) ? '. No classes are scheduled on weekends.' : '.');
      if (!shown.length) { results.innerHTML = UI.emptyHtml('No rooms match', 'Try another floor, period or search word.'); return; }
      results.innerHTML = '<ul class="room-grid">' + shown.map(function (r) {
        var room = r.room;
        return '<li class="card room-card"><div class="card-head"><h3 class="room-code">' + esc(room.code) + '</h3>' + UI.roomStateBadge(r.state) + '</div>' +
          '<p class="room-name">' + esc(room.name) + ' · ' + esc(U.buildingName(room.building)) + ', ' + esc(U.floorName(room.floor)) + '</p>' +
          (r.state !== 'available' ? '<p class="muted">' + esc(r.state === 'class' ? 'A scheduled class is using this room.' : r.state === 'booked' ? 'Booked for an extra class.' : r.detail) + '</p>' : '') +
          '<dl class="kv"><dt>Capacity</dt><dd>' + esc(capacityText(room)) + '</dd><dt>Facilities</dt><dd>' + UI.facilityChips(room.facilities) + '</dd></dl>' +
          (r.activeIssues.length ? '<div class="restriction"><p><strong>Active maintenance</strong></p>' + issueSummaryHtml(r.activeIssues) + '</div>' : '') +
          '</li>';
      }).join('') + '</ul>';
      UI.announce(summary.textContent);
    });
  }

  /* ------------------------------------------------------------------ */
  /* ROOM SKETCH (black and white, top-down)                              */
  /* ------------------------------------------------------------------ */
  function seatsHtml(total, cols, kind, spareFrom) {
    var html = '<div class="sketch-seats" data-cols="' + cols + '" data-kind="' + kind + '" aria-hidden="true">';
    for (var i = 0; i < total; i++) html += '<span class="seat' + (spareFrom !== null && i >= spareFrom ? ' seat--spare' : '') + '"></span>';
    return html + '</div>';
  }
  /** Rough top-down sketch of one room. Purely a diagram: markers are approximate, not to scale. */
  function sketchHtml(room) {
    var caption, body;
    if (room.type === 'classroom') {
      var desks = Math.min(room.batchStrength || 65, room.capacity);
      caption = desks + ' student desks for a normal batch, ' + (room.capacity - desks) + ' spare seats (dashed). Capacity ' + room.capacity + '.';
      body = '<div class="sketch-board">Board</div><div class="sketch-desk">Teacher desk</div>' + seatsHtml(room.capacity, 10, 'desk', desks);
    } else if (room.type === 'programming_lab' || room.type === 'big_lab') {
      caption = room.capacity + ' workstations in rows. Capacity ' + room.capacity + '.';
      body = '<div class="sketch-board">Board / projector screen</div><div class="sketch-desk">Instructor desk</div>' + seatsHtml(room.capacity, 10, 'workstation', null);
    } else {
      var layout = room.layout || { rows: 5, cols: 8 };
      var seats = layout.rows * layout.cols;
      caption = layout.rows + ' rows of ' + layout.cols + ' seats = ' + seats + ' seats drawn. Recorded capacity ' + room.capacity + (room.capacityIsDemo ? ' (demo value)' : '') + '.';
      body = '<div class="sketch-board">Screen / smart board</div><div class="sketch-desk">Trainer desk</div>' + seatsHtml(seats, layout.cols, 'desk', null);
    }
    return '<figure class="sketch" role="img" aria-label="Rough top-down sketch of ' + esc(room.code) + '. ' + esc(caption) + '">' +
      '<div class="sketch-room">' + body + '<div class="sketch-door">Door</div></div>' +
      '<figcaption>' + esc(caption) + ' Rough sketch, not to scale.</figcaption></figure>';
  }

  /* ------------------------------------------------------------------ */
  /* ADMIN: Campus Floor Plan                                             */
  /* ------------------------------------------------------------------ */
  var plan = { building: 'A', floor: 0, date: null, period: null, selected: null };

  if (UI.role === 'admin') {
    UI.registerSection('floorplan', {
      init: function (ctx) {
        var slot = defaultSlot();
        plan.date = plan.date || slot.date; plan.period = plan.period || slot.period;
        qs('#fp-date', ctx.el).value = plan.date;
        qs('#fp-period', ctx.el).innerHTML = UI.optionsHtml(UI.periodOptions(), plan.period);
        qs('#fp-date', ctx.el).addEventListener('change', function (e) { if (e.target.value) { plan.date = e.target.value; drawPlan(ctx.el); } });
        qs('#fp-period', ctx.el).addEventListener('change', function (e) { plan.period = Number(e.target.value); drawPlan(ctx.el); });
      },
      show: function (ctx) {
        // Redrawn on every show so showOnPlan() can preselect another building or floor.
        UI.renderSegmented(qs('#fp-building', ctx.el), C.BUILDINGS.map(function (b) { return { value: b.id, label: b.name }; }), plan.building,
          function (v) { plan.building = v; plan.selected = null; drawPlan(ctx.el); });
        UI.renderSegmented(qs('#fp-floor', ctx.el), C.FLOORS.map(function (f) { return { value: f.id, label: f.name }; }), plan.floor,
          function (v) { plan.floor = Number(v); plan.selected = null; drawPlan(ctx.el); });
        drawPlan(ctx.el);
      }
    });
  }

  function planRoomHtml(row, extraClass) {
    var room = row.room;
    var issues = row.activeIssues.length;
    return '<button type="button" class="fp-room ' + (extraClass || '') + '" data-room="' + esc(room.code) + '" aria-pressed="' + (plan.selected === room.code) + '">' +
      '<span class="fp-code">' + esc(room.code) + '</span><span class="fp-name">' + esc(room.name) + '</span>' +
      '<span class="fp-status">' + UI.roomStateBadge(row.state) + (issues ? ' <span class="fp-issue">! ' + issues + ' issue' + (issues > 1 ? 's' : '') + '</span>' : '') + '</span>' +
      '<span class="sr-only">. Press to inspect this room.</span></button>';
  }

  function drawPlan(sectionEl) {
    var host = qs('#floorplan', sectionEl), inspector = qs('#room-inspector', sectionEl);
    UI.load(host, function () {
      return Promise.all([
        API.getAvailability({ date: plan.date, period: plan.period, building: plan.building, floor: plan.floor }),
        API.getIssues({ building: plan.building, floor: plan.floor, active: true })
      ]);
    }, function (res) {
      var rows = res[0];
      var washroomIssues = res[1].filter(function (i) { return i.locationType === 'washroom'; });
      var byNumber = {};
      rows.forEach(function (r) { byNumber[r.room.number] = r; });
      var slots = C.FLOOR_LAYOUT[plan.floor];
      var left = slots.filter(function (s) { return s.type === 'classroom'; });
      var right = slots.filter(function (s) { return s.type !== 'classroom'; });
      var extras = rows.filter(function (r) { return !r.room.predefined; });
      var cell = function (slot, cls) { return byNumber[slot.number] ? planRoomHtml(byNumber[slot.number], cls) : ''; };

      host.innerHTML =
        '<div class="floorplan" role="group" aria-label="Rough floor sketch of ' + esc(U.buildingName(plan.building)) + ', ' + esc(U.floorName(plan.floor)) + '">' +
          '<p class="fp-title">' + esc(U.buildingName(plan.building)) + ' · ' + esc(U.floorName(plan.floor)) + ' <span class="fp-note">rough sketch · not to scale</span></p>' +
          '<div class="fp-grid" data-floor="' + plan.floor + '">' +
            '<div class="fp-wing fp-wing--left">' + left.map(function (s) { return cell(s, 'fp-room--class'); }).join('') + '</div>' +
            '<div class="fp-corridor" aria-hidden="true"><span class="fp-stairs">Stairs</span><span class="fp-corridor-label">Corridor</span></div>' +
            '<div class="fp-wing fp-wing--right">' + right.map(function (s) { return cell(s, right.length === 1 ? 'fp-room--biglab' : 'fp-room--lab'); }).join('') +
              '<div class="fp-washroom' + (washroomIssues.length ? ' has-issue' : '') + '"><span class="fp-code">WC</span><span class="fp-name">Washrooms</span>' +
                (washroomIssues.length ? '<span class="fp-issue">! ' + washroomIssues.length + ' open report' + (washroomIssues.length > 1 ? 's' : '') + '</span>' : '<span class="fp-name">No open reports</span>') + '</div>' +
            '</div>' +
          '</div>' +
          '<p class="fp-entrance" aria-hidden="true">' + (plan.floor === 0 ? '▲ Main entrance' : '▲ Stairs from ' + esc(U.floorName(plan.floor - 1).toLowerCase())) + '</p>' +
          (extras.length ? '<p class="fp-extra-title">Rooms added later (not part of the original layout)</p><div class="fp-extras">' +
            extras.map(function (r) { return planRoomHtml(r, 'fp-room--extra'); }).join('') + '</div>' : '') +
        '</div>' +
        '<p class="muted">Status labels are for ' + esc(U.formatDate(plan.date)) + ', ' + esc(U.periodLabel(plan.period)) + '. Select a room to inspect it.</p>';

      qsa('.fp-room', host).forEach(function (btn) {
        btn.addEventListener('click', function () {
          plan.selected = btn.getAttribute('data-room');
          qsa('.fp-room', host).forEach(function (b) { b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });
          drawInspector(sectionEl, true);
        });
      });
      if (plan.selected && rows.some(function (r) { return r.room.code === plan.selected; })) drawInspector(sectionEl, false);
      else { plan.selected = null; inspector.innerHTML = UI.emptyHtml('No room selected', 'Select a room on the sketch to see its layout, capacity, issues and bookings.'); }
    });
  }

  function drawInspector(sectionEl, moveFocus) {
    var box = qs('#room-inspector', sectionEl);
    var code = plan.selected;
    box.innerHTML = UI.loadingHtml('Loading room ' + code + '…');
    API.getClassroomDetail(code, plan.date).then(function (d) {
      if (plan.selected !== code) return;
      var room = d.room;
      var nowState = d.periods.filter(function (p) { return p.period === Number(plan.period); })[0];
      var editableLayout = room.type === 'placement' || room.type === 'other';
      box.innerHTML =
        '<div class="card-head"><h2 class="card-title" tabindex="-1" id="inspector-title">' + esc(room.code) + ' · ' + esc(room.name) + '</h2>' + UI.roomStateBadge(nowState.state) + '</div>' +
        '<p class="muted">' + esc(roomTypeLabel(room)) + ' · ' + esc(U.buildingName(room.building)) + ', ' + esc(U.floorName(room.floor)) +
          (nowState.state !== 'available' ? ' · ' + esc(nowState.detail) : '') + '</p>' +
        sketchHtml(room) +
        (editableLayout ? '<form id="layout-form" class="inline-form" novalidate><p class="muted"><span class="demo-tag">DEMO</span> Simple editable layout until the real seating plan is supplied.</p>' +
          '<div class="field"><label for="layout-rows">Rows</label><input id="layout-rows" name="rows" type="number" min="1" max="15" value="' + room.layout.rows + '" required></div>' +
          '<div class="field"><label for="layout-cols">Seats per row</label><input id="layout-cols" name="cols" type="number" min="1" max="15" value="' + room.layout.cols + '" required></div>' +
          '<button type="submit" class="btn btn-secondary">Update sketch</button><p class="error" data-error-for="rows" hidden></p></form>' : '') +
        '<dl class="kv"><dt>Capacity</dt><dd>' + esc(capacityText(room)) + (room.batchStrength ? ' · normal batch ' + room.batchStrength : '') + '</dd>' +
          '<dt>Facilities</dt><dd>' + UI.facilityChips(room.facilities) + '</dd>' +
          '<dt>Room status</dt><dd>' + (room.status === 'unavailable' ? UI.badge('Temporarily unavailable', 'red') + ' ' + esc(room.statusReason) : UI.badge('In service', 'green')) + '</dd></dl>' +
        '<h3>' + esc(U.formatDate(d.date)) + ' by period</h3><ul class="period-strip">' + d.periods.map(function (p) {
          return '<li class="period-chip period-chip--' + p.state + '" title="' + esc(p.detail) + '"><strong>P' + p.period + '</strong><span>' +
            ({ available: 'Free', booked: 'Booked', 'class': 'Class', blocked: 'Blocked' })[p.state] + '</span></li>';
        }).join('') + '</ul>' +
        '<h3>Active issues</h3>' + (d.activeIssues.length ? '<ul class="list">' + d.activeIssues.map(function (i) {
          return '<li class="list-item"><strong>' + esc(i.category) + '</strong> ' + UI.priorityBadge(i.priority) + ' ' + UI.issueStatusBadge(i.status) + '<br>' + esc(i.description) +
            '<br><button type="button" class="link-btn" data-open-issue="' + esc(i.id) + '">Open report ' + esc(i.id) + '</button></li>';
        }).join('') + '</ul>' : '<p class="muted">No active issues for this room.</p>') +
        '<h3>Upcoming approved bookings</h3>' + (d.upcomingBookings.length ? '<ul class="list">' + d.upcomingBookings.map(function (b) {
          return '<li class="list-item"><strong>' + esc(U.formatDate(b.date)) + ' · ' + esc(U.periodsLabel(b.periods)) + '</strong><br>' + esc(b.purpose) + ' · ' + esc(b.teacherName) +
            '<br><span class="muted">' + esc(b.department + ' Year ' + b.year + '-' + b.section) + ' · ' + b.strength + ' students · ' + esc(b.id) + '</span></li>';
        }).join('') + '</ul>' : '<p class="muted">No upcoming approved bookings.</p>') +
        '<div class="btn-row">' +
          (room.status === 'unavailable'
            ? '<button type="button" class="btn btn-primary" data-room-toggle="available">Mark room available</button>'
            : '<button type="button" class="btn btn-danger" data-room-toggle="unavailable">Mark temporarily unavailable</button>') +
          '<button type="button" class="btn btn-secondary" data-room-edit>Edit room details</button></div>';

      qs('[data-room-toggle]', box).addEventListener('click', function (e) { toggleRoom(room, e.target.getAttribute('data-room-toggle'), d.upcomingBookings.length); });
      qs('[data-room-edit]', box).addEventListener('click', function () { openRoomEditor(room.code); });
      qsa('[data-open-issue]', box).forEach(function (btn) {
        btn.addEventListener('click', function () { window.CampusMaintenance.openIssue(btn.getAttribute('data-open-issue')); });
      });
      var layoutForm = qs('#layout-form', box);
      if (layoutForm) layoutForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var v = UI.readForm(layoutForm), rows = Number(v.rows), cols = Number(v.cols);
        var bad = !(Number.isInteger(rows) && rows >= 1 && rows <= 15 && Number.isInteger(cols) && cols >= 1 && cols <= 15);
        UI.setFieldError(layoutForm, 'rows', bad ? 'Rows and seats per row must be whole numbers from 1 to 15.' : '');
        if (bad) return;
        API.updateClassroom(room.code, { layout: { rows: rows, cols: cols } })
          .then(function () { UI.toast('Sketch updated for ' + room.code + '.', 'success'); })
          .catch(function (err) { UI.toast(UI.errorMessage(err), 'danger'); });
      });
      if (moveFocus) { qs('#inspector-title', box).focus(); box.scrollIntoView({ block: 'nearest' }); }
    }).catch(function (err) {
      box.innerHTML = '<p class="alert alert--danger" role="alert">' + esc(UI.errorMessage(err)) + '</p>';
    });
  }

  /** Admin switch: temporarily unavailable <-> available. Bookings are never cancelled automatically. */
  function toggleRoom(room, newStatus, upcomingCount) {
    if (newStatus === 'available') {
      UI.confirmDialog({ title: 'Mark ' + room.code + ' available?', message: 'The room will be shown as available again for classes and new allocations.', confirmLabel: 'Mark available' })
        .then(function (yes) { if (yes) return API.updateClassroom(room.code, { status: 'available' }).then(function () { UI.toast(room.code + ' is available again.', 'success'); }); })
        .catch(function (err) { UI.toast(UI.errorMessage(err), 'danger'); });
      return;
    }
    UI.openModal({
      title: 'Mark ' + room.code + ' temporarily unavailable',
      bodyHtml: '<form novalidate><div class="field"><label for="block-reason">Reason (shown to students and teachers)</label>' +
        '<input id="block-reason" name="reason" type="text" maxlength="120" placeholder="e.g. Electrical repair in progress" required>' +
        '<p class="error" data-error-for="reason" hidden></p></div>' +
        (upcomingCount ? '<p class="alert alert--warn">' + upcomingCount + ' upcoming approved booking' + (upcomingCount > 1 ? 's use' : ' uses') +
          ' this room. They are <strong>not</strong> cancelled automatically. Reassign or cancel them from Booking Requests.</p>' : '') + '</form>',
      actions: [
        { label: 'Cancel', variant: 'secondary' },
        { label: 'Mark unavailable', variant: 'danger', onClick: function (m) {
          var form = qs('form', m.body), reason = UI.readForm(form).reason.trim();
          if (UI.showFieldErrors(form, { reason: reason.length < 3 ? 'Please give a short reason.' : '' })) return;
          return API.updateClassroom(room.code, { status: 'unavailable', statusReason: reason })
            .then(function () { UI.toast(room.code + ' marked temporarily unavailable.', 'success'); });
        } }
      ]
    });
  }

  /** Other files can jump to a room on the plan. */
  function showOnPlan(code, date, period) {
    plan.building = code.charAt(0);
    plan.floor = Number(code.charAt(2));
    plan.selected = code;
    if (date) plan.date = date;
    if (period) plan.period = Number(period);
    var dateInput = document.getElementById('fp-date'), periodInput = document.getElementById('fp-period');
    if (dateInput && plan.date) dateInput.value = plan.date;
    if (periodInput && plan.period && periodInput.options.length) periodInput.value = plan.period;
    UI.showSection('floorplan');
  }

  /* ------------------------------------------------------------------ */
  /* ADMIN: Classroom management (list, add, edit)                        */
  /* ------------------------------------------------------------------ */
  if (UI.role === 'admin') {
    UI.registerSection('classrooms', {
      init: function (ctx) {
        qs('#rooms-building', ctx.el).innerHTML = UI.optionsHtml(UI.buildingOptions(), '', 'Both buildings');
        qs('#rooms-floor', ctx.el).innerHTML = UI.optionsHtml(UI.floorOptions(), '', 'All floors');
        qs('#rooms-type', ctx.el).innerHTML = UI.optionsHtml(Object.keys(C.ROOM_TYPES).map(function (k) { return { value: k, label: C.ROOM_TYPES[k] }; }), '', 'All types');
        var form = qs('#rooms-filter', ctx.el);
        form.addEventListener('submit', function (e) { e.preventDefault(); });
        form.addEventListener('change', function () { drawRooms(ctx.el); });
        qs('#rooms-search', ctx.el).addEventListener('input', function () { drawRooms(ctx.el); });
        qs('#room-add', ctx.el).addEventListener('click', openRoomCreator);
      },
      show: function (ctx) { drawRooms(ctx.el); }
    });
  }

  function drawRooms(sectionEl) {
    var host = qs('#rooms-table', sectionEl);
    var f = UI.readForm(qs('#rooms-filter', sectionEl));
    UI.load(host, function () { return API.getClassrooms(f); }, function (rooms) {
      if (!rooms.length) { host.innerHTML = UI.emptyHtml('No rooms match', 'Change the search or filters.'); return; }
      host.innerHTML = '<p class="muted" role="status">' + rooms.length + ' room' + (rooms.length > 1 ? 's' : '') + '</p>' +
        '<div class="table-wrap" tabindex="0" role="region" aria-label="Rooms table"><table class="table"><thead><tr>' +
        '<th scope="col">Code</th><th scope="col">Room</th><th scope="col">Location</th><th scope="col">Capacity</th><th scope="col">Facilities</th><th scope="col">Status</th><th scope="col">Actions</th>' +
        '</tr></thead><tbody>' + rooms.map(function (r) {
          return '<tr><th scope="row">' + esc(r.code) + '</th><td>' + esc(r.name) + '<br><span class="muted">' + esc(roomTypeLabel(r)) + (r.predefined ? '' : ' · added') + '</span></td>' +
            '<td>' + esc(U.buildingName(r.building)) + '<br><span class="muted">' + esc(U.floorName(r.floor)) + '</span></td>' +
            '<td>' + r.capacity + (r.capacityIsDemo ? ' <span class="demo-tag">demo value</span>' : '') + '</td>' +
            '<td>' + UI.facilityChips(r.facilities) + '</td>' +
            '<td>' + (r.status === 'unavailable' ? UI.badge('Unavailable', 'red') + '<br><span class="muted">' + esc(r.statusReason) + '</span>' : UI.badge('In service', 'green')) + '</td>' +
            '<td><div class="btn-row"><button type="button" class="btn btn-secondary btn-sm" data-edit="' + esc(r.code) + '">Edit<span class="sr-only"> ' + esc(r.code) + '</span></button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-plan="' + esc(r.code) + '">View on plan<span class="sr-only"> ' + esc(r.code) + '</span></button>' +
              (r.predefined ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-remove="' + esc(r.code) + '">Remove<span class="sr-only"> ' + esc(r.code) + '</span></button>') + '</div></td></tr>';
        }).join('') + '</tbody></table></div>';
      qsa('[data-edit]', host).forEach(function (b) { b.addEventListener('click', function () { openRoomEditor(b.getAttribute('data-edit')); }); });
      qsa('[data-plan]', host).forEach(function (b) { b.addEventListener('click', function () { showOnPlan(b.getAttribute('data-plan')); }); });
      qsa('[data-remove]', host).forEach(function (b) {
        b.addEventListener('click', function () {
          var code = b.getAttribute('data-remove');
          UI.confirmDialog({ title: 'Remove room ' + code + '?', message: 'Only rooms added later can be removed. The predefined campus layout always stays.', confirmLabel: 'Remove room', danger: true })
            .then(function (yes) { if (yes) return API.deleteClassroom(code).then(function () { UI.toast('Room ' + code + ' removed.', 'success'); }); })
            .catch(function (err) { UI.toast(UI.errorMessage(err), 'danger'); });
        });
      });
    });
  }

  function facilityChecksHtml(selected, roomType) {
    return '<fieldset class="field"><legend>Facilities</legend><div class="check-group">' + C.FACILITIES.map(function (f) {
      var acNotAllowed = f.id === 'ac' && roomType === 'classroom';
      return '<label class="check' + (acNotAllowed ? ' is-disabled' : '') + '"><input type="checkbox" name="facilities" value="' + f.id + '"' +
        (selected.indexOf(f.id) !== -1 && !acNotAllowed ? ' checked' : '') + (acNotAllowed ? ' disabled' : '') + '> <span>' + esc(f.label) + '</span></label>';
    }).join('') + '</div><p class="hint" data-ac-hint' + (roomType === 'classroom' ? '' : ' hidden') + '>AC is not offered for ordinary classrooms.</p></fieldset>';
  }
  function capacityError(value) {
    var n = Number(value);
    return String(value).trim() !== '' && Number.isInteger(n) && n >= 1 && n <= 500 ? '' : 'Enter a whole number between 1 and 500.';
  }

  function openRoomEditor(code) {
    API.getClassrooms({ search: code }).then(function (rooms) {
      var room = rooms.filter(function (r) { return r.code === code; })[0];
      if (!room) { UI.toast('Room ' + code + ' was not found.', 'danger'); return; }
      UI.openModal({
        title: 'Edit ' + room.code,
        bodyHtml: '<form novalidate>' +
          '<dl class="kv"><dt>Room code</dt><dd>' + esc(room.code) + '</dd><dt>Type</dt><dd>' + esc(roomTypeLabel(room)) + '</dd>' +
            '<dt>Location</dt><dd>' + esc(U.buildingName(room.building)) + ', ' + esc(U.floorName(room.floor)) + '</dd></dl>' +
          (room.predefined ? '<p class="hint">Code, type and location are part of the predefined campus layout and cannot be changed.</p>'
            : '<div class="field"><label for="edit-name">Room name</label><input id="edit-name" name="name" type="text" maxlength="40" value="' + esc(room.name) + '" required><p class="error" data-error-for="name" hidden></p></div>') +
          '<div class="field"><label for="edit-capacity">Capacity (seats)</label><input id="edit-capacity" name="capacity" type="number" min="1" max="500" step="1" value="' + room.capacity + '" required>' +
            (room.type === 'classroom' ? '<p class="hint">Normal batch strength is 65, so 70 seats leaves five spare.</p>' : '') +
            '<p class="error" data-error-for="capacity" hidden></p></div>' +
          (room.type === 'placement' ? '<label class="check check--block"><input type="checkbox" name="capacityIsDemo"' + (room.capacityIsDemo ? ' checked' : '') + '> <span>Capacity is still a demo value (actual capacity not supplied yet)</span></label>' : '') +
          facilityChecksHtml(room.facilities, room.type) +
          '<div class="field"><label for="edit-status">Status</label><select id="edit-status" name="status">' +
            UI.optionsHtml([{ value: 'available', label: 'In service' }, { value: 'unavailable', label: 'Temporarily unavailable' }], room.status) + '</select></div>' +
          '<div class="field"><label for="edit-reason">Reason when unavailable</label><input id="edit-reason" name="statusReason" type="text" maxlength="120" value="' + esc(room.statusReason) + '">' +
            '<p class="error" data-error-for="statusReason" hidden></p></div></form>',
        actions: [
          { label: 'Cancel', variant: 'secondary' },
          { label: 'Save changes', variant: 'primary', onClick: function (m) {
            var form = qs('form', m.body), v = UI.readForm(form);
            var errors = {
              capacity: capacityError(v.capacity),
              name: !room.predefined && String(v.name || '').trim().length < 2 ? 'Enter a room name.' : '',
              statusReason: v.status === 'unavailable' && String(v.statusReason).trim().length < 3 ? 'Give a short reason.' : ''
            };
            if (UI.showFieldErrors(form, errors)) return;
            var patch = { capacity: Number(v.capacity), facilities: v.facilities || [], status: v.status, statusReason: v.statusReason };
            if (room.type === 'placement') patch.capacityIsDemo = !!v.capacityIsDemo;
            if (!room.predefined) patch.name = v.name;
            return API.updateClassroom(room.code, patch).then(function () { UI.toast('Saved ' + room.code + '.', 'success'); });
          } }
        ]
      });
    }).catch(function (err) { UI.toast(UI.errorMessage(err), 'danger'); });
  }

  function openRoomCreator() {
    var m = UI.openModal({
      title: 'Add a room',
      bodyHtml: '<form novalidate><p class="hint">The predefined rooms (001–004, 101–103, 201–203 in each building) always stay. Use this for an extra room only.</p>' +
        '<div class="form-grid">' +
          '<div class="field"><label for="new-code">Room code</label><input id="new-code" name="code" type="text" maxlength="5" placeholder="e.g. A-005" autocapitalize="characters" required>' +
            '<p class="hint">Building letter, hyphen, floor digit (0–2), two digits.</p><p class="error" data-error-for="code" hidden></p></div>' +
          '<div class="field"><label for="new-name">Room name</label><input id="new-name" name="name" type="text" maxlength="40" placeholder="e.g. Seminar Room" required><p class="error" data-error-for="name" hidden></p></div>' +
          '<div class="field"><label for="new-type">Type</label><select id="new-type" name="type">' +
            UI.optionsHtml(Object.keys(C.ROOM_TYPES).map(function (k) { return { value: k, label: C.ROOM_TYPES[k] }; }), 'other') + '</select></div>' +
          '<div class="field"><label for="new-capacity">Capacity (seats)</label><input id="new-capacity" name="capacity" type="number" min="1" max="500" step="1" value="70" required><p class="error" data-error-for="capacity" hidden></p></div>' +
        '</div><div data-facilities>' + facilityChecksHtml(['whiteboard'], 'other') + '</div></form>',
      actions: [
        { label: 'Cancel', variant: 'secondary' },
        { label: 'Add room', variant: 'primary', onClick: function (modal) {
          var form = qs('form', modal.body), v = UI.readForm(form);
          var code = String(v.code).trim().toUpperCase();
          var errors = {
            code: /^[AB]-[0-2]\d{2}$/.test(code) ? '' : 'Use a code like A-005 or B-104.',
            name: String(v.name).trim().length < 2 ? 'Enter a room name.' : '',
            capacity: capacityError(v.capacity)
          };
          if (UI.showFieldErrors(form, errors)) return;
          return API.createClassroom({ code: code, name: v.name, type: v.type, capacity: Number(v.capacity), facilities: v.facilities || [] })
            .then(function (room) { UI.toast('Room ' + room.code + ' added.', 'success'); });
        } }
      ]
    });
    // AC is only possible for labs and the placement room: redraw the facility boxes when the type changes.
    qs('#new-type', m.body).addEventListener('change', function (e) {
      var checked = qsa('input[name="facilities"]:checked', m.body).map(function (i) { return i.value; });
      qs('[data-facilities]', m.body).innerHTML = facilityChecksHtml(checked, e.target.value);
    });
  }

  window.CampusClassrooms = {
    defaultSlot: defaultSlot,
    capacityText: capacityText,
    roomTypeLabel: roomTypeLabel,
    sketchHtml: sketchHtml,
    showOnPlan: showOnPlan,
    openRoomEditor: openRoomEditor
  };
})();
