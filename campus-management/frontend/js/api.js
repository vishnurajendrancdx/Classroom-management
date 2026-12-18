/* ==========================================================================
   js/api.js  -  Classroom Management: shared data layer
   --------------------------------------------------------------------------
   Everything the pages know about data goes through window.CampusAPI.

   HOW TO SWITCH FROM DEMO DATA TO THE FASTAPI BACKEND
     1. Set CONFIG.USE_MOCK_DATA = false.
     2. Set CONFIG.API_BASE_URL to the FastAPI server (e.g. http://localhost:8000).
     3. If the FastAPI team uses different route names, change them in
        CONFIG.ENDPOINTS only. No page logic has to be rewritten.

   The browser never talks to Supabase. FastAPI is the only thing that does.
   The mock "backend" below (MockServer) copies the rules the real backend
   must enforce: duplicate reports (HTTP 409), atomic job claiming (HTTP 409),
   booking conflicts (HTTP 409) and capacity checks (HTTP 422).
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* 1. CONFIGURATION (the only place the team needs to edit)            */
  /* ------------------------------------------------------------------ */
  var CONFIG = {
    API_BASE_URL: 'http://localhost:8000',   // FastAPI server address
    USE_MOCK_DATA: true,                     // true = seeded demo data in localStorage
    MOCK_DELAY_MS: 150,                      // fake network delay so loading states are visible
    STORAGE_KEY: 'campus.mockdb.v1',         // localStorage key of the demo database
    REQUEST_TIMEOUT_MS: 15000,

    // REST contract expected from FastAPI. The backend team may rename routes here.
    ENDPOINTS: {
      login: '/api/auth/login',
      demoAccounts: '/api/auth/demo-accounts',
      classrooms: '/api/classrooms',
      classroom: '/api/classrooms/{code}',
      classroomDetail: '/api/classrooms/{code}/detail',
      availability: '/api/classrooms/availability',
      roomMatches: '/api/classrooms/matches',
      timetable: '/api/timetable',
      teacherSchedule: '/api/timetable/teacher/{id}',
      bookingRequests: '/api/booking-requests',
      bookingRequest: '/api/booking-requests/{id}',
      issues: '/api/maintenance/issues',
      issue: '/api/maintenance/issues/{id}',
      issueClaim: '/api/maintenance/issues/{id}/claim',
      issueStatus: '/api/maintenance/issues/{id}/status',
      workerJobs: '/api/workers/me/jobs',
      workers: '/api/workers',
      worker: '/api/workers/{id}',
      notifications: '/api/notifications',
      notificationRead: '/api/notifications/{id}/read',
      notificationsReadAll: '/api/notifications/read-all',
      queuedNotices: '/api/notifications/queued',
      overview: '/api/admin/overview'
    }
  };

  /* ------------------------------------------------------------------ */
  /* 2. FIXED CAMPUS CONSTANTS                                           */
  /* ------------------------------------------------------------------ */
  var PERIODS = [
    { id: 1, label: 'P1', start: '08:30', end: '09:15' },
    { id: 2, label: 'P2', start: '09:15', end: '10:00' },
    { id: 3, label: 'P3', start: '10:15', end: '11:00' },
    { id: 4, label: 'P4', start: '11:00', end: '11:45' },
    { id: 5, label: 'P5', start: '12:45', end: '13:30' },
    { id: 6, label: 'P6', start: '13:30', end: '14:15' },
    { id: 7, label: 'P7', start: '14:30', end: '15:15' },
    { id: 8, label: 'P8', start: '15:15', end: '16:00' }
  ];

  // The full day in order, including breaks (used by the timetable views).
  var DAY_SCHEDULE = [
    { kind: 'period', id: 1 }, { kind: 'period', id: 2 },
    { kind: 'break', label: 'Break', start: '10:00', end: '10:15' },
    { kind: 'period', id: 3 }, { kind: 'period', id: 4 },
    { kind: 'break', label: 'Lunch', start: '11:45', end: '12:45' },
    { kind: 'period', id: 5 }, { kind: 'period', id: 6 },
    { kind: 'break', label: 'Break', start: '14:15', end: '14:30' },
    { kind: 'period', id: 7 }, { kind: 'period', id: 8 }
  ];

  var BUILDINGS = [
    { id: 'A', name: 'Building A', departments: ['IT', 'AIDS'] },
    { id: 'B', name: 'Building B', departments: ['ECE', 'CSE'] }
  ];
  var FLOORS = [
    { id: 0, name: 'Ground floor' },
    { id: 1, name: 'First floor' },
    { id: 2, name: 'Second floor' }
  ];
  var DEPARTMENTS = ['IT', 'AIDS', 'ECE', 'CSE'];
  var YEARS_IN_SCOPE = [2, 3, 4];
  var WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  var ROOM_TYPES = {
    classroom: 'Classroom',
    programming_lab: 'Programming Lab',
    placement: 'Placement Training Room',
    big_lab: 'Big Lab',
    other: 'Other room'
  };

  // The predefined layout of every floor (same in both buildings).
  var FLOOR_LAYOUT = {
    0: [
      { number: '001', type: 'classroom', name: 'Classroom 1' },
      { number: '002', type: 'classroom', name: 'Classroom 2' },
      { number: '003', type: 'programming_lab', name: 'Programming Lab' },
      { number: '004', type: 'placement', name: 'Placement Training Room' }
    ],
    1: [
      { number: '101', type: 'classroom', name: 'Classroom 1' },
      { number: '102', type: 'classroom', name: 'Classroom 2' },
      { number: '103', type: 'big_lab', name: 'Big Lab' }
    ],
    2: [
      { number: '201', type: 'classroom', name: 'Classroom 1' },
      { number: '202', type: 'classroom', name: 'Classroom 2' },
      { number: '203', type: 'big_lab', name: 'Big Lab' }
    ]
  };

  var FACILITIES = [
    { id: 'projector', label: 'Projector' },
    { id: 'smart_board', label: 'Smart board' },
    { id: 'computers', label: 'Computers' },
    { id: 'whiteboard', label: 'Whiteboard' },
    { id: 'ac', label: 'AC' },                       // never offered for ordinary classrooms
    { id: 'accessible', label: 'Accessible entrance' }
  ];

  var ISSUE_CATEGORIES = [
    'Electrical', 'Plumbing', 'Furniture', 'Cleaning', 'Projector/Smart Board',
    'AC/Ventilation', 'Computer/Lab Equipment', 'Internet/Network', 'Other'
  ];
  var PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
  var ISSUE_STATUSES = ['Reported', 'Accepted', 'In Progress', 'Finished'];   // never "Assigned"
  var BOOKING_STATUSES = ['pending', 'approved', 'declined', 'cancelled'];

  var WORKER_SKILLS = [
    'Plumbing', 'Cleaning', 'Electrician', 'Carpenter', 'AV Technician',
    'Lab Technician', 'Network Technician', 'General Maintenance'
  ];

  // Category -> worker skill groups that are notified.
  var SKILL_ROUTING = {
    'Electrical': ['Electrician'],
    'Plumbing': ['Plumbing'],
    'Furniture': ['Carpenter'],
    'Cleaning': ['Cleaning'],
    'Projector/Smart Board': ['AV Technician'],
    'AC/Ventilation': ['Electrician'],
    'Computer/Lab Equipment': ['Lab Technician'],
    'Internet/Network': ['Network Technician'],
    'Other': ['General Maintenance']
  };

  /**
   * Which skill groups should hear about an issue.
   * One issue can notify more than one group: water problems in a washroom
   * go to Plumbing AND Cleaning.
   */
  function routeSkills(category, locationType) {
    var skills = (SKILL_ROUTING[category] || ['General Maintenance']).slice();
    if (locationType === 'washroom' && category === 'Plumbing' && skills.indexOf('Cleaning') === -1) {
      skills.push('Cleaning');
    }
    return skills;
  }

  /* ------------------------------------------------------------------ */
  /* 3. SMALL HELPERS (dates, periods, labels)                           */
  /* ------------------------------------------------------------------ */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }
  function toDateStr(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayStr() { return toDateStr(new Date()); }
  function parseDate(str) { var p = String(str).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(str, n) { var d = parseDate(str); d.setDate(d.getDate() + n); return toDateStr(d); }
  function weekday(str) { return parseDate(str).getDay(); }
  function isWeekend(str) { var w = weekday(str); return w === 0 || w === 6; }
  function isValidDateStr(str) { return /^\d{4}-\d{2}-\d{2}$/.test(String(str)) && !isNaN(parseDate(str).getTime()); }
  function toMinutes(hhmm) { var p = hhmm.split(':'); return +p[0] * 60 + +p[1]; }

  /** The n-th working day (Mon-Fri) after the given date. n = 0 returns the date itself if it is a working day. */
  function workingDay(fromStr, n) {
    var d = fromStr;
    while (isWeekend(d)) d = addDays(d, 1);
    for (var i = 0; i < n; i++) { d = addDays(d, 1); while (isWeekend(d)) d = addDays(d, 1); }
    return d;
  }

  function formatDate(str) {
    if (!str) return '';
    return parseDate(str).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }
  function formatDateTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ', ' +
      d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }
  function getPeriod(id) { return PERIODS.filter(function (p) { return p.id === Number(id); })[0] || null; }
  function periodLabel(id) { var p = getPeriod(id); return p ? p.label + ' ' + p.start + '–' + p.end : 'P' + id; }
  function periodsLabel(ids) { return (ids || []).slice().sort(function (a, b) { return a - b; }).map(function (i) { return 'P' + i; }).join(', '); }
  function floorName(id) { var f = FLOORS.filter(function (x) { return x.id === Number(id); })[0]; return f ? f.name : 'Floor ' + id; }
  function buildingName(id) { return 'Building ' + id; }
  function facilityLabel(id) { var f = FACILITIES.filter(function (x) { return x.id === id; })[0]; return f ? f.label : id; }
  function homeBuilding(department) {
    var b = BUILDINGS.filter(function (x) { return x.departments.indexOf(department) !== -1; })[0];
    return b ? b.id : null;
  }
  function batchLabel(b) { return b.department + ' · Year ' + b.year + ' · Section ' + b.section; }

  /** What is happening on campus right now: current period, next period or a break. */
  function periodNow(now) {
    now = now || new Date();
    var mins = now.getHours() * 60 + now.getMinutes();
    var weekend = now.getDay() === 0 || now.getDay() === 6;
    var info = { current: null, next: null, breakLabel: null, weekend: weekend, afterHours: false };
    if (weekend) return info;
    PERIODS.forEach(function (p) {
      if (mins >= toMinutes(p.start) && mins < toMinutes(p.end)) info.current = p;
      if (!info.next && toMinutes(p.start) > mins) info.next = p;
    });
    DAY_SCHEDULE.forEach(function (s) {
      if (s.kind === 'break' && mins >= toMinutes(s.start) && mins < toMinutes(s.end)) info.breakLabel = s.label;
    });
    info.afterHours = mins >= toMinutes('16:00');
    return info;
  }

  /** Start time of the next scheduled break (used to queue washroom notices). Returns a Date. */
  function nextBreakStart(now) {
    now = now || new Date();
    var breaks = DAY_SCHEDULE.filter(function (s) { return s.kind === 'break'; });
    var day = toDateStr(now);
    var mins = now.getHours() * 60 + now.getMinutes();
    if (!isWeekend(day)) {
      for (var i = 0; i < breaks.length; i++) {
        if (toMinutes(breaks[i].start) > mins) return atTime(day, breaks[i].start);
      }
    }
    return atTime(workingDay(addDays(day, 1), 0), breaks[0].start);
  }
  function atTime(dateStr, hhmm) {
    var d = parseDate(dateStr); var p = hhmm.split(':'); d.setHours(+p[0], +p[1], 0, 0); return d;
  }

  /* ------------------------------------------------------------------ */
  /* 4. ERRORS + FASTAPI REST CLIENT                                     */
  /* ------------------------------------------------------------------ */
  /** One error type for both mock and real mode. Pages check err.status (409, 422, 401...). */
  function ApiError(status, message, data) {
    this.name = 'ApiError';
    this.status = status;
    this.message = message || 'Request failed';
    this.data = data || null;
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  var authToken = null;                 // set by auth.js after login
  var unauthorizedHandler = null;       // auth.js registers a "session expired" handler

  function buildUrl(path, params, query) {
    var url = path.replace(/\{(\w+)\}/g, function (_, key) { return encodeURIComponent(params && params[key] != null ? params[key] : ''); });
    var parts = [];
    Object.keys(query || {}).forEach(function (key) {
      var v = query[key];
      if (v === undefined || v === null || v === '') return;
      parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(Array.isArray(v) ? v.join(',') : v));
    });
    return CONFIG.API_BASE_URL.replace(/\/$/, '') + url + (parts.length ? '?' + parts.join('&') : '');
  }

  /**
   * Low-level request helper used by every REST call.
   * options: { params, query, body, formData }
   *   body     -> sent as JSON
   *   formData -> sent as multipart/form-data (image uploads)
   */
  function request(method, path, options) {
    options = options || {};
    var headers = { 'Accept': 'application/json' };
    var init = { method: method, headers: headers };
    if (authToken) headers['Authorization'] = 'Bearer ' + authToken;
    if (options.formData) {
      init.body = options.formData;                       // browser sets the multipart boundary itself
    } else if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = null;
    if (controller) {
      init.signal = controller.signal;
      timer = setTimeout(function () { controller.abort(); }, CONFIG.REQUEST_TIMEOUT_MS);
    }
    return fetch(buildUrl(path, options.params, options.query), init)
      .then(function (response) {
        if (timer) clearTimeout(timer);
        if (response.status === 204) return null;
        return response.text().then(function (text) {
          var data = null;
          try { data = text ? JSON.parse(text) : null; } catch (e) { data = { detail: text }; }
          if (response.ok) return data;
          // FastAPI puts the error in "detail" (string, object or validation list).
          var detail = data && data.detail;
          var message = typeof detail === 'string' ? detail
            : Array.isArray(detail) ? detail.map(function (d) { return d.msg; }).join('; ')
            : (detail && detail.message) || defaultMessage(response.status);
          if (response.status === 401 && unauthorizedHandler) unauthorizedHandler();
          throw new ApiError(response.status, message, (detail && typeof detail === 'object' && !Array.isArray(detail)) ? detail : data);
        });
      })
      .catch(function (err) {
        if (timer) clearTimeout(timer);
        if (err instanceof ApiError) throw err;
        if (err && err.name === 'AbortError') throw new ApiError(0, 'The server took too long to answer. Please try again.');
        throw new ApiError(0, 'Cannot reach the server at ' + CONFIG.API_BASE_URL + '. Check that FastAPI is running.');
      });
  }
  function defaultMessage(status) {
    return ({
      400: 'The request was not valid.', 401: 'Please log in again.', 403: 'You are not allowed to do this.',
      404: 'Not found.', 409: 'This conflicts with existing data.', 413: 'The file is too large.',
      422: 'Some values are not valid.', 500: 'The server had a problem. Please try again.'
    })[status] || 'Request failed (HTTP ' + status + ').';
  }

  var http = {
    get: function (path, options) { return request('GET', path, options); },
    post: function (path, options) { return request('POST', path, options); },
    put: function (path, options) { return request('PUT', path, options); },
    patch: function (path, options) { return request('PATCH', path, options); },
    del: function (path, options) { return request('DELETE', path, options); }
  };

  /* ------------------------------------------------------------------ */
  /* 5. MOCK DATABASE (localStorage) + SEED DATA                         */
  /* ------------------------------------------------------------------ */
  var db = null;                         // in-memory copy of the demo database
  var changeListeners = [];

  function loadDb() {
    if (db) return db;
    try {
      var raw = window.localStorage.getItem(CONFIG.STORAGE_KEY);
      if (raw) db = JSON.parse(raw);
    } catch (e) { db = null; }
    if (!db || !db.rooms || !db.users) { db = buildSeed(); saveDb(true); }
    return db;
  }
  function saveDb(silent) {
    try {
      window.localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(db));
    } catch (e) {
      throw new ApiError(507, 'Browser storage is full. Use "Reset demo data" on the Accessibility page or attach a smaller photo.');
    }
    if (!silent) emitChange();
  }
  function emitChange() {
    changeListeners.forEach(function (fn) { try { fn(); } catch (e) { /* a listener must not break saving */ } });
  }
  // Another tab changed the demo database (e.g. a worker accepted a job): reload and tell the page.
  window.addEventListener('storage', function (event) {
    if (event.key === CONFIG.STORAGE_KEY) { db = null; emitChange(); }
  });

  function nextId(kind, prefix) {
    db.counters[kind] = (db.counters[kind] || 1000) + 1;
    return prefix + '-' + db.counters[kind];
  }
  function nowIso() { return new Date().toISOString(); }

  /* ---- Seed: rooms ---- */
  function seedRooms() {
    var rooms = [];
    BUILDINGS.forEach(function (b) {
      FLOORS.forEach(function (f) {
        FLOOR_LAYOUT[f.id].forEach(function (slot) {
          var facilities;
          if (slot.type === 'classroom') {
            // Classrooms never get AC.
            facilities = ['whiteboard', 'projector'];
            if (slot.number.slice(-1) === '1') facilities.push('smart_board');
            if (f.id === 0) facilities.push('accessible');
          } else if (slot.type === 'placement') {
            facilities = ['projector', 'smart_board', 'whiteboard', 'ac', 'accessible'];
          } else {
            facilities = ['computers', 'projector', 'whiteboard', 'ac'];
            if (f.id === 0) facilities.push('accessible');
          }
          rooms.push({
            code: b.id + '-' + slot.number,
            building: b.id,
            floor: f.id,
            number: slot.number,
            name: slot.name,
            type: slot.type,
            capacity: slot.type === 'placement' ? 60 : 70,
            capacityIsDemo: slot.type === 'placement',      // real capacity not supplied yet
            batchStrength: slot.type === 'classroom' ? 65 : null,
            facilities: facilities,
            layout: slot.type === 'placement' ? { rows: 6, cols: 10 } : null,
            status: 'available',                            // 'available' | 'unavailable'
            statusReason: '',
            predefined: true
          });
        });
      });
    });
    return rooms;
  }

  /* ---- Seed: users (DEMO ONLY - easy to change here) ---- */
  var DEMO_PASSWORDS = { student: 'student123', teacher: 'teacher123', admin: 'admin123' };   // DEMO ONLY

  function seedUsers() {
    var users = [];
    var students = [
      ['23IT101', 'Aarav Kumar', 'IT', 2, 'A'], ['22IT064', 'Divya Raman', 'IT', 3, 'A'],
      ['22AD045', 'Meera Nair', 'AIDS', 3, 'A'], ['21AD019', 'Karthik Subramanian', 'AIDS', 4, 'A'],
      ['21EC012', 'Rahul Verma', 'ECE', 4, 'A'], ['23EC088', 'Sneha Iyer', 'ECE', 2, 'A'],
      ['22CS078', 'Priya Sharma', 'CSE', 3, 'A'], ['23CS033', 'Vikram Reddy', 'CSE', 2, 'A'],
      ['24IT001', 'Nisha Patel', 'IT', 1, 'A']            // year 1: out of scope on purpose
    ];
    students.forEach(function (s) {
      users.push({ id: 'stu-' + s[0], role: 'student', loginId: s[0], name: s[1], department: s[2], year: s[3], section: s[4], demoPassword: DEMO_PASSWORDS.student });
    });
    var teacherNames = {
      IT: ['Dr. Lakshmi Narayanan', 'Prof. Arun Prakash', 'Dr. Fatima Begum'],
      AIDS: ['Dr. Suresh Babu', 'Prof. Anjali Menon', 'Dr. Rohit Desai'],
      ECE: ['Dr. Kavitha Rajan', 'Prof. Manoj Pillai', 'Dr. Deepa Krishnan'],
      CSE: ['Dr. Venkatesh Rao', 'Prof. Shalini Gupta', 'Dr. Imran Khan']
    };
    DEPARTMENTS.forEach(function (dept) {
      teacherNames[dept].forEach(function (name, i) {
        var loginId = 'T-' + dept + '-0' + (i + 1);
        users.push({ id: 'tch-' + loginId, role: 'teacher', loginId: loginId, name: name, department: dept, demoPassword: DEMO_PASSWORDS.teacher });
      });
    });
    users.push({ id: 'adm-1', role: 'admin', loginId: 'ADMIN', name: 'Campus Admin Office', demoPassword: DEMO_PASSWORDS.admin });
    var workers = [
      ['9000000001', 'Murugan S', ['Plumbing'], ['A', 'B']],
      ['9000000002', 'Lakshmi P', ['Cleaning'], ['A']],
      ['9000000003', 'Selvi R', ['Cleaning'], ['B']],
      ['9000000004', 'Ravi Electricals', ['Electrician'], ['A', 'B']],
      ['9000000005', 'Ganesh T', ['Carpenter', 'General Maintenance'], ['A', 'B']],
      ['9000000006', 'Imtiaz A', ['AV Technician'], ['A', 'B']],
      ['9000000007', 'Joseph M', ['Lab Technician', 'Network Technician'], ['A']],
      ['9000000008', 'Bala K', ['Lab Technician', 'Network Technician'], ['B']]
    ];
    workers.forEach(function (w, i) {
      users.push({ id: 'wrk-' + (i + 1), role: 'worker', loginId: w[0], phone: w[0], name: w[1], skills: w[2], buildings: w[3] });
    });
    return users;
  }

  /* ---- Seed: demo weekly timetable for every batch in scope ---- */
  var SUBJECTS = {
    IT: { 2: ['Data Structures', 'Discrete Mathematics', 'Digital Logic', 'Object Oriented Programming', 'Environmental Science'],
          3: ['Computer Networks', 'Database Systems', 'Web Technology', 'Operating Systems', 'Software Engineering'],
          4: ['Cloud Computing', 'Information Security', 'Mobile App Development', 'Big Data Analytics', 'Professional Ethics'] },
    AIDS: { 2: ['Probability and Statistics', 'Python for Data Science', 'Data Structures', 'Linear Algebra', 'Database Systems'],
            3: ['Machine Learning', 'Data Visualisation', 'Artificial Intelligence', 'Operating Systems', 'Data Warehousing'],
            4: ['Deep Learning', 'Natural Language Processing', 'Big Data Analytics', 'Reinforcement Learning', 'Professional Ethics'] },
    ECE: { 2: ['Signals and Systems', 'Electronic Devices', 'Network Analysis', 'Digital Electronics', 'Engineering Mathematics III'],
           3: ['Microprocessors', 'Analog Communication', 'Control Systems', 'Digital Signal Processing', 'Electromagnetic Fields'],
           4: ['VLSI Design', 'Wireless Communication', 'Embedded Systems', 'Optical Communication', 'Professional Ethics'] },
    CSE: { 2: ['Data Structures', 'Computer Organisation', 'Discrete Mathematics', 'Object Oriented Programming', 'Engineering Mathematics III'],
           3: ['Design and Analysis of Algorithms', 'Database Systems', 'Operating Systems', 'Computer Networks', 'Theory of Computation'],
           4: ['Compiler Design', 'Distributed Systems', 'Machine Learning', 'Cryptography', 'Professional Ethics'] }
  };

  function seedTimetable(users) {
    var entries = [];
    BUILDINGS.forEach(function (b) {
      var classrooms = ['001', '002', '101', '102', '201', '202'];
      var labs = ['003', '103', '203'];
      var batchIndex = 0;
      b.departments.forEach(function (dept) {
        var teachers = users.filter(function (u) { return u.role === 'teacher' && u.department === dept; });
        YEARS_IN_SCOPE.forEach(function (year, yearIdx) {
          var i = batchIndex++;
          var home = b.id + '-' + classrooms[i];
          var lab = b.id + '-' + labs[i % 3];
          var labDay1 = (i % 5) + 1, labDay2 = ((i + 2) % 5) + 1;
          var placementDay = year === 4 ? (dept === b.departments[0] ? 2 : 4) : 0;
          for (var day = 1; day <= 5; day++) {
            for (var p = 1; p <= 8; p++) {
              var subject = null, room = home;
              if (day === labDay1 && (p === 5 || p === 6)) { subject = SUBJECTS[dept][year][0] + ' Lab'; room = lab; }
              else if (day === labDay2 && (p === 3 || p === 4)) { subject = SUBJECTS[dept][year][1] + ' Lab'; room = lab; }
              else if (day === placementDay && p >= 7) { subject = 'Placement Training'; room = b.id + '-004'; }
              else if (p === 8 && (day + i) % 2 === 0) { continue; }           // free period
              else if (p === 7 && (day + i) % 3 === 0) { continue; }           // free period (library / self study)
              else { subject = SUBJECTS[dept][year][(day * 3 + p + i) % 5]; }
              entries.push({
                day: day, period: p, department: dept, year: year, section: 'A',
                subject: subject, roomCode: room,
                teacherId: teachers[(yearIdx + day) % teachers.length].id,
                teacherName: teachers[(yearIdx + day) % teachers.length].name
              });
            }
          }
        });
      });
    });
    return entries;
  }

  /* ---- Seed: everything ---- */
  function buildSeed() {
    var users = seedUsers();
    var today = todayStr();
    var d1 = workingDay(today, 1), d2 = workingDay(today, 2), d3 = workingDay(today, 3);
    var t = function (loginId) { return users.filter(function (u) { return u.loginId === loginId; })[0]; };
    var hoursAgo = function (h) { return new Date(Date.now() - h * 3600000).toISOString(); };

    var bookings = [
      { id: 'REQ-2001', teacherId: t('T-IT-01').id, teacherName: t('T-IT-01').name, date: d1, periods: [7, 8],
        department: 'IT', year: 3, section: 'A', strength: 65, purpose: 'Computer Networks revision class',
        facilities: ['projector'], notes: 'Needed before the internal assessment.', status: 'pending',
        roomCode: null, decisionReason: '', alternative: null, createdAt: hoursAgo(5), decidedAt: null },
      { id: 'REQ-2002', teacherId: t('T-CSE-02').id, teacherName: t('T-CSE-02').name, date: d2, periods: [8],
        department: 'CSE', year: 2, section: 'A', strength: 65, purpose: 'Guest lecture: careers in open source',
        facilities: ['projector', 'smart_board'], notes: '', status: 'pending',
        roomCode: null, decisionReason: '', alternative: null, createdAt: hoursAgo(2), decidedAt: null },
      { id: 'REQ-2003', teacherId: t('T-AIDS-01').id, teacherName: t('T-AIDS-01').name, date: d2, periods: [7, 8],
        department: 'AIDS', year: 4, section: 'A', strength: 60, purpose: 'Project review presentations',
        facilities: ['projector'], notes: '', status: 'approved',
        roomCode: 'A-002', decisionReason: '', alternative: null, createdAt: hoursAgo(30), decidedAt: hoursAgo(26) },
      { id: 'REQ-2004', teacherId: t('T-IT-01').id, teacherName: t('T-IT-01').name, date: d3, periods: [1, 2],
        department: 'IT', year: 2, section: 'A', strength: 65, purpose: 'Extra Data Structures tutorial',
        facilities: ['computers'], notes: 'Hands-on session if a lab is free.', status: 'declined',
        roomCode: null, decisionReason: 'All labs are in scheduled use during P1 and P2.',
        alternative: { roomCode: 'A-103', date: d3, periods: [7, 8], note: 'Big Lab is free in the last two periods.', state: 'offered' },
        createdAt: hoursAgo(50), decidedAt: hoursAgo(44) }
    ];

    var issues = [
      { id: 'CMP-1001', building: 'A', floor: 0, locationType: 'washroom', roomCode: null,
        category: 'Plumbing', description: 'Tap near the entrance is leaking and the floor is wet.',
        priority: 'High', status: 'Reported', reporterId: 'stu-23IT101', reporterName: 'Aarav Kumar', reporterRole: 'student',
        reporterContact: 'Register ID 23IT101', createdAt: hoursAgo(3) },
      { id: 'CMP-1002', building: 'A', floor: 1, locationType: 'room', roomCode: 'A-101',
        category: 'Projector/Smart Board', description: 'Projector shows a dim, yellow picture.',
        priority: 'Medium', status: 'Accepted', reporterId: t('T-IT-02').id, reporterName: t('T-IT-02').name, reporterRole: 'teacher',
        reporterContact: 'Teacher ID T-IT-02', createdAt: hoursAgo(20), claimedBy: 'wrk-6', claimedByName: 'Imtiaz A', claimedAt: hoursAgo(18) },
      { id: 'CMP-1003', building: 'B', floor: 2, locationType: 'room', roomCode: 'B-202',
        category: 'Furniture', description: 'Two desks in the last row have broken seats.',
        priority: 'Low', status: 'Reported', reporterId: 'stu-22CS078', reporterName: 'Priya Sharma', reporterRole: 'student',
        reporterContact: 'Register ID 22CS078', createdAt: hoursAgo(26) },
      { id: 'CMP-1004', building: 'B', floor: 0, locationType: 'room', roomCode: 'B-003',
        category: 'Computer/Lab Equipment', description: 'Four workstations in row 3 do not start.',
        priority: 'Medium', status: 'Finished', reporterId: t('T-CSE-01').id, reporterName: t('T-CSE-01').name, reporterRole: 'teacher',
        reporterContact: 'Teacher ID T-CSE-01', createdAt: hoursAgo(72), claimedBy: 'wrk-8', claimedByName: 'Bala K',
        claimedAt: hoursAgo(70), startedAt: hoursAgo(69), finishedAt: hoursAgo(66),
        workNote: 'Replaced two power supplies and reseated RAM on two machines.', adminCleared: true },
      { id: 'CMP-1005', building: 'B', floor: 1, locationType: 'room', roomCode: 'B-101',
        category: 'Electrical', description: 'Tube lights on the left side keep flickering.',
        priority: 'Medium', status: 'Reported', reporterId: 'stu-21EC012', reporterName: 'Rahul Verma', reporterRole: 'student',
        reporterContact: 'Register ID 21EC012', createdAt: hoursAgo(1) }
    ];
    issues.forEach(function (issue) {
      issue.requiredSkills = routeSkills(issue.category, issue.locationType);
      issue.image = null; issue.completionImage = null;
      issue.claimedBy = issue.claimedBy || null; issue.claimedByName = issue.claimedByName || null;
      issue.claimedAt = issue.claimedAt || null; issue.startedAt = issue.startedAt || null; issue.finishedAt = issue.finishedAt || null;
      issue.workNote = issue.workNote || ''; issue.adminCleared = !!issue.adminCleared; issue.roomBlocked = false;
      issue.updates = [{ at: issue.createdAt, text: 'Reported by ' + issue.reporterName }];
      if (issue.claimedAt) issue.updates.push({ at: issue.claimedAt, text: 'Accepted by ' + issue.claimedByName });
      if (issue.startedAt) issue.updates.push({ at: issue.startedAt, text: 'Work in progress' });
      if (issue.finishedAt) issue.updates.push({ at: issue.finishedAt, text: 'Marked Finished by ' + issue.claimedByName });
    });

    return {
      version: 1,
      seededAt: nowIso(),
      counters: { booking: 2004, issue: 1005, notification: 5000, activity: 7000 },
      users: users,
      rooms: seedRooms(),
      timetable: seedTimetable(users),
      bookings: bookings,
      issues: issues,
      notifications: [
        { id: 'NTF-5000', audience: { type: 'role', role: 'admin' }, title: '2 booking requests are waiting',
          body: 'Open Booking Requests to allocate rooms.', kind: 'booking', createdAt: hoursAgo(2), deliverAt: null, readBy: [] },
        { id: 'NTF-4999', audience: { type: 'all' }, title: 'Welcome to the Classroom Management demo',
          body: 'All records are sample data stored in this browser only.', kind: 'info', createdAt: hoursAgo(80), deliverAt: null, readBy: [] }
      ],
      activity: [
        { id: 'ACT-7000', at: hoursAgo(1), text: 'CMP-1005 reported: Electrical at B-101' },
        { id: 'ACT-6999', at: hoursAgo(2), text: 'REQ-2002 submitted by Prof. Shalini Gupta' },
        { id: 'ACT-6998', at: hoursAgo(3), text: 'CMP-1001 reported: Plumbing at Building A ground-floor washroom' },
        { id: 'ACT-6997', at: hoursAgo(26), text: 'REQ-2003 approved: A-002 for AIDS Year 4' }
      ]
    };
  }

  /* ------------------------------------------------------------------ */
  /* 6. MOCK SERVER - stands in for FastAPI while USE_MOCK_DATA is true   */
  /*    Every rule here must also be enforced by the real backend.        */
  /* ------------------------------------------------------------------ */
  function findRoom(code) { return db.rooms.filter(function (r) { return r.code === code; })[0] || null; }
  function findUser(id) { return db.users.filter(function (u) { return u.id === id; })[0] || null; }
  function findIssue(id) { return db.issues.filter(function (x) { return x.id === id; })[0] || null; }
  function findBooking(id) { return db.bookings.filter(function (x) { return x.id === id; })[0] || null; }
  function publicUser(u) { var copy = clone(u); delete copy.demoPassword; return copy; }
  function intersects(a, b) { return (a || []).some(function (x) { return (b || []).indexOf(x) !== -1; }); }
  function require(condition, status, message, data) { if (!condition) throw new ApiError(status, message, data); }

  function issueLocationKey(issue) {
    return issue.locationType === 'washroom' ? issue.building + '-F' + issue.floor + '-WASHROOM' : issue.roomCode;
  }
  function issueLocationLabel(issue) {
    if (issue.locationType === 'washroom') return buildingName(issue.building) + ' · ' + floorName(issue.floor) + ' washroom';
    var room = findRoom(issue.roomCode);
    return issue.roomCode + (room ? ' · ' + room.name : '');
  }
  function isActiveIssue(issue) { return issue.status !== 'Finished'; }
  function presentIssue(issue) {
    var copy = clone(issue);
    copy.locationKey = issueLocationKey(issue);
    copy.locationLabel = issueLocationLabel(issue);
    copy.latestUpdate = issue.updates[issue.updates.length - 1];
    return copy;
  }
  function presentBooking(b) {
    var copy = clone(b);
    var room = b.roomCode ? findRoom(b.roomCode) : null;
    copy.room = room ? { code: room.code, name: room.name, building: room.building, floor: room.floor } : null;
    return copy;
  }

  function notify(audience, title, body, kind, deliverAt) {
    db.notifications.unshift({
      id: nextId('notification', 'NTF'), audience: audience, title: title, body: body, kind: kind || 'info',
      createdAt: nowIso(), deliverAt: deliverAt || null, readBy: []
    });
    if (db.notifications.length > 200) db.notifications.length = 200;
  }
  function logActivity(text) {
    db.activity.unshift({ id: nextId('activity', 'ACT'), at: nowIso(), text: text });
    if (db.activity.length > 60) db.activity.length = 60;
  }
  function audienceMatches(a, user) {
    if (!a || !user) return false;
    if (a.type === 'all') return true;
    if (a.type === 'role') return user.role === a.role;
    if (a.type === 'user') return user.id === a.userId;
    if (a.type === 'batch') return user.role === 'student' && user.department === a.department && Number(user.year) === Number(a.year) && user.section === a.section;
    if (a.type === 'workers') return user.role === 'worker' && intersects(user.skills, a.skills) && (user.buildings || []).indexOf(a.building) !== -1;
    return false;
  }

  /** What is a room doing on a date + period? Only APPROVED bookings block a room. */
  function roomStateAt(room, date, period, excludeBookingId) {
    if (room.status === 'unavailable') {
      return { state: 'blocked', detail: room.statusReason || 'Temporarily unavailable' };
    }
    var booking = db.bookings.filter(function (b) {
      return b.status === 'approved' && b.roomCode === room.code && b.date === date &&
        b.periods.indexOf(Number(period)) !== -1 && b.id !== excludeBookingId;
    })[0];
    if (booking) {
      return { state: 'booked', detail: booking.purpose + ' · ' + booking.teacherName, bookingId: booking.id };
    }
    var day = weekday(date);
    var lesson = db.timetable.filter(function (e) { return e.roomCode === room.code && e.day === day && e.period === Number(period); })[0];
    if (lesson) {
      return { state: 'class', detail: lesson.department + ' Year ' + lesson.year + '-' + lesson.section + ' · ' + lesson.subject };
    }
    return { state: 'available', detail: 'Free' };
  }
  function activeIssuesForRoom(code) {
    return db.issues.filter(function (i) { return i.locationType === 'room' && i.roomCode === code && (isActiveIssue(i) || (i.status === 'Finished' && !i.adminCleared && i.roomBlocked)); });
  }
  function upcomingBookingsForRoom(code) {
    var today = todayStr();
    return db.bookings.filter(function (b) { return b.status === 'approved' && b.roomCode === code && b.date >= today; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.periods[0] - b.periods[0]; });
  }

  /** Full suitability check of one room for one request. */
  function checkRoom(room, c) {
    var conflicts = [];
    (c.periods || []).forEach(function (p) {
      var s = roomStateAt(room, c.date, p, c.excludeBookingId);
      if (s.state !== 'available') conflicts.push({ period: p, state: s.state, detail: s.detail });
    });
    var missing = (c.facilities || []).filter(function (f) { return room.facilities.indexOf(f) === -1; });
    var capacityOk = room.capacity >= Number(c.strength || 0);
    var isHome = c.department ? room.building === homeBuilding(c.department) : true;
    // Ranking: free first, then big enough, then facilities, then the home building.
    // Ordinary classrooms are preferred when no computers are needed, so labs stay free for lab work.
    var keepsLabsFree = room.type === 'classroom' && (c.facilities || []).indexOf('computers') === -1;
    var score = (conflicts.length ? 0 : 100) + (capacityOk ? 40 : 0) + (missing.length ? 0 : 30) + (isHome ? 20 : 0) + (keepsLabsFree ? 8 : 0);
    return {
      room: clone(room), free: conflicts.length === 0, conflicts: conflicts, capacityOk: capacityOk,
      missingFacilities: missing, homeBuilding: isHome, suitable: conflicts.length === 0 && capacityOk && missing.length === 0,
      activeIssues: activeIssuesForRoom(room.code).map(presentIssue), score: score
    };
  }

  function validateRoomFields(room, patch) {
    if (patch.capacity !== undefined) {
      var cap = Number(patch.capacity);
      require(Number.isInteger(cap) && cap >= 1 && cap <= 500, 422, 'Capacity must be a whole number between 1 and 500.');
    }
    if (patch.facilities !== undefined) {
      require(Array.isArray(patch.facilities), 422, 'Facilities must be a list.');
      patch.facilities.forEach(function (f) {
        require(FACILITIES.some(function (x) { return x.id === f; }), 422, 'Unknown facility: ' + f);
      });
      require(!(room.type === 'classroom' && patch.facilities.indexOf('ac') !== -1), 422, 'Ordinary classrooms do not have AC.');
    }
    if (patch.status !== undefined) require(['available', 'unavailable'].indexOf(patch.status) !== -1, 422, 'Unknown room status.');
    if (patch.layout) {
      var r = Number(patch.layout.rows), c = Number(patch.layout.cols);
      require(Number.isInteger(r) && r >= 1 && r <= 15 && Number.isInteger(c) && c >= 1 && c <= 15, 422, 'Rows and seats per row must be between 1 and 15.');
    }
  }

  var MockServer = {
    /* ---------- auth (DEMO ONLY: FastAPI must verify real credentials) ---------- */
    login: function (role, credentials) {
      var id = String(credentials.id || '').trim();
      require(['student', 'teacher', 'admin', 'worker'].indexOf(role) !== -1, 400, 'Unknown role.');
      var user;
      if (role === 'worker') {
        var phone = id.replace(/\D/g, '').slice(-10);
        user = db.users.filter(function (u) { return u.role === 'worker' && u.phone === phone; })[0];
        require(user, 401, 'This phone number is not registered as a worker.');
      } else {
        user = db.users.filter(function (u) { return u.role === role && u.loginId.toUpperCase() === id.toUpperCase(); })[0];
        require(user && user.demoPassword === credentials.password, 401, 'The ID or password is not correct.');
      }
      return { token: 'demo-token-' + user.id, user: publicUser(user) };
    },
    demoAccounts: function (role) {
      var list = db.users.filter(function (u) { return u.role === role; });
      if (role === 'teacher') list = list.filter(function (u) { return /-01$/.test(u.loginId); });
      return list.map(function (u) {
        var hint = role === 'student' ? u.department + ' · Year ' + u.year : role === 'teacher' ? u.department : role === 'worker' ? u.skills.join(', ') : 'Shared admin account';
        return { id: u.loginId, password: u.demoPassword || null, name: u.name, hint: hint };
      });
    },

    /* ---------- classrooms ---------- */
    classrooms: function (f) {
      f = f || {};
      var q = String(f.search || '').trim().toLowerCase();
      return db.rooms.filter(function (r) {
        if (f.building && r.building !== f.building) return false;
        if (f.floor !== undefined && f.floor !== '' && f.floor !== null && r.floor !== Number(f.floor)) return false;
        if (f.type && r.type !== f.type) return false;
        if (f.status && r.status !== f.status) return false;
        if (q && (r.code + ' ' + r.name + ' ' + ROOM_TYPES[r.type]).toLowerCase().indexOf(q) === -1) return false;
        return true;
      }).sort(function (a, b) { return a.code < b.code ? -1 : 1; });
    },
    classroom: function (code) {
      var room = findRoom(code); require(room, 404, 'Room ' + code + ' was not found.'); return room;
    },
    classroomDetail: function (code, date) {
      var room = MockServer.classroom(code);
      date = date || todayStr();
      return {
        room: room,
        date: date,
        periods: PERIODS.map(function (p) { var s = roomStateAt(room, date, p.id); s.period = p.id; return s; }),
        activeIssues: activeIssuesForRoom(code).map(presentIssue),
        upcomingBookings: upcomingBookingsForRoom(code).map(presentBooking)
      };
    },
    createClassroom: function (data) {
      var code = String(data.code || '').trim().toUpperCase();
      require(/^[AB]-[0-2]\d{2}$/.test(code), 422, 'Room code must look like A-005 or B-104 (building, floor digit 0–2, two-digit room number).');
      require(!findRoom(code), 409, 'Room ' + code + ' already exists.');
      require(String(data.name || '').trim().length >= 2, 422, 'Please give the room a name.');
      require(ROOM_TYPES[data.type], 422, 'Please choose a room type.');
      var room = {
        code: code, building: code.charAt(0), floor: Number(code.charAt(2)), number: code.slice(2),
        name: String(data.name).trim(), type: data.type, capacity: Number(data.capacity), capacityIsDemo: false,
        batchStrength: data.type === 'classroom' ? 65 : null, facilities: data.facilities || [],
        layout: data.type === 'placement' || data.type === 'other' ? { rows: 5, cols: 8 } : null,
        status: 'available', statusReason: '', predefined: false
      };
      validateRoomFields(room, { capacity: room.capacity, facilities: room.facilities });
      db.rooms.push(room);
      logActivity('Room ' + code + ' added by admin');
      saveDb();
      return room;
    },
    updateClassroom: function (code, patch) {
      var room = MockServer.classroom(code);
      validateRoomFields(room, patch);
      if (patch.capacity !== undefined) { room.capacity = Number(patch.capacity); if (patch.capacityIsDemo === undefined && room.capacityIsDemo) room.capacityIsDemo = false; }
      if (patch.capacityIsDemo !== undefined) room.capacityIsDemo = !!patch.capacityIsDemo;
      if (patch.facilities !== undefined) room.facilities = patch.facilities.slice();
      if (patch.layout) room.layout = { rows: Number(patch.layout.rows), cols: Number(patch.layout.cols) };
      if (patch.name !== undefined && !room.predefined) room.name = String(patch.name).trim() || room.name;
      if (patch.status !== undefined && patch.status !== room.status) {
        room.status = patch.status;
        room.statusReason = patch.status === 'unavailable' ? (String(patch.statusReason || '').trim() || 'Marked unavailable by admin') : '';
        logActivity('Room ' + code + ' marked ' + (room.status === 'available' ? 'available' : 'temporarily unavailable'));
      } else if (patch.statusReason !== undefined && room.status === 'unavailable') {
        room.statusReason = String(patch.statusReason).trim();
      }
      saveDb();
      return room;
    },
    deleteClassroom: function (code) {
      var room = MockServer.classroom(code);
      require(!room.predefined, 403, 'Predefined rooms are part of the campus layout and cannot be removed.');
      require(upcomingBookingsForRoom(code).length === 0, 409, 'This room has upcoming approved bookings. Reassign or cancel them first.');
      db.rooms = db.rooms.filter(function (r) { return r.code !== code; });
      logActivity('Room ' + code + ' removed by admin');
      saveDb();
      return { deleted: code };
    },
    availability: function (q) {
      require(isValidDateStr(q.date), 422, 'Please choose a valid date.');
      require(getPeriod(q.period), 422, 'Please choose a period.');
      return MockServer.classrooms({ building: q.building, floor: q.floor, type: q.type, search: q.search }).map(function (room) {
        var s = roomStateAt(room, q.date, q.period);
        return { room: room, state: s.state, detail: s.detail, activeIssues: activeIssuesForRoom(room.code).map(presentIssue) };
      });
    },
    roomMatches: function (criteria) {
      require(isValidDateStr(criteria.date), 422, 'Please choose a valid date.');
      require((criteria.periods || []).length > 0, 422, 'Please choose at least one period.');
      return db.rooms.map(function (room) { return checkRoom(room, criteria); })
        .sort(function (a, b) { return b.score - a.score || (a.room.code < b.room.code ? -1 : 1); });
    },

    /* ---------- timetable ---------- */
    timetable: function (q) {
      return db.timetable.filter(function (e) {
        return e.department === q.department && e.year === Number(q.year) && e.section === q.section;
      });
    },
    teacherSchedule: function (teacherId) {
      return db.timetable.filter(function (e) { return e.teacherId === teacherId; });
    },

    /* ---------- booking requests ---------- */
    bookings: function (f) {
      f = f || {};
      return db.bookings.filter(function (b) {
        if (f.teacherId && b.teacherId !== f.teacherId) return false;
        if (f.status && b.status !== f.status) return false;
        if (f.roomCode && b.roomCode !== f.roomCode) return false;
        if (f.fromDate && b.date < f.fromDate) return false;
        return true;
      }).sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; }).map(presentBooking);
    },
    createBooking: function (data) {
      var teacher = findUser(data.teacherId);
      require(teacher && teacher.role === 'teacher', 403, 'Only teachers can request classrooms.');
      require(isValidDateStr(data.date), 422, 'Please choose a valid date.');
      require(data.date >= todayStr(), 422, 'The date cannot be in the past.');
      require(!isWeekend(data.date), 422, 'Classes run Monday to Friday. Please choose a working day.');
      var periods = (data.periods || []).map(Number).filter(function (p, i, arr) { return getPeriod(p) && arr.indexOf(p) === i; }).sort(function (a, b) { return a - b; });
      require(periods.length > 0, 422, 'Please choose at least one period.');
      require(DEPARTMENTS.indexOf(data.department) !== -1, 422, 'Please choose a department.');
      require(YEARS_IN_SCOPE.indexOf(Number(data.year)) !== -1, 422, 'Year must be 2, 3 or 4.');
      require(String(data.section || '').trim(), 422, 'Please enter a section.');
      var strength = Number(data.strength);
      require(Number.isInteger(strength) && strength >= 1 && strength <= 200, 422, 'Expected strength must be a whole number between 1 and 200.');
      require(String(data.purpose || '').trim().length >= 3, 422, 'Please describe the purpose or subject.');
      var clash = db.bookings.filter(function (b) {
        return b.teacherId === teacher.id && b.date === data.date && (b.status === 'pending' || b.status === 'approved') && intersects(b.periods, periods);
      })[0];
      require(!clash, 409, 'You already have request ' + (clash && clash.id) + ' for one of these periods on this date.', { existing: clash && presentBooking(clash) });

      var booking = {
        id: nextId('booking', 'REQ'), teacherId: teacher.id, teacherName: teacher.name, date: data.date, periods: periods,
        department: data.department, year: Number(data.year), section: String(data.section).trim().toUpperCase(), strength: strength,
        purpose: String(data.purpose).trim(), facilities: (data.facilities || []).slice(), notes: String(data.notes || '').trim(),
        status: 'pending', roomCode: null, decisionReason: '', alternative: null, createdAt: nowIso(), decidedAt: null
      };
      db.bookings.push(booking);
      notify({ type: 'role', role: 'admin' }, 'New classroom request ' + booking.id,
        teacher.name + ' needs a room on ' + formatDate(booking.date) + ' (' + periodsLabel(periods) + ') for ' + strength + ' students.', 'booking');
      logActivity(booking.id + ' submitted by ' + teacher.name);
      saveDb();
      return presentBooking(booking);
    },
    /** One PATCH endpoint, several actions (payload.action). */
    updateBooking: function (id, payload) {
      var b = findBooking(id);
      require(b, 404, 'Request ' + id + ' was not found.');
      var action = payload.action;
      var batch = { type: 'batch', department: b.department, year: b.year, section: b.section };
      var teacherAudience = { type: 'user', userId: b.teacherId };

      // Shared by approve / reassign / accept_alternative: the final room must really be free and big enough.
      function allocate(roomCode, date, periods, allowMissingFacilities) {
        var room = findRoom(roomCode);
        require(room, 422, 'Please choose a room.');
        var check = checkRoom(room, { date: date, periods: periods, strength: b.strength, facilities: b.facilities, department: b.department, excludeBookingId: b.id });
        require(check.free, 409, room.code + ' is not free: ' + check.conflicts.map(function (c) { return 'P' + c.period + ' (' + c.detail + ')'; }).join(', ') + '.', { conflicts: check.conflicts });
        require(check.capacityOk, 422, room.code + ' holds ' + room.capacity + ' but ' + b.strength + ' students are expected.', { reason: 'capacity' });
        require(check.missingFacilities.length === 0 || allowMissingFacilities, 422,
          room.code + ' does not have: ' + check.missingFacilities.map(facilityLabel).join(', ') + '.', { reason: 'facilities', missingFacilities: check.missingFacilities });
        b.roomCode = room.code; b.date = date; b.periods = periods.slice().sort(function (x, y) { return x - y; });
        return room;
      }
      var where = function () { return b.roomCode + ' on ' + formatDate(b.date) + ' (' + periodsLabel(b.periods) + ')'; };

      if (action === 'approve') {
        require(b.status === 'pending', 409, 'This request has already been decided.');
        allocate(payload.roomCode, b.date, b.periods, payload.allowMissingFacilities);
        b.status = 'approved'; b.decidedAt = nowIso(); b.decisionReason = String(payload.note || '').trim();
        notify(teacherAudience, 'Request ' + b.id + ' approved', 'Room ' + where() + ' is allocated for "' + b.purpose + '".', 'booking');
        notify(batch, 'Extra class scheduled', b.purpose + ' with ' + b.teacherName + ' in ' + where() + '.', 'booking');
        logActivity(b.id + ' approved: ' + b.roomCode + ' for ' + b.department + ' Year ' + b.year);
      } else if (action === 'decline' || action === 'suggest') {
        require(b.status === 'pending', 409, 'This request has already been decided.');
        var reason = String(payload.reason || '').trim();
        require(reason.length >= 3, 422, 'A reason is required when a request is not approved.');
        var alt = null;
        if (action === 'suggest') {
          var altRoom = findRoom(payload.roomCode);
          require(altRoom, 422, 'Please choose the alternative room.');
          var altDate = payload.date || b.date;
          var altPeriods = (payload.periods && payload.periods.length ? payload.periods : b.periods).map(Number);
          require(isValidDateStr(altDate) && altDate >= todayStr() && !isWeekend(altDate), 422, 'The alternative date must be a coming working day.');
          var altCheck = checkRoom(altRoom, { date: altDate, periods: altPeriods, strength: b.strength, facilities: [], excludeBookingId: b.id });
          require(altCheck.free, 409, altRoom.code + ' is not free in the suggested periods: ' + altCheck.conflicts.map(function (c) { return 'P' + c.period; }).join(', ') + '.', { conflicts: altCheck.conflicts });
          require(altCheck.capacityOk, 422, altRoom.code + ' is too small for ' + b.strength + ' students.');
          alt = { roomCode: altRoom.code, date: altDate, periods: altPeriods.sort(function (x, y) { return x - y; }), note: String(payload.note || '').trim(), state: 'offered' };
        }
        b.status = 'declined'; b.decisionReason = reason; b.alternative = alt; b.decidedAt = nowIso();
        notify(teacherAudience, 'Request ' + b.id + (alt ? ': alternative suggested' : ' declined'),
          reason + (alt ? ' Suggested: ' + alt.roomCode + ' on ' + formatDate(alt.date) + ' (' + periodsLabel(alt.periods) + ').' : ''), 'booking');
        logActivity(b.id + (alt ? ' declined with alternative ' + alt.roomCode : ' declined'));
      } else if (action === 'accept_alternative') {
        require(b.status === 'declined' && b.alternative && b.alternative.state === 'offered', 409, 'There is no open alternative for this request.');
        // The suggested slot is not held: check again that it is still free.
        allocate(b.alternative.roomCode, b.alternative.date, b.alternative.periods, true);
        b.alternative.state = 'accepted'; b.status = 'approved'; b.decidedAt = nowIso();
        notify({ type: 'role', role: 'admin' }, 'Alternative accepted for ' + b.id, b.teacherName + ' accepted ' + where() + '.', 'booking');
        notify(batch, 'Extra class scheduled', b.purpose + ' with ' + b.teacherName + ' in ' + where() + '.', 'booking');
        logActivity(b.id + ' approved after teacher accepted alternative ' + b.roomCode);
      } else if (action === 'reject_alternative') {
        require(b.alternative && b.alternative.state === 'offered', 409, 'There is no open alternative for this request.');
        b.alternative.state = 'dismissed';
        logActivity(b.id + ': teacher did not take the suggested alternative');
      } else if (action === 'reassign') {
        require(b.status === 'approved', 409, 'Only approved bookings can be moved to another room.');
        var oldRoom = b.roomCode;
        allocate(payload.roomCode, b.date, b.periods, true);
        var why = String(payload.reason || '').trim();
        notify(teacherAudience, 'Room changed for ' + b.id, 'Your booking moved from ' + oldRoom + ' to ' + where() + '.' + (why ? ' Reason: ' + why : ''), 'booking');
        notify(batch, 'Room change', b.purpose + ' is now in ' + where() + ' (was ' + oldRoom + ').', 'booking');
        logActivity(b.id + ' moved from ' + oldRoom + ' to ' + b.roomCode);
      } else if (action === 'cancel') {
        require(b.status === 'approved' || b.status === 'pending', 409, 'This request can no longer be cancelled.');
        var cancelReason = String(payload.reason || '').trim();
        require(cancelReason.length >= 3 || payload.byTeacher, 422, 'Please give a reason for the cancellation.');
        var wasApproved = b.status === 'approved';
        var place = wasApproved ? where() : formatDate(b.date) + ' (' + periodsLabel(b.periods) + ')';
        b.status = 'cancelled'; b.decisionReason = cancelReason || 'Withdrawn by the teacher'; b.decidedAt = nowIso();
        if (payload.byTeacher) {
          notify({ type: 'role', role: 'admin' }, 'Request ' + b.id + ' withdrawn', b.teacherName + ' withdrew the request for ' + place + '.', 'booking');
        } else {
          notify(teacherAudience, 'Booking ' + b.id + ' cancelled', 'Your booking for ' + place + ' was cancelled. Reason: ' + cancelReason, 'booking');
        }
        if (wasApproved) notify(batch, 'Class cancelled', b.purpose + ' in ' + place + ' is cancelled.' + (cancelReason ? ' Reason: ' + cancelReason : ''), 'booking');
        logActivity(b.id + ' cancelled');
      } else {
        throw new ApiError(400, 'Unknown booking action.');
      }
      saveDb();
      return presentBooking(b);
    },

    /* ---------- maintenance ---------- */
    issues: function (f) {
      f = f || {};
      return db.issues.filter(function (i) {
        if (f.reporterId && i.reporterId !== f.reporterId) return false;
        if (f.priority && i.priority !== f.priority) return false;
        if (f.category && i.category !== f.category) return false;
        if (f.building && i.building !== f.building) return false;
        if (f.floor !== undefined && f.floor !== '' && f.floor !== null && i.floor !== Number(f.floor)) return false;
        if (f.status && i.status !== f.status) return false;
        if (f.location && issueLocationKey(i) !== f.location) return false;
        if (f.active && !isActiveIssue(i)) return false;
        return true;
      }).sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; }).map(presentIssue);
    },
    issue: function (id) {
      var issue = findIssue(id); require(issue, 404, 'Complaint ' + id + ' was not found.');
      var out = presentIssue(issue);
      out.affectedBookings = issue.locationType === 'room' ? upcomingBookingsForRoom(issue.roomCode).map(presentBooking) : [];
      var room = issue.roomCode ? findRoom(issue.roomCode) : null;
      out.roomStatus = room ? room.status : null;
      return out;
    },
    createIssue: function (data) {
      var reporter = data.reporter || {};
      require(reporter.id && findUser(reporter.id), 401, 'Please log in again.');
      require(BUILDINGS.some(function (b) { return b.id === data.building; }), 422, 'Please choose a building.');
      require(FLOORS.some(function (f) { return f.id === Number(data.floor); }), 422, 'Please choose a floor.');
      require(data.locationType === 'room' || data.locationType === 'washroom', 422, 'Please choose a room or the washroom.');
      require(ISSUE_CATEGORIES.indexOf(data.category) !== -1, 422, 'Please choose an issue category.');
      require(String(data.description || '').trim().length >= 10, 422, 'Please describe the problem in at least 10 characters.');
      var priority = PRIORITIES.indexOf(data.priority) !== -1 ? data.priority : 'Medium';
      var issue = {
        building: data.building, floor: Number(data.floor), locationType: data.locationType,
        roomCode: data.locationType === 'room' ? data.roomCode : null, category: data.category
      };
      if (issue.locationType === 'room') {
        var room = findRoom(issue.roomCode);
        require(room && room.building === issue.building && room.floor === issue.floor, 422, 'Please choose a room on the selected floor.');
      }
      // DUPLICATE RULE: one active report per location + category. Backend answers HTTP 409 with the existing report.
      var key = issueLocationKey(issue);
      var existing = db.issues.filter(function (i) { return isActiveIssue(i) && issueLocationKey(i) === key && i.category === issue.category; })[0];
      if (existing) throw new ApiError(409, 'This issue has already been reported.', { existing: presentIssue(existing) });

      issue.id = nextId('issue', 'CMP');
      issue.description = String(data.description).trim();
      issue.priority = priority;
      issue.status = 'Reported';
      issue.reporterId = reporter.id; issue.reporterName = reporter.name; issue.reporterRole = reporter.role; issue.reporterContact = reporter.contact || '';
      issue.image = data.imagePreview || null;          // demo: small preview kept in this browser only, nothing is uploaded
      issue.completionImage = null;
      issue.requiredSkills = routeSkills(issue.category, issue.locationType);
      issue.claimedBy = null; issue.claimedByName = null; issue.claimedAt = null; issue.startedAt = null; issue.finishedAt = null;
      issue.workNote = ''; issue.adminCleared = false; issue.roomBlocked = false;
      issue.createdAt = nowIso();
      issue.updates = [{ at: issue.createdAt, text: 'Reported by ' + reporter.name }];
      db.issues.push(issue);

      var label = issueLocationLabel(issue);
      // Only workers with a matching skill AND building coverage hear about it.
      notify({ type: 'workers', skills: issue.requiredSkills, building: issue.building }, 'New job: ' + issue.category,
        label + ' · ' + priority + ' priority. Open Available Jobs to accept it.', 'job');
      if (priority === 'Critical' || priority === 'High') {
        notify({ type: 'role', role: 'admin' }, (priority === 'Critical' ? 'CRITICAL issue ' : 'High-priority issue ') + issue.id,
          issue.category + ' at ' + label + ': ' + issue.description, priority === 'Critical' ? 'critical' : 'issue');
      }
      logActivity(issue.id + ' reported: ' + issue.category + ' at ' + label + (priority === 'Critical' ? ' (CRITICAL)' : ''));
      saveDb();
      return presentIssue(issue);
    },
    /** Admin corrections: priority, category, routing skills, block / unblock, confirm room is safe. */
    updateIssue: function (id, patch) {
      var issue = findIssue(id); require(issue, 404, 'Complaint ' + id + ' was not found.');
      var room = issue.roomCode ? findRoom(issue.roomCode) : null;
      var stamp = function (text) { issue.updates.push({ at: nowIso(), text: text }); };
      if (patch.priority !== undefined && patch.priority !== issue.priority) {
        require(PRIORITIES.indexOf(patch.priority) !== -1, 422, 'Unknown priority.');
        issue.priority = patch.priority; stamp('Priority set to ' + issue.priority + ' by admin');
        if (issue.priority === 'Critical') logActivity(issue.id + ' raised to CRITICAL');
      }
      if (patch.category !== undefined && patch.category !== issue.category) {
        require(ISSUE_CATEGORIES.indexOf(patch.category) !== -1, 422, 'Unknown category.');
        var key = issueLocationKey(issue);
        var dup = db.issues.filter(function (i) { return i.id !== issue.id && isActiveIssue(i) && issueLocationKey(i) === key && i.category === patch.category; })[0];
        require(!dup, 409, 'Complaint ' + (dup && dup.id) + ' already covers ' + patch.category + ' at this location.', { existing: dup && presentIssue(dup) });
        issue.category = patch.category; stamp('Category corrected to ' + issue.category);
        if (patch.requiredSkills === undefined) issue.requiredSkills = routeSkills(issue.category, issue.locationType);
      }
      if (patch.requiredSkills !== undefined) {
        require(Array.isArray(patch.requiredSkills) && patch.requiredSkills.length > 0, 422, 'Choose at least one skill group.');
        patch.requiredSkills.forEach(function (s) { require(WORKER_SKILLS.indexOf(s) !== -1, 422, 'Unknown skill: ' + s); });
        if (patch.requiredSkills.slice().sort().join() !== issue.requiredSkills.slice().sort().join()) {
          issue.requiredSkills = patch.requiredSkills.slice(); stamp('Routing changed to ' + issue.requiredSkills.join(' + '));
          if (issue.status === 'Reported') {
            notify({ type: 'workers', skills: issue.requiredSkills, building: issue.building }, 'New job: ' + issue.category,
              issueLocationLabel(issue) + ' · ' + issue.priority + ' priority.', 'job');
          }
        }
      }
      if (patch.blockRoom !== undefined) {
        require(room, 422, 'Only rooms can be blocked. Washrooms are handled with campus notices.');
        if (patch.blockRoom) {
          room.status = 'unavailable'; room.statusReason = 'Blocked for ' + issue.id + ' (' + issue.category + ')';
          issue.roomBlocked = true; stamp('Room blocked by admin'); logActivity(room.code + ' blocked for ' + issue.id);
        } else {
          room.status = 'available'; room.statusReason = ''; issue.roomBlocked = false;
          stamp('Room unblocked by admin'); logActivity(room.code + ' unblocked');
        }
      }
      if (patch.adminCleared) {
        require(issue.status === 'Finished', 409, 'The worker has not marked this job Finished yet.');
        issue.adminCleared = true; issue.roomBlocked = false; stamp('Admin confirmed the room is safe and available');
        if (room) {
          room.status = 'available'; room.statusReason = '';
          notify({ type: 'role', role: 'teacher' }, room.code + ' is available again', issue.category + ' issue ' + issue.id + ' is resolved.', 'issue');
          logActivity(room.code + ' confirmed safe after ' + issue.id);
        }
      }
      saveDb();
      return MockServer.issue(id);
    },
    /** ATOMIC CLAIM: the first worker wins, everyone else gets HTTP 409. */
    claimIssue: function (id, workerId) {
      var issue = findIssue(id); require(issue, 404, 'This job was not found.');
      var worker = findUser(workerId); require(worker && worker.role === 'worker', 403, 'Only workers can accept jobs.');
      require(issue.status === 'Reported' && !issue.claimedBy, 409, 'Another worker has already accepted this job.', { claimedByName: issue.claimedByName });
      require(intersects(worker.skills, issue.requiredSkills) && worker.buildings.indexOf(issue.building) !== -1, 403, 'This job does not match your skills or buildings.');
      var busy = db.issues.filter(function (i) { return i.claimedBy === worker.id && isActiveIssue(i); })[0];
      require(!busy, 409, 'Finish your current job (' + (busy && busy.id) + ') before accepting a new one.', { activeJob: busy && busy.id });
      issue.claimedBy = worker.id; issue.claimedByName = worker.name; issue.claimedAt = nowIso(); issue.status = 'Accepted';
      issue.updates.push({ at: issue.claimedAt, text: 'Accepted by ' + worker.name });
      notify({ type: 'role', role: 'admin' }, issue.id + ' accepted', worker.name + ' accepted ' + issue.category + ' at ' + issueLocationLabel(issue) + '.', 'issue');
      notify({ type: 'user', userId: issue.reporterId }, 'Your complaint ' + issue.id + ' was accepted', worker.name + ' will attend to it.', 'issue');
      logActivity(issue.id + ' accepted by ' + worker.name);
      saveDb();
      return presentIssue(issue);
    },
    /** Worker moves the job forward: Accepted -> In Progress -> Finished (no skipping, no going back). */
    updateIssueStatus: function (id, payload) {
      var issue = findIssue(id); require(issue, 404, 'This job was not found.');
      require(issue.claimedBy && issue.claimedBy === payload.workerId, 403, 'Only the worker who accepted this job can update it.');
      var allowed = { 'Accepted': 'In Progress', 'In Progress': 'Finished' };
      require(allowed[issue.status] === payload.status, 409, 'A job goes from Accepted to In Progress to Finished.');
      var note = String(payload.note || '').trim();
      require(note.length <= 300, 422, 'Please keep the work note under 300 characters.');
      var label = issueLocationLabel(issue);
      issue.status = payload.status;
      if (note) issue.workNote = note;
      if (payload.status === 'In Progress') {
        issue.startedAt = nowIso();
        issue.updates.push({ at: issue.startedAt, text: 'Work in progress' + (note ? ': ' + note : '') });
        notify({ type: 'user', userId: issue.reporterId }, 'Work started on ' + issue.id, issue.claimedByName + ' is working on it now.', 'issue');
        logActivity(issue.id + ' in progress (' + issue.claimedByName + ')');
      } else {
        issue.finishedAt = nowIso();
        if (payload.photoPreview) issue.completionImage = payload.photoPreview;   // demo preview only
        issue.updates.push({ at: issue.finishedAt, text: 'Marked Finished by ' + issue.claimedByName + (note ? ': ' + note : '') });
        notify({ type: 'user', userId: issue.reporterId }, 'Complaint ' + issue.id + ' is finished', 'The work at ' + label + ' is complete.', 'issue');
        if (issue.locationType === 'washroom') {
          // Common facility: tell the campus, but only at the next scheduled break.
          issue.adminCleared = true;
          var at = nextBreakStart();
          notify({ type: 'all' }, 'Washroom back in service', label + ': ' + issue.category.toLowerCase() + ' issue is resolved.', 'notice', at.toISOString());
          notify({ type: 'role', role: 'admin' }, issue.id + ' finished', issue.claimedByName + ' finished the job at ' + label + '. A campus notice is queued for the next break (' + formatDateTime(at.toISOString()) + ').', 'issue');
        } else {
          notify({ type: 'role', role: 'admin' }, issue.id + ' finished: please check the room', issue.claimedByName + ' finished the job at ' + label + '. Confirm when the room is safe and available.', 'issue');
        }
        logActivity(issue.id + ' finished by ' + issue.claimedByName);
      }
      saveDb();
      return presentIssue(issue);
    },
    workerJobs: function (workerId) {
      var worker = findUser(workerId); require(worker && worker.role === 'worker', 403, 'Only workers have jobs.');
      var order = { Critical: 0, High: 1, Medium: 2, Low: 3 };
      var mine = db.issues.filter(function (i) { return i.claimedBy === worker.id; });
      return {
        available: db.issues.filter(function (i) {
          return i.status === 'Reported' && !i.claimedBy && intersects(worker.skills, i.requiredSkills) && worker.buildings.indexOf(i.building) !== -1;
        }).sort(function (a, b) { return order[a.priority] - order[b.priority] || (a.createdAt < b.createdAt ? -1 : 1); }).map(presentIssue),
        active: mine.filter(isActiveIssue).map(presentIssue),
        completed: mine.filter(function (i) { return i.status === 'Finished'; }).sort(function (a, b) { return a.finishedAt < b.finishedAt ? 1 : -1; }).map(presentIssue)
      };
    },

    /* ---------- workers ---------- */
    workers: function () {
      return db.users.filter(function (u) { return u.role === 'worker'; }).map(function (w) {
        var out = publicUser(w);
        var task = db.issues.filter(function (i) { return i.claimedBy === w.id && isActiveIssue(i); })[0];
        out.currentTask = task ? { id: task.id, category: task.category, status: task.status, locationLabel: issueLocationLabel(task) } : null;
        out.finishedCount = db.issues.filter(function (i) { return i.claimedBy === w.id && i.status === 'Finished'; }).length;
        return out;
      });
    },
    worker: function (id) {
      return MockServer.workers().filter(function (w) { return w.id === id; })[0] || (function () { throw new ApiError(404, 'Worker not found.'); })();
    },
    updateWorker: function (id, patch) {
      var w = findUser(id); require(w && w.role === 'worker', 404, 'Worker not found.');
      if (patch.skills !== undefined) {
        require(Array.isArray(patch.skills) && patch.skills.length > 0, 422, 'A worker needs at least one skill.');
        patch.skills.forEach(function (s) { require(WORKER_SKILLS.indexOf(s) !== -1, 422, 'Unknown skill: ' + s); });
        w.skills = patch.skills.slice();
      }
      if (patch.buildings !== undefined) {
        require(Array.isArray(patch.buildings) && patch.buildings.length > 0, 422, 'A worker must cover at least one building.');
        w.buildings = patch.buildings.slice();
      }
      logActivity('Worker profile updated: ' + w.name);
      saveDb();
      return MockServer.worker(id);
    },

    /* ---------- notifications ---------- */
    notifications: function (user) {
      var now = nowIso();
      return db.notifications.filter(function (n) {
        return audienceMatches(n.audience, user) && (!n.deliverAt || n.deliverAt <= now);
      }).map(function (n) {
        var out = clone(n); out.read = n.readBy.indexOf(user.id) !== -1; out.at = n.deliverAt || n.createdAt; delete out.readBy; return out;
      }).sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 40);
    },
    markRead: function (user, id) {
      var changed = false;
      db.notifications.forEach(function (n) {
        if ((id === null || n.id === id) && audienceMatches(n.audience, user) && n.readBy.indexOf(user.id) === -1) { n.readBy.push(user.id); changed = true; }
      });
      if (changed) saveDb(true);
      return { ok: true };
    },
    queuedNotices: function () {
      var now = nowIso();
      return db.notifications.filter(function (n) { return n.deliverAt && n.deliverAt > now; });
    },

    /* ---------- admin overview ---------- */
    overview: function () {
      var now = periodNow();
      var date = todayStr(), period = now.current || now.next;
      if (!period) { date = workingDay(addDays(date, 1), 0); period = PERIODS[0]; }
      var counts = { available: 0, booked: 0, blocked: 0, inClass: 0 };
      db.rooms.forEach(function (room) {
        var s = roomStateAt(room, date, period.id).state;
        counts[s === 'class' ? 'inClass' : s] += 1;
      });
      var active = db.issues.filter(isActiveIssue);
      var critical = active.filter(function (i) { return i.priority === 'Critical'; });
      return {
        slot: { date: date, period: period.id, label: (date === todayStr() ? 'today' : formatDate(date)) + ', ' + periodLabel(period.id) },
        counts: {
          available: counts.available, booked: counts.booked, blocked: counts.blocked, inClass: counts.inClass,
          pendingRequests: db.bookings.filter(function (b) { return b.status === 'pending'; }).length,
          activeIssues: active.length, criticalIssues: critical.length
        },
        criticalIssues: critical.map(function (i) { return MockServer.issue(i.id); }),
        awaitingRoomCheck: db.issues.filter(function (i) { return i.status === 'Finished' && i.locationType === 'room' && !i.adminCleared; }).map(presentIssue),
        queuedNotices: MockServer.queuedNotices(),
        activity: db.activity.slice(0, 12)
      };
    }
  };

  /* ------------------------------------------------------------------ */
  /* 7. PUBLIC API - the only thing pages call                            */
  /*    Each method: mock implementation  OR  the matching REST request.  */
  /* ------------------------------------------------------------------ */
  function run(mockFn, restFn) {
    if (!CONFIG.USE_MOCK_DATA) return restFn();
    return new Promise(function (resolve, reject) {
      setTimeout(function () {
        try { loadDb(); resolve(clone(mockFn())); }
        catch (err) { reject(err instanceof ApiError ? err : new ApiError(500, err && err.message ? err.message : 'Unexpected error')); }
      }, CONFIG.MOCK_DELAY_MS);
    });
  }
  var E = CONFIG.ENDPOINTS;

  /** Build multipart/form-data for the future image upload endpoint. */
  function toFormData(fields, fileField, file) {
    var fd = new FormData();
    Object.keys(fields).forEach(function (k) {
      var v = fields[k];
      if (v === undefined || v === null) return;
      fd.append(k, typeof v === 'object' ? JSON.stringify(v) : v);
    });
    if (file) fd.append(fileField, file, file.name);
    return fd;
  }

  window.CampusAPI = {
    CONFIG: CONFIG,
    ApiError: ApiError,
    http: http,

    constants: {
      PERIODS: PERIODS, DAY_SCHEDULE: DAY_SCHEDULE, BUILDINGS: BUILDINGS, FLOORS: FLOORS, DEPARTMENTS: DEPARTMENTS,
      YEARS_IN_SCOPE: YEARS_IN_SCOPE, WEEKDAYS: WEEKDAYS, ROOM_TYPES: ROOM_TYPES, FLOOR_LAYOUT: FLOOR_LAYOUT,
      FACILITIES: FACILITIES, ISSUE_CATEGORIES: ISSUE_CATEGORIES, PRIORITIES: PRIORITIES, ISSUE_STATUSES: ISSUE_STATUSES,
      BOOKING_STATUSES: BOOKING_STATUSES, WORKER_SKILLS: WORKER_SKILLS, SKILL_ROUTING: SKILL_ROUTING
    },
    util: {
      todayStr: todayStr, addDays: addDays, weekday: weekday, isWeekend: isWeekend, workingDay: workingDay,
      formatDate: formatDate, formatDateTime: formatDateTime, getPeriod: getPeriod, periodLabel: periodLabel,
      periodsLabel: periodsLabel, floorName: floorName, buildingName: buildingName, facilityLabel: facilityLabel,
      homeBuilding: homeBuilding, batchLabel: batchLabel, periodNow: periodNow, nextBreakStart: nextBreakStart,
      routeSkills: routeSkills, toMinutes: toMinutes
    },

    /* ----- session plumbing used by auth.js ----- */
    setAuthToken: function (token) { authToken = token || null; },
    onUnauthorized: function (fn) { unauthorizedHandler = fn; },
    /** Pages call this to refresh when data changes (this tab or, in demo mode, another tab). */
    onDataChange: function (fn) { changeListeners.push(fn); },
    isMock: function () { return CONFIG.USE_MOCK_DATA; },
    /** Demo only: throw away all stored demo records and start again from the seed. */
    resetDemoData: function () {
      return run(function () { db = buildSeed(); saveDb(); return { ok: true }; },
        function () { return Promise.reject(new ApiError(400, 'Reset is only available with demo data.')); });
    },

    /* ----- auth ----- */
    // POST /api/auth/login  body: { role, id, password }  (worker: { role, id: phone })
    login: function (role, credentials) {
      return run(function () { return MockServer.login(role, credentials); },
        function () { return http.post(E.login, { body: { role: role, id: credentials.id, password: credentials.password || null } }); });
    },
    // Demo helper for the login screen. In real mode nothing is listed.
    getDemoAccounts: function (role) {
      return run(function () { return MockServer.demoAccounts(role); }, function () { return Promise.resolve([]); });
    },

    /* ----- classrooms ----- */
    // GET /api/classrooms?building=&floor=&type=&status=&search=
    getClassrooms: function (filters) {
      return run(function () { return MockServer.classrooms(filters); }, function () { return http.get(E.classrooms, { query: filters }); });
    },
    // GET /api/classrooms/{code}/detail?date=   -> { room, date, periods[], activeIssues[], upcomingBookings[] }
    getClassroomDetail: function (code, date) {
      return run(function () { return MockServer.classroomDetail(code, date); },
        function () { return http.get(E.classroomDetail, { params: { code: code }, query: { date: date } }); });
    },
    // POST /api/classrooms
    createClassroom: function (data) {
      return run(function () { return MockServer.createClassroom(data); }, function () { return http.post(E.classrooms, { body: data }); });
    },
    // PUT /api/classrooms/{code}   body: { capacity, facilities, status, statusReason, layout }
    updateClassroom: function (code, patch) {
      return run(function () { return MockServer.updateClassroom(code, patch); },
        function () { return http.put(E.classroom, { params: { code: code }, body: patch }); });
    },
    // DELETE /api/classrooms/{code}
    deleteClassroom: function (code) {
      return run(function () { return MockServer.deleteClassroom(code); }, function () { return http.del(E.classroom, { params: { code: code } }); });
    },
    // GET /api/classrooms/availability?date=&period=&building=&floor=   -> [{ room, state, detail, activeIssues[] }]
    getAvailability: function (query) {
      return run(function () { return MockServer.availability(query); }, function () { return http.get(E.availability, { query: query }); });
    },
    // GET /api/classrooms/matches?date=&periods=1,2&strength=&facilities=&department=&excludeBookingId=
    getRoomMatches: function (criteria) {
      return run(function () { return MockServer.roomMatches(criteria); }, function () { return http.get(E.roomMatches, { query: criteria }); });
    },

    /* ----- timetable ----- */
    // GET /api/timetable?department=&year=&section=
    getTimetable: function (batch) {
      return run(function () { return MockServer.timetable(batch); },
        function () { return http.get(E.timetable, { query: { department: batch.department, year: batch.year, section: batch.section } }); });
    },
    // GET /api/timetable/teacher/{id}
    getTeacherSchedule: function (teacherId) {
      return run(function () { return MockServer.teacherSchedule(teacherId); }, function () { return http.get(E.teacherSchedule, { params: { id: teacherId } }); });
    },

    /* ----- booking requests ----- */
    // GET /api/booking-requests?teacherId=&status=&roomCode=&fromDate=
    getBookingRequests: function (filters) {
      return run(function () { return MockServer.bookings(filters); }, function () { return http.get(E.bookingRequests, { query: filters }); });
    },
    // POST /api/booking-requests
    createBookingRequest: function (data) {
      return run(function () { return MockServer.createBooking(data); }, function () { return http.post(E.bookingRequests, { body: data }); });
    },
    // PATCH /api/booking-requests/{id}  body: { action: approve|decline|suggest|accept_alternative|reject_alternative|reassign|cancel, ... }
    updateBookingRequest: function (id, payload) {
      return run(function () { return MockServer.updateBooking(id, payload); },
        function () { return http.patch(E.bookingRequest, { params: { id: id }, body: payload }); });
    },

    /* ----- maintenance ----- */
    // GET /api/maintenance/issues?reporterId=&priority=&category=&building=&floor=&status=&location=&active=
    getIssues: function (filters) {
      return run(function () { return MockServer.issues(filters); }, function () { return http.get(E.issues, { query: filters }); });
    },
    // GET /api/maintenance/issues/{id}   -> issue + affectedBookings[] + roomStatus
    getIssue: function (id) {
      return run(function () { return MockServer.issue(id); }, function () { return http.get(E.issue, { params: { id: id } }); });
    },
    // POST /api/maintenance/issues  (multipart/form-data, optional file field "image")
    // Duplicate active report -> HTTP 409 with { existing: {...} } in the error detail.
    // data: { building, floor, locationType, roomCode, category, description, priority, reporter, imageFile, imagePreview }
    createIssue: function (data) {
      return run(function () { return MockServer.createIssue(data); }, function () {
        var fields = {
          building: data.building, floor: data.floor, locationType: data.locationType, roomCode: data.roomCode,
          category: data.category, description: data.description, priority: data.priority
        };
        return http.post(E.issues, { formData: toFormData(fields, 'image', data.imageFile) });
      });
    },
    // PATCH /api/maintenance/issues/{id}  body: { priority, category, requiredSkills, blockRoom, adminCleared }
    updateIssue: function (id, patch) {
      return run(function () { return MockServer.updateIssue(id, patch); }, function () { return http.patch(E.issue, { params: { id: id }, body: patch }); });
    },
    // POST /api/maintenance/issues/{id}/claim   -> HTTP 409 when another worker was faster
    claimIssue: function (id, workerId) {
      return run(function () { return MockServer.claimIssue(id, workerId); }, function () { return http.post(E.issueClaim, { params: { id: id } }); });
    },
    // PATCH /api/maintenance/issues/{id}/status  (multipart/form-data, optional file field "photo")
    // payload: { workerId, status, note, photoFile, photoPreview }
    updateIssueStatus: function (id, payload) {
      return run(function () { return MockServer.updateIssueStatus(id, payload); }, function () {
        return http.patch(E.issueStatus, { params: { id: id }, formData: toFormData({ status: payload.status, note: payload.note }, 'photo', payload.photoFile) });
      });
    },
    // GET /api/workers/me/jobs   -> { available[], active[], completed[] }
    getWorkerJobs: function (workerId) {
      return run(function () { return MockServer.workerJobs(workerId); }, function () { return http.get(E.workerJobs); });
    },

    /* ----- workers ----- */
    // GET /api/workers
    getWorkers: function () {
      return run(function () { return MockServer.workers(); }, function () { return http.get(E.workers); });
    },
    // GET /api/workers/{id}
    getWorker: function (id) {
      return run(function () { return MockServer.worker(id); }, function () { return http.get(E.worker, { params: { id: id } }); });
    },
    // PATCH /api/workers/{id}  body: { skills, buildings }
    updateWorker: function (id, patch) {
      return run(function () { return MockServer.updateWorker(id, patch); }, function () { return http.patch(E.worker, { params: { id: id }, body: patch }); });
    },

    /* ----- notifications ----- */
    // GET /api/notifications   (the token tells the backend who is asking)
    getNotifications: function (user) {
      return run(function () { return MockServer.notifications(user); }, function () { return http.get(E.notifications); });
    },
    // PATCH /api/notifications/{id}/read
    markNotificationRead: function (user, id) {
      return run(function () { return MockServer.markRead(user, id); }, function () { return http.patch(E.notificationRead, { params: { id: id } }); });
    },
    // POST /api/notifications/read-all
    markAllNotificationsRead: function (user) {
      return run(function () { return MockServer.markRead(user, null); }, function () { return http.post(E.notificationsReadAll); });
    },

    /* ----- admin overview ----- */
    // GET /api/admin/overview
    getOverview: function () {
      return run(function () { return MockServer.overview(); }, function () { return http.get(E.overview); });
    }
  };
})();
