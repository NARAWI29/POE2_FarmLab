# Exile Farm Lab — PoE2 farming profit tracker

เว็บวัดกำไรจากการฟาร์มจริงใน Path of Exile 2 (Net, Div/hour, ROI) — static site บน Vercel + serverless proxy ใน `/api`

- `planner.html` — Waystone / Precursor Tablet planner + เริ่ม farming session
- `map-log.html` — บันทึกดรอปทีละแมพ (ราคา snapshot ตอนจบแมพ)
- `session-summary.html` — สรุป session, export JSON/CSV, **Copy TSV → Google Sheet**
- `farm.html` — farm loot batches (ทดลองหลายแมพเป็นชุด), ต้นทุน tablet, Net
- `index.html` → redirect ไป planner

Source เดิมหายไป ไฟล์ทั้งหมดใน commit แรก (branch `import/live-snapshot`) ดึงมาแบบ byte-for-byte จาก https://exile-farm-lab.vercel.app เมื่อ 2026-12-03 (รวม `map-log.*`, `session-summary.*`, `content-loader.js`, `currency-units.js` ที่โค้ดอ้างถึงแต่ไม่อยู่ในรายการเดิม) ส่วน `/api/poe2scout` เขียนใหม่ให้พฤติกรรมเหมือนเดิม

## ราคา (2.0)

| ลำดับ | แหล่ง | ใช้ทำอะไร |
|---|---|---|
| 1 | **GGG Currency Exchange** (official) `web.poecdn.com/api/currency-exchange/poe2/<hour>` | ราคาหลักของ currency ที่มีในตลาด |
| 2 | poe.ninja `exchange/current/overview`, `stash/current/item/overview` (unique) | ตัวเทียบ / ค่ากลางของ unique |
| 3 | POE2 Scout `Currencies|Uniques/ByCategory` | ตัวเทียบ / ค่ากลาง / รายชื่อไอเทมตามหมวด content |

กฎ (`lib/price-engine.js`, ทดสอบใน `test/price-engine.test.js`):

1. GGG: รวม volume ของ **6 ชั่วโมงล่าสุด** (ตั้งได้ `gggHours`) ราคา X = Divine ที่เทรด / X ที่เทรด ถ้ามีทั้งตลาด X/Div และ X/Ex ให้ถ่วงน้ำหนักด้วย volume ที่ตีเป็น Divine ถ้าสองเส้นทางต่างกันเกิน 2 เท่า ใช้เส้นทางที่ volume มากกว่า (ตลาดรายชั่วโมงที่บางถูกปั่นได้ เช่น Regal/Ex เคยต่างจาก Regal/Div 4 เท่า)
2. มีราคา GGG และ volume ≥ 2 div → **ใช้ GGG** เทียบ ninja และ scout: ต่างไม่เกิน 10% = `ok`, เกิน = `warn` (ยังใช้ GGG)
3. ไม่มีใน exchange (unique, tablet) หรือ GGG volume ต่ำ → **ค่ากลางของ ninja กับ scout** (ต่างกันเกิน 10% = `warn`), มีแหล่งเดียว = `single-source`
4. ทุกราคาเก็บ `price.sources`, `price.spread`, `price.status`, เวลาดึงของแต่ละแหล่ง — ดูได้จากปุ่ม **ราคา ⓘ** และ badge ข้างชื่อไอเทมในหน้า map log

ตัวอย่างจริง 2026-12-03 (Forbidden Rites): Regal Orb GGG 0.00771 / ninja 0.00770 / scout 0.00462 div → ใช้ GGG, เตือน scout −40%

Cache ยังอยู่ใน key `exile-farm-price-cache-v1` รูปแบบเดิมทุก field (`items[name].{exalted,divine,chaos,category,kind,quantity}`, `rates.{exaltedPerDivine,chaosPerDivine}`) และเพิ่ม field ใหม่ (`schema: 2`, `sources`, `warnings`, `items[].price`) โค้ดเดิมจึงอ่านได้ไม่ต้องแก้

## ลีก

`/api/leagues`: (1) รายชื่อ official จาก `pathofexile.com/api/trade2/data/leagues` เรียงตาม activity ใน GGG exchange → (2) ถ้า pathofexile.com ตอบ 403 (**เกิดจริงบน Vercel** — Cloudflare กัน IP datacenter) ใช้รายชื่อลีกที่มีการเทรดใน GGG exchange snapshot (official เหมือนกัน) → (3) POE2 Scout `IsCurrent` ทุกขั้นตัด Standard / HC / SSF / Ruthless / private league
`api.pathofexile.com/leagues` ไม่ได้ใช้ เพราะถ้าไม่มี OAuth จะคืนแต่ลีก PoE1
แถบบนทุกหน้ามีตัวเลือก **Auto / ลีกที่พบ / พิมพ์ชื่อเอง** (วันเปิดลีกถ้า third-party ยังไม่รู้จักลีกใหม่ ให้เลือกเอง)

## API (Vercel functions)

| Endpoint | Upstream | Cache (CDN) |
|---|---|---|
| `/api/poe2scout?path=…` | api.poe2scout.com (allowlist: `Realms`, `poe2/Leagues`, `poe2/Leagues/<l>/Items/Categories`, `poe2/Leagues/<l>/(Currencies|Uniques)/ByCategory`) | 1 ชม. leagues / 10 นาที prices |
| `/api/ggg-exchange?league=&hours=` | web.poecdn.com currency exchange (รวม N ชั่วโมง กรองเฉพาะลีก) | 15 นาที |
| `/api/ninja?league=&type=` | poe.ninja (allowlist type) | 10 นาที |
| `/api/leagues` | trade2 leagues + exchange activity + scout | 1 ชม. |
| `/api/trade-stats` | trade2 data/stats (explicit) — บน Vercel ได้ 403 จึง fallback เป็น `data/tablet-trade-stats.generated.json` (pipeline) แล้วค่อย `tablet-trade-stats.js` | 1 วัน |

ตั้ง `UPSTREAM_USER_AGENT` ใน Vercel env ได้ถ้าอยากใส่ contact ตามแนวทางของ GGG (ค่า default ไม่มีข้อมูลส่วนตัว)

## ข้อมูลใน localStorage

`exile-farm-session-v2`, `exile-farm-session-history-v1`, `exile-farm-price-cache-v1`, `exile-map-saved`, `exile-map-draft`, `exile-farm-batches-v1`, `exile-farm-draft-v1`, `exile-farm-map-drops-<mapId>` (ร่างดรอปของแมพที่กำลังทำ) — **ห้ามเปลี่ยนชื่อหรือ format**
key ใหม่: `exile-farm-settings-v1` (ลีก, เตือน backup, คอลัมน์ TSV), `exile-farm-schema` (ระดับ migration)

- Migration: `lib/migrate.js` — idempotent, เพิ่ม field อย่างเดียว ไม่ลบ/ไม่เปลี่ยนชื่อ key
- Backup: ปุ่ม **⬇ Backup / ⬆ Restore** ทุกหน้า ครอบทุก key ข้างบนแบบ raw string (กู้ได้แม้ข้อมูลบาง key เสีย) import ได้ทั้งไฟล์ใหม่, ไฟล์ backup เดิมของ farm.html (`exile-farm-backup` v1 / `exile-farm-recovery`) และไฟล์ session JSON จาก session summary ก่อน import จะดาวน์โหลด backup ของข้อมูลปัจจุบันให้อัตโนมัติ และเขียนแบบ all-or-nothing
- เตือน backup เมื่อมีข้อมูลและไม่ได้ backup เกิน 7 วัน (ปรับได้, 0 = ปิด)

## Google Sheet "PoE2 Farm Strategy Data" → แท็บ Farming Log

ปุ่ม **Copy TSV → Sheet** (session summary และ farm) คัดลอก 1 แถว 11 ช่องตรงคอลัมน์ A–K:
`Date | League | Strategy / Mechanic | Map tier | Maps run | Time (min) | Input cost (div) | Gross loot sold (div) | Unsold value (div) | Deaths | Notes`
L (Net) / M (Div per hour) / N (ROI) เป็น `ARRAYFORMULA` ในแถว 1 — ถ้าวางทับ L:N สูตรจะ #REF ทั้งคอลัมน์ ตัวสร้าง TSV จึงบังคับ 11 ช่องเสมอ และกัน formula injection (ข้อความที่ขึ้นต้นด้วย `= + - @`)
มูลค่าดรอปที่แอปประเมินใส่ I (Unsold) เป็นค่า default เพราะยังไม่ได้ขายจริง เลือกให้ใส่ H ได้ (สูตร Net ของ Sheet = H − G จึงไม่นับ I)

## Game data pipeline

```
npm run data:update   # update-game-data.mjs (repoe-fork) แล้ว update-content-data.mjs (poe2db + POE2 Scout + poe.ninja) → data/*
npm run data:check    # exit 1 ถ้า data/ เก่ากว่าเวอร์ชันเกมล่าสุด
```

- `data/game-data.json` — เวอร์ชันไฟล์เกม + สถานะ dataset (แสดงเป็นป้ายบนทุกหน้า)
- `data/exchange-items.json` — Metadata id → ชื่อ (ใช้แปลง id ของ GGG exchange)
- `data/tablet-mods.generated.json` — mod ของ Precursor Tablet จากไฟล์เกม (รูปแบบเดียวกับ `TABLET_CATALOG`)
- `data/tablet-diff.json` — ส่วนที่ `tablet-catalog.js` ต่างจากไฟล์เกม (0.5.5.10: ต่างเฉพาะ common/Abyss/Temple บางบรรทัด)
- `data/tablet-trade-stats.generated.json` — template → trade2 stat id (ดึงจาก pathofexile.com ตอนรัน pipeline บนเครื่องตัวเอง เพราะ Vercel โดนบล็อก) ไม่ทับ id เดิมด้วยการ match แบบหลวม
- `data/content-items.generated.json` — ไอเทมแต่ละตัวดรอปจาก content ไหน (`contents[C].items`) + ข้อมูลราคาต่อไอเทม (`scoutCategory`, `scoutApiId`, `ninjaType`, `metadataId`, `kind`) และ `dropSources[].confidence`: **high** = poe2db บอกว่าดรอปจาก content นั้น (หรือรายการ poe2db + หมวดเทรดตรงกัน), **medium** = รู้แค่จากหมวดเทรด → เว็บขึ้นป้าย "ยังไม่ยืนยันแหล่งดรอป"
- `data/tablet-stats.generated.json` (+ `.js` สำหรับโหลดในหน้า) — tablet base (uses, implicit), mod prefix/suffix/unique พร้อม `appliesTo` / ช่วงค่า, unique tablet พร้อม "N uses remaining"
- `data/content-diff.json` — สิ่งที่เปลี่ยนจากรอบก่อน (ใช้สรุปใน PR)

เว็บอ่านข้อมูลยังไง:
- `lib/content-data.js` รวม generated เข้ากับ `contentDrops.json` เป็น config รูปแบบเดิม (`contentTypes` / `extraItems` / `uniqueItems` / `tabletItems`) ให้หน้า farm / map-log / price-sources ใช้ — **`contentDrops.json` = override ด้วยมือ** (ชนะตามชื่อ/ชนิด) ใส่เฉพาะของที่มีลิงก์ยืนยัน ถ้าไฟล์ generated โหลดไม่ได้ เว็บยังทำงานจาก `contentDrops.json` อย่างเดียว
- `lib/tablet-stats.js` เติม mod จากไฟล์เกมที่ `tablet-catalog.js` ยังไม่มีเข้า planner (เพิ่มอย่างเดียว ไม่ลบ/ไม่ทับรายการที่ตรวจด้วยมือ และเคารพ `excluded`)
- หมวดเทรดของ Scout ที่ไม่ตรง content ไหนเลยจะขึ้นใน `unmatchedCategories` = สัญญาณ mechanic ใหม่ → เพิ่มชื่อใน `EXTRA_CONTENTS` (หรือ `P2DB_ALIAS`) ใน `scripts/update-content-data.mjs`
- แหล่งไหนล่ม = ใช้ข้อมูลรอบก่อนต่อ + ธง `stale`; ไฟล์ถูกเขียนเฉพาะตอนข้อมูลเปลี่ยนจริง

### อัปเดตตัวเองเมื่อแพทช์ออก

1. **GitHub Action `Update game data`** (`.github/workflows/update-game-data.yml`) — ทุก 6 ชม. รัน pipeline + test ถ้าไฟล์เกมของ repoe-fork เปลี่ยน จะเปิด/อัปเดต PR จาก branch `data/game-data-update` → Vercel สร้าง preview ให้ **ไม่ merge อัตโนมัติ** (ตรวจ preview แล้ว merge เอง)
   - schedule ทำงานเฉพาะเมื่อไฟล์ workflow อยู่บน branch หลัก (`main`) — กด Run workflow เองได้ที่แท็บ Actions
   - ต้องเปิด Settings → Actions → General → Workflow permissions → "Allow GitHub Actions to create and approve pull requests"
   - trade2 stats ไม่อัปเดตจาก GitHub runner (pathofexile.com บล็อก IP datacenter) — ขั้นนั้นถูกข้ามโดยไม่ทำให้ workflow ล้ม
   - `tablet-catalog.js` ไม่ถูกแก้อัตโนมัติ: PR จะสรุปส่วนที่ต่างจาก `data/tablet-diff.json` ให้ตรวจด้วยคน
   - PR body สรุป content / ไอเทม / tablet ที่เปลี่ยน (`scripts/content-pr-summary.mjs`) ถ้า poe2db บล็อก runner (Cloudflare) จะไม่ล้ม แต่ขึ้น stale / HTTP 403 และบอกให้รัน `npm run data:update` บนเครื่องบ้านแล้ว push เข้า branch ของ PR
2. **Fallback ตอนรันไทม์** — ถ้า GGG exchange มี Metadata id ที่ `data/exchange-items.json` ยังไม่รู้จัก (เช่น currency ใหม่วันเปิด 1.0 ก่อน PR ข้างบนถูก merge) จะใช้ชื่อจาก `BaseItemTypeId` ของ POE2 Scout แทน (ชื่อจากไฟล์เกมชนะเสมอ) และขึ้นคำเตือนใน "ราคา ⓘ"
3. **Workflow `Test`** — รัน `npm test` ทุก push/PR และแจ้ง (ไม่ fail) ถ้า data/ เก่ากว่าไฟล์เกม

## Dev

```
npm test              # node:test — price engine, migration, backup/import, TSV, API allowlist
npm run dev           # http://localhost:3000 (static + /api เหมือน Vercel)
```

ทุกการแก้ทำบน branch แยก → Vercel preview → merge เข้า `main` หลังเจ้าของตรวจ preview แล้วเท่านั้น

## TODO สำหรับ 1.0 (Conquerors of Wraeclast, 11 ธ.ค. 2026 PST)

รอ patch notes / ไฟล์เกม 1.0:
- [ ] merge PR "ข้อมูลเกม 1.x" ที่ Action เปิดให้ (หรือรัน `npm run data:update` เอง) หลัง repoe-fork export 1.0 → ตรวจ `data/tablet-diff.json` แล้วอัปเดต `tablet-catalog.js` (ชนิด tablet ใหม่/ที่ถูกลบ, ช่วงค่า mod, unique tablet) และ bump `checkedAt` + `datasets.tabletCatalog` ใน `data/game-data.json`
- [x] ~~`contentDrops.json` ตรวจทุก content ด้วยมือ~~ → ส่วนใหญ่ทำแทนแล้วด้วย `data/content-items.generated.json` (รัน `npm run data:update` หลัง 1.0 แล้วดู PR) เหลือตรวจ: ไอเทมป้าย "ยังไม่ยืนยันแหล่งดรอป", `unmatchedCategories`, content ที่ไม่มี tablet/การ์ดบน poe2db (Strongboxes, Azmeri, Rogue Exiles, Shrine) และ `contentTypes` ใน `contentDrops.json`
- [ ] `farm-core.js` `contents` / `types` และ `app.js` `CONTENT` ให้ตรงกับรายการ 1.0
- [ ] `currency-units.js`: รายการ currency ที่แสดงเป็น Divine (Mirror, Hinekora's Lock, Perfect …) — ตรวจกับเรท 1.0
- [ ] Metadata id ของ Divine/Exalted/Chaos ใน `lib/price-engine.js` (คาดว่าไม่เปลี่ยน แต่ต้องยืนยันกับ exchange ชั่วโมงแรกของลีก)
- [ ] trade2 stat ที่ข้อความไม่ตรงแล้วใน 0.5 (ใช้ id static อยู่): Gold found in Map, 1 additional Summoning Circles, additional random Modifiers, Azmeri Spirit(s), 1 additional Abysses — ตรวจใหม่หลัง `npm run data:update` ของ 1.0
- [ ] ชื่อลีก "Conquerors of Wraeclast" ใน trade2 leagues และ type/หมวดของ poe.ninja / POE2 Scout สำหรับลีกใหม่ (`NINJA_TYPE_CATEGORY`, allowlist ใน `api/ninja.js`)

วันเปิดลีก:
- [ ] ชั่วโมงแรกๆ GGG exchange มี volume น้อย → ราคาหลายตัวจะเป็น `single-source`/`warn` เป็นเรื่องปกติ; ถ้า third-party ยังไม่มีลีกใหม่ ให้เลือกลีกเองจากแถบบน
- [ ] ตรวจว่า `/api/leagues` เลือก Conquerors of Wraeclast: บน Vercel ใช้ activity ใน GGG exchange ซึ่งชั่วโมงแรกของลีกใหม่อาจยังไม่มีข้อมูล (snapshot ออกทุกชั่วโมง) → ถ้า Auto ยังชี้ลีกเก่า ให้เลือกเองชั่วคราว

## 2.1: ต้นทุน · เวลา · ยอดขายจริง · Strategy · ส่งเข้า Sheet

- **บั๊ก farm.js** — กดบันทึกชุดฟาร์มแล้วดึงราคาใหม่ทุกครั้ง (มีโค้ด updateFarmPrices ซ้อนอยู่ใน submit) → ลบออก บันทึกแล้วไม่ยิง API
- **เวลา** (หน้า map-log): ปุ่ม ⏸ Pause/▶ Resume ระหว่างแมพ · หน้าสรุปแยก wall / ในแมพ / pause / idle (เตรียมแมพ ขายของ)
- **ตาย / แมพล้มเหลว** บันทึกรายแมพในหน้า map-log → TSV คอลัมน์ J รวมให้อัตโนมัติ
- **ต้นทุน + opportunity cost** (หน้าสรุป): waystone ต่อแมพ + tablet (ราคา ÷ จำนวนครั้งที่ใช้) + ต้นทุนอื่น → Net, Div/ชม. (wall และในแมพ), ROI, เทียบ baseline div/ชม. ที่ตั้งเอง
- **ยอดขายจริง**: บันทึกการขาย (รวมทั้งล็อตเป็น Divine) → TSV ใส่ H = ขายจริง, I = ที่เหลือตามราคาตลาด และแสดง % ที่ขายได้เทียบราคาประเมิน
- **สภาพคล่อง**: ทุกราคามี `price.liquidity` จาก volume ใน GGG exchange (liquid ×1 · ok ×0.95 · thin ×0.85 · illiquid ×0.7 · ไม่มีข้อมูล ×0.85) ใช้คำนวณ "ยังไม่ขาย × สภาพคล่อง" — ราคาหลัก `divine` ไม่เปลี่ยน
- **เปรียบเทียบ Strategy**: ทุก session, หน่วย = 1 แมพ, ค่าเฉลี่ย + 95% CI (Student t) ของ div/แมพ และ div/ชม. ในแมพ · ต้องมี ≥ 10 แมพ · บอกว่า "แย่กว่าอันดับ 1 จริง" เฉพาะเมื่อ CI ไม่ซ้อนกัน
- **Export ราคา → Price History** (ใน "ราคา ⓘ"): A–F (เวลา UTC, ลีก, ไอเทม, ninja, scout, GGG) — G Spread / H Agreed เป็นสูตรของ Sheet
- **ส่งเข้า Sheet ตรง** ผ่าน Apps Script web app ของเจ้าของ Sheet — ดู [apps-script/README.md](apps-script/README.md) · ไม่มี secret ใน repo/เว็บ, URL เก็บในเบราว์เซอร์, เขียนเฉพาะ A–K / A–F, กันซ้ำด้วย id, จำกัด 500 แถว/ชม.
- **Security headers** (`vercel.json`): CSP (script เฉพาะไฟล์ของเว็บ, connect เฉพาะเว็บเอง + Apps Script), nosniff, X-Frame-Options DENY, Referrer-Policy, Permissions-Policy · `npm run dev` ส่ง header ชุดเดียวกัน

ข้อมูลใหม่ทั้งหมดเป็นฟิลด์เพิ่มใน object เดิม (`map.pauses`, `map.deaths`, `map.failed`, `map.activeMs`, `session.economics`, `session.sales`) และ settings — ไม่เปลี่ยนชื่อ key หรือ format เดิม ไม่ต้อง migration
