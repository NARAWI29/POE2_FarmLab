// Send rows straight to the Google Sheet through the owner's Apps Script web app
// (apps-script/Code.gs). No secret lives in the client: the web app URL is stored only in this
// browser's settings (exile-farm-settings-v1 -> sheetWebAppUrl), never in the repo.
// The request is a "simple" CORS request (POST, Content-Type text/plain) so there is no preflight.
(function (root) {
  'use strict';
  const URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}\/exec$/;
  const KINDS = { 'farming-log': 11, 'price-history': 6 };
  const MAX_ROWS = 200;

  const validUrl = url => URL_RE.test(String(url || '').trim());

  function payload(kind, rows, id) {
    const width = KINDS[kind];
    if (!width) throw new Error('Unknown sheet kind: ' + kind);
    if (!Array.isArray(rows) || !rows.length) throw new Error('ไม่มีแถวให้ส่ง');
    if (rows.length > MAX_ROWS) throw new Error('ส่งได้สูงสุด ' + MAX_ROWS + ' แถวต่อครั้ง');
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== width) throw new Error(kind + ' ต้องมี ' + width + ' ช่องต่อแถว');
      for (const cell of row) if (typeof cell !== 'string' && typeof cell !== 'number') throw new Error('ข้อมูลในแถวไม่ถูกต้อง');
    }
    return { v: 1, kind, id: String(id || '').slice(0, 120), rows };
  }

  async function send(url, body, fetchImpl = root.fetch) {
    if (!validUrl(url)) throw new Error('URL ของ Apps Script ไม่ถูกต้อง (ต้องเป็น https://script.google.com/macros/s/…/exec)');
    const response = await fetchImpl(String(url).trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
      credentials: 'omit',
    });
    let data = null;
    try { data = await response.json(); } catch { /* not JSON */ }
    if (!response.ok || !data) throw new Error('Sheet ตอบกลับไม่ถูกต้อง (HTTP ' + response.status + ')');
    if (!data.ok) throw new Error(data.error || 'Sheet ปฏิเสธข้อมูล');
    return data; // {ok, appended, duplicate, sheet, row}
  }

  const api = { URL_RE, KINDS, MAX_ROWS, validUrl, payload, send };
  root.ExileSheet = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
