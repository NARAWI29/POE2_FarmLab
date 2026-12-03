# ส่งเข้า Google Sheet ตรง (Apps Script web app)

ไม่มี secret อยู่ในเว็บหรือใน repo: URL ของ web app เก็บใน settings ของเบราว์เซอร์แต่ละเครื่องเท่านั้น

## ติดตั้งครั้งเดียว (ประมาณ 3 นาที)

1. เปิด Sheet "PoE2 Farm Strategy Data" → **Extensions → Apps Script**
2. ลบโค้ดเดิมใน `Code.gs` แล้ววางเนื้อหาจาก [`Code.gs`](Code.gs) ทั้งไฟล์ → กด Save
3. **Deploy → New deployment** → ไอคอนเฟือง เลือก **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
4. กด Deploy → อนุญาตสิทธิ์ (Google จะเตือนว่าแอปยังไม่ผ่านการตรวจ เพราะเป็นสคริปต์ของคุณเอง → Advanced → Go to …)
5. คัดลอก **Web app URL** (ลงท้ายด้วย `/exec`)
6. ในเว็บ: กด **Copy TSV → Sheet** → ช่อง "Apps Script URL" → วาง URL → กด **ส่งเข้า Sheet**

แก้โค้ดภายหลัง: Deploy → Manage deployments → ✏️ → Version: New version (URL เดิมใช้ต่อได้)

## สิ่งที่สคริปต์ทำ / ไม่ทำ

- เขียนเฉพาะ **Farming Log A–K** และ **Price History A–F** ในแถวว่างแรก (ดูจากคอลัมน์ A) — ไม่แตะสูตร L–N และ G–H
- ตรวจจำนวนช่อง, คอลัมน์ตัวเลขต้องเป็นตัวเลข, ข้อความที่ขึ้นต้นด้วย `= + - @` ถูกใส่ `'` นำหน้า (กันสูตร)
- ส่งซ้ำด้วย id เดิม (session / batch / snapshot ราคา) จะไม่เพิ่มแถวซ้ำ
- จำกัด 500 แถวต่อชั่วโมง, 200 แถวต่อครั้ง, ใช้ LockService กันเขียนชนกัน

ความเสี่ยงที่เหลือ: ใครที่รู้ URL `/exec` เพิ่มแถวได้ (แต่ลบ/แก้/อ่านไม่ได้) ถ้า URL หลุด ให้ Deploy ใหม่แล้วลบ deployment เก่า
