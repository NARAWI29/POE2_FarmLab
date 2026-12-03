/**
 * Exile Farm Lab -> Google Sheet "PoE2 Farm Strategy Data"
 * Bound Apps Script web app. Setup: see apps-script/README.md.
 *
 * Accepts POST (Content-Type text/plain, JSON body) from the site:
 *   {v:1, kind:'farming-log', id, rows:[[11 cells A-K]]}
 *   {v:1, kind:'price-history', id, rows:[[6 cells A-F]]}
 * Writes ONLY the input columns: Farming Log A-K (L Net / M Div per hour / N ROI are
 * ARRAYFORMULAs in row 1) and Price History A-F (G Spread / H Agreed price are formulas).
 * There is no secret: the /exec URL is the capability. Guards: strict schema, formula
 * injection escape, per-hour row limit, duplicate id check, script lock.
 */
var CONFIG = {
  'farming-log': { sheet: 'Farming Log', width: 11, numeric: [3, 4, 5, 6, 7, 8, 9] },
  'price-history': { sheet: 'Price History', width: 6, numeric: [3, 4, 5] },
};
// Standalone script (created at script.google.com instead of Extensions → Apps Script):
// put the spreadsheet id here. Leave empty for a script bound to the Sheet.
var SHEET_ID = '';
function book_() { return SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActive(); }

var MAX_ROWS_PER_REQUEST = 200;
var MAX_ROWS_PER_HOUR = 500;
var MAX_CELL = 2000;
var KEEP_IDS = 300;

function doGet() {
  return json_({ ok: true, app: 'exile-farm-lab-sheet', v: 1 });
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var cfg = CONFIG[body.kind];
    if (body.v !== 1 || !cfg) return json_({ ok: false, error: 'unknown kind' });
    var rows = body.rows;
    if (!Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS_PER_REQUEST) return json_({ ok: false, error: 'bad rows' });
    var clean = rows.map(function (row) { return cleanRow_(row, cfg); });
    var id = String(body.id || '').slice(0, 120);

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var props = PropertiesService.getScriptProperties();
      var seen = JSON.parse(props.getProperty('ids') || '[]');
      var key = body.kind + ':' + id;
      if (id && seen.indexOf(key) >= 0) return json_({ ok: true, duplicate: true, appended: 0 });

      var hour = Utilities.formatDate(new Date(), 'UTC', 'yyyyMMddHH');
      var used = Number(props.getProperty('rows:' + hour) || 0);
      if (used + clean.length > MAX_ROWS_PER_HOUR) return json_({ ok: false, error: 'rate limit: too many rows this hour' });

      var sheet = book_().getSheetByName(cfg.sheet);
      if (!sheet) return json_({ ok: false, error: 'missing tab ' + cfg.sheet });
      var start = firstEmptyRow_(sheet);
      sheet.getRange(start, 1, clean.length, cfg.width).setValues(clean);

      props.setProperty('rows:' + hour, String(used + clean.length));
      if (id) { seen.push(key); props.setProperty('ids', JSON.stringify(seen.slice(-KEEP_IDS))); }
      return json_({ ok: true, appended: clean.length, sheet: cfg.sheet, row: start });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err).slice(0, 200) });
  }
}

/** Row after the last non-empty cell in column A (formula spills in L:N / G:H don't count). */
function firstEmptyRow_(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return 2;
  var colA = sheet.getRange(1, 1, last, 1).getValues();
  for (var r = colA.length - 1; r >= 0; r--) if (String(colA[r][0]) !== '') return r + 2;
  return 2;
}

function cleanRow_(row, cfg) {
  if (!Array.isArray(row) || row.length !== cfg.width) throw new Error('row must have ' + cfg.width + ' cells');
  return row.map(function (cell, i) {
    if (cfg.numeric.indexOf(i) >= 0) {
      if (cell === '' || cell === null) return '';
      var n = Number(cell);
      if (!isFinite(n)) throw new Error('column ' + String.fromCharCode(65 + i) + ' must be a number');
      return n;
    }
    var s = String(cell == null ? '' : cell).replace(/[\t\r\n]+/g, ' ').slice(0, MAX_CELL);
    return /^[=+\-@]/.test(s) ? "'" + s : s;
  });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
