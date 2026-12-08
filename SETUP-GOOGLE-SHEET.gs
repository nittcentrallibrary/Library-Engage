
/**
 * LIBRARY ENGAGE - SECURE DATABASE & EVALUATION SYSTEM
 * Google Sheets + Google Apps Script
 *
 * FEATURES:
 * 1. Privacy protection
 * 2. Secure administrator authentication
 * 3. Duplicate attempt prevention
 * 4. Automatic score evaluation
 * 5. Department-wise analytics
 * 6. Challenge-wise analytics
 * 7. Public leaderboard protection
 * 8. Input validation
 * 9. Audit logging
 */

var SHEET_NAME = 'Participation';
var AUDIT_SHEET = 'Admin Audit';

var HEADERS = [
  'Received At', 'Attempt Time', 'Attempt ID',
  'Name', 'Roll Number', 'Department', 'Category',
  'Game ID', 'Game', 'Score', 'Total Questions',
  'Percentage', 'Seconds', 'Certificate ID',
  'Accuracy', 'Performance Level'
];

var COL = {
  RECEIVED: 1, TS: 2, UID: 3, NAME: 4,
  ROLL: 5, DEPT: 6, CAT: 7, GAMEID: 8,
  GAME: 9, SCORE: 10, TOTAL: 11, PCT: 12,
  SECS: 13, CERT: 14, ACCURACY: 15, LEVEL: 16
};

var MAX_FAILED_LOGINS = 10;

/* ---------------- DATABASE ---------------- */

function getSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);

  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);

    sh.getRange(1, 1, 1, HEADERS.length)
      .setFontWeight('bold');

    // Protect text fields against formula injection.
    [2, 3, 4, 5, 6, 7, 8, 9, 14, 16].forEach(function(c) {
      sh.getRange(1, c, sh.getMaxRows(), 1)
        .setNumberFormat('@');
    });
  }

  return sh;
}

/* ---------------- AUDIT LOG ---------------- */

function audit_(action, detail) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(AUDIT_SHEET);

  if (!sh) {
    sh = ss.insertSheet(AUDIT_SHEET);
    sh.appendRow(['Timestamp', 'Action', 'Details']);
    sh.setFrozenRows(1);
  }

  sh.appendRow([
    new Date(),
    clean_(action, 80),
    clean_(detail, 200)
  ]);
}

/* ---------------- UTILITIES ---------------- */

function json_(obj) {
  return ContentService.createTextOutput(
    JSON.stringify(obj)
  ).setMimeType(ContentService.MimeType.JSON);
}

function clean_(v, max) {
  var s = String(v === null || v === undefined ? '' : v)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max || 120);

  // Prevent spreadsheet formula injection.
  if (/^[=+\-@]/.test(s)) {
    s = "'" + s;
  }

  return s;
}

function num_(v, min, max) {
  if (v === '' || v === null || v === undefined) return null;

  var n = Number(v);

  if (!Number.isFinite(n) || n < min || n > max) {
    return null;
  }

  return n;
}

/* ---------------- EVALUATION ENGINE ---------------- */

function evaluate_(score, total) {
  var percentage = total > 0
    ? Math.round((score / total) * 10000) / 100
    : 0;

  var level = '';

  if (percentage >= 90) {
    level = 'Excellent';
  } else if (percentage >= 75) {
    level = 'Very Good';
  } else if (percentage >= 60) {
    level = 'Good';
  } else if (percentage >= 40) {
    level = 'Average';
  } else {
    level = 'Needs Improvement';
  }

  return {
    percentage: percentage,
    accuracy: percentage,
    performance_level: level
  };
}

/* ---------------- ADMIN AUTHENTICATION ---------------- */

function checkAdmin_(key) {

  var props = PropertiesService.getScriptProperties();
  var admin = props.getProperty('ADMIN_KEY');

  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get('admin_fails') || 0);

  if (fails >= MAX_FAILED_LOGINS) {
    return 'locked';
  }

  if (admin && key && String(key) === admin) {
    cache.remove('admin_fails');
    audit_('ADMIN_LOGIN', 'Successful login');
    return 'ok';
  }

  cache.put('admin_fails', String(fails + 1), 600);

  audit_('ADMIN_LOGIN_FAILED', 'Failed authentication');

  return 'bad';
}

/* ---------------- PUBLIC LEADERBOARD ---------------- */

function doGet(e) {

  var action = e && e.parameter
    ? e.parameter.action : '';

  if (action !== 'leaderboard') {
    return json_({
      ok: true,
      service: 'Library Engage',
      version: '2.0'
    });
  }

  var sh = getSheet_();
  var last = sh.getLastRow();
  var best = {};

  if (last > 1) {

    sh.getRange(2, 1, last - 1, HEADERS.length)
      .getValues().forEach(function(r) {

        var roll = String(r[COL.ROLL - 1]);
        var game = String(r[COL.GAMEID - 1]);

        // Internal key only. Never return roll numbers.
        var key = roll + '|' + game;

        var pct = Number(r[COL.PCT - 1]) || 0;

        if (!best[key] || pct > best[key].percentage) {

          best[key] = {
            name: r[COL.NAME - 1],
            department: r[COL.DEPT - 1],
            game_id: r[COL.GAMEID - 1],
            game_title: r[COL.GAME - 1],
            score: r[COL.SCORE - 1],
            total_questions: r[COL.TOTAL - 1],
            percentage: pct,
            performance_level: r[COL.LEVEL - 1]
          };
        }
      });
  }

  var rows = Object.keys(best).map(function(k) {
    return best[k];
  });

  rows.sort(function(a, b) {
    return b.percentage - a.percentage ||
      Number(b.score) - Number(a.score);
  });

  return json_({
    ok: true,
    rows: rows.slice(0, 300)
  });
}

/* ---------------- POST REQUEST ---------------- */

function doPost(e) {

  var req;

  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({
      ok: false,
      error: 'bad_request'
    });
  }

  if (req.action === 'admin') {
    return adminRead_(req);
  }

  if (req.action === 'analytics') {
    return adminAnalytics_(req);
  }

  return record_(req);
}

/* ---------------- ADMIN DATA ACCESS ---------------- */

function adminRead_(req) {

  var status = checkAdmin_(req.key);

  if (status !== 'ok') {
    return json_({
      ok: false,
      error: status === 'locked'
        ? 'locked' : 'unauthorized'
    });
  }

  var sh = getSheet_();
  var last = sh.getLastRow();
  var rows = [];

  if (last > 1) {

    sh.getRange(2, 1, last - 1, HEADERS.length)
      .getValues().forEach(function(r) {

        rows.push({
          ts: String(r[COL.TS - 1]),
          name: r[COL.NAME - 1],
          roll: String(r[COL.ROLL - 1]),
          department: r[COL.DEPT - 1],
          category: r[COL.CAT - 1],
          game_id: r[COL.GAMEID - 1],
          game_title: r[COL.GAME - 1],
          score: r[COL.SCORE - 1],
          total_questions: r[COL.TOTAL - 1],
          percentage: r[COL.PCT - 1],
          seconds: r[COL.SECS - 1],
          certificate_id: String(r[COL.CERT - 1] || ''),
          accuracy: r[COL.ACCURACY - 1],
          performance_level: r[COL.LEVEL - 1]
        });
      });
  }

  audit_('ADMIN_DATA_ACCESS', 'Participation records viewed');

  return json_({
    ok: true,
    rows: rows
  });
}

/* ---------------- ADMIN ANALYTICS ---------------- */

function adminAnalytics_(req) {

  var status = checkAdmin_(req.key);

  if (status !== 'ok') {
    return json_({
      ok: false,
      error: status === 'locked'
        ? 'locked' : 'unauthorized'
    });
  }

  var sh = getSheet_();
  var last = sh.getLastRow();

  if (last < 2) {
    return json_({
      ok: true,
      total_attempts: 0,
      departments: {},
      challenges: {}
    });
  }

  var data = sh.getRange(
    2, 1, last - 1, HEADERS.length
  ).getValues();

  var departments = {};
  var challenges = {};

  data.forEach(function(r) {

    var dept = String(r[COL.DEPT - 1]);
    var game = String(r[COL.GAME - 1]);

    var pct = Number(r[COL.PCT - 1]) || 0;

    if (!departments[dept]) {
      departments[dept] = {
        participants: 0,
        total_score: 0,
        average_percentage: 0
      };
    }

    departments[dept].participants++;
    departments[dept].total_score += Number(r[COL.SCORE - 1]) || 0;
    departments[dept].average_percentage += pct;

    if (!challenges[game]) {
      challenges[game] = {
        attempts: 0,
        total_score: 0,
        average_percentage: 0
      };
    }

    challenges[game].attempts++;
    challenges[game].total_score += Number(r[COL.SCORE - 1]) || 0;
    challenges[game].average_percentage += pct;
  });

  Object.keys(departments).forEach(function(k) {
    var d = departments[k];
    d.average_percentage =
      Math.round(d.average_percentage / d.participants * 100) / 100;
  });

  Object.keys(challenges).forEach(function(k) {
    var c = challenges[k];
    c.average_percentage =
      Math.round(c.average_percentage / c.attempts * 100) / 100;
  });

  audit_('ADMIN_ANALYTICS', 'Analytics report generated');

  return json_({
    ok: true,
    total_attempts: data.length,
    departments: departments,
    challenges: challenges
  });
}

/* ---------------- PARTICIPATION RECORD ---------------- */

function record_(r) {

  var uid = clean_(r.uid, 160);
  var name = clean_(r.name, 100);
  var roll = clean_(r.roll, 40);
  var dept = clean_(r.department, 120);
  var cat = clean_(r.category, 20);

  var total = num_(r.total_questions, 1, 200);
  var score = total === null
    ? null : num_(r.score, 0, total);

  var secs = num_(r.seconds, 0, 86400);

  if (
    !uid ||
    name.length < 2 ||
    roll.length < 3 ||
    dept.length < 2 ||
    score === null ||
    secs === null
  ) {
    return json_({
      ok: false,
      error: 'invalid'
    });
  }

  var evaluation = evaluate_(score, total);

  // Do not trust a percentage supplied by the browser.
  var pct = evaluation.percentage;

  var lock = LockService.getScriptLock();

  try {
    lock.waitLock(20000);
  } catch (err) {
    return json_({
      ok: false,
      error: 'busy'
    });
  }

  try {

    var sh = getSheet_();
    var last = sh.getLastRow();

    if (last > 1) {

      var hit = sh.getRange(
        2, COL.UID, last - 1, 1
      ).createTextFinder(uid)
        .matchEntireCell(true)
        .findNext();

      if (hit) {
        return json_({
          ok: true,
          duplicate: true
        });
      }
    }

    sh.appendRow([
      new Date(),
      clean_(r.ts, 40),
      uid,
      name,
      roll,
      dept,
      cat,
      clean_(r.game_id, 60),
      clean_(r.game_title, 120),
      score,
      total,
      pct,
      secs,
      clean_(r.certificate_id, 60),
      evaluation.accuracy,
      evaluation.performance_level
    ]);

    SpreadsheetApp.flush();

    return json_({
      ok: true,
      percentage: pct,
      accuracy: evaluation.accuracy,
      performance_level: evaluation.performance_level
    });

  } finally {
    lock.releaseLock();
  }
}
