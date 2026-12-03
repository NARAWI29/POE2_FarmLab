// Markdown summary of data/content-diff.json + content-items.generated.json for the
// "Update game data" pull request body. Usage: node scripts/content-pr-summary.mjs
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const LIST_MAX = 15;
const list = xs => (xs.length > LIST_MAX ? xs.slice(0, LIST_MAX).join(', ') + ` … (+${xs.length - LIST_MAX})` : xs.join(', '));
const line = (label, xs) => (xs?.length ? `- ${label} (${xs.length}): ${list(xs)}` : null);

/** True when poe2db looked blocked (Cloudflare / rate limit), so the data should be refreshed from a home machine. */
export function looksBlocked(items) {
  const pages = items?.missingPages || [];
  return (items?.stale || []).length > 0 || pages.some(p => /HTTP (403|429|5\d\d)|fetch failed|timed? ?out/i.test(p));
}

export function summarize(diff, items) {
  const out = [];
  if (diff) {
    const c = diff.contents || {}, i = diff.items || {}, t = diff.tablets || {};
    out.push(...[
      line('content ใหม่', c.added), line('content ที่หายไป', c.removed),
      line('ไอเทมใหม่', i.added), line('ไอเทมที่หายไป', i.removed),
      line('ไอเทมย้าย content', (i.moved || []).map(m => (typeof m === 'string' ? m : `${m.name}: ${m.from || '—'} → ${m.to || '—'}`))),
      line('tablet base ใหม่', t.basesAdded), line('tablet base ที่หายไป', t.basesRemoved),
      line('tablet mod ใหม่', t.modsAdded), line('tablet mod ที่หายไป', t.modsRemoved), line('tablet mod ที่เปลี่ยน', t.modsChanged),
      line('unique tablet ใหม่', t.uniquesAdded), line('unique tablet ที่หายไป', t.uniquesRemoved),
    ].filter(Boolean));
    if (!out.length) out.push(`- ไม่มีการเปลี่ยนแปลงของ content / tablet (${diff.from ?? '—'} → ${diff.to ?? '—'})`);
    else out.unshift(`เวอร์ชัน ${diff.from ?? '(ครั้งแรก)'} → ${diff.to ?? '—'}`);
  } else out.push('- ไม่มี data/content-diff.json');
  if (items) {
    const extra = [
      line('**stale** (แหล่งล่ม ใช้ข้อมูลรอบก่อน)', items.stale),
      line('หน้า poe2db ที่ไม่มีการ์ดไอเทม', items.missingPages),
      line('**หมวดเทรดที่ไม่ตรง content ไหนเลย** (อาจเป็น mechanic ใหม่: เพิ่มใน EXTRA_CONTENTS / P2DB_ALIAS)', items.unmatchedCategories),
    ].filter(Boolean);
    if (extra.length) out.push('', ...extra);
    if (looksBlocked(items)) out.push('', '> ⚠️ poe2db / แหล่งข้อมูลอาจบล็อก GitHub runner: รัน `npm run data:update` บนเครื่องบ้านแล้ว push เข้า branch นี้');
  }
  return out.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
  const read = async f => { try { return JSON.parse(await readFile(path.join(data, f), 'utf8')); } catch { return null; } };
  console.log(summarize(await read('content-diff.json'), await read('content-items.generated.json')));
}
