# ระบบประเมิน RULA — React + Node.js + Firebase

## โครงสร้างไฟล์

```
firestore.rules                   # Firestore Security Rules
firestore.indexes.json            # composite index (assessments: status + assessedAt)
firebase.json / .firebaserc       # Firebase project config

server/
  firebaseAdmin.js                # Firebase Admin SDK singleton (Auth + Firestore)
  data/rulaTables.json            # ตาราง A/B/C ของ RULA (McAtamney & Corlett 1993) — fallback
  services/rulaScoringService.js  # scoring engine (CommonJS, ใช้ฝั่ง Node)
  tests/rulaScoringService.test.js # เทสต์เทียบกับคะแนนจริงจากคู่มือ + จากไฟล์ PDF ที่อัปโหลด
  routes/assessments.js           # POST /api/assessments — รับ input ดิบ -> คำนวณซ้ำ -> บันทึก Firestore
  routes/auth.js                  # POST /api/auth/register — สร้าง Firebase user + profile doc
  rulaCache.js                    # cache ตาราง RULA ในหน่วยความจำ (โหลดจาก Firestore ตอน startup)
  scripts/migrate-to-firestore.js # สคริปต์ย้ายข้อมูลครั้งเดียวจาก Supabase เดิม (รันครั้งเดียว)

client/
  src/components/RulaAssessmentForm.jsx  # ฟอร์มประเมิน step-by-step (ขวา/ซ้าย/คอ-ลำตัว-ขา)
  src/components/RulaAssessmentForm.css  # ธีม teal/amber + ฟอนต์ Kanit/Sarabun
  src/components/RulaAuth.jsx            # หน้า login/register
  src/components/RulaDashboard.jsx       # แดชบอร์ด + export PDF
  src/lib/firebase.js                    # Firebase app init (Auth + Firestore)
  src/lib/rulaScoringService.js          # scoring engine เวอร์ชัน ESM (คำนวณ preview ฝั่ง client แบบ offline)
  src/data/rulaTables.json               # สำเนาตาราง RULA สำหรับ client
```

## ขั้นตอนติดตั้ง

### 1. Firebase

1. สร้างโปรเจกต์ใหม่ใน [Firebase Console](https://console.firebase.google.com/)
2. เปิดใช้ **Authentication** > Sign-in method > Email/Password
3. สร้าง **Firestore Database** (production mode)
4. Deploy security rules + indexes: `firebase deploy --only firestore --project <project-id>`
5. สร้าง Web app ใน Project Settings เพื่อเอา config ไปใส่ client `.env`
6. สำหรับ server: ใช้ Application Default Credentials (`GOOGLE_APPLICATION_CREDENTIALS`) หรือดาวน์โหลด service account key จาก Project Settings > Service Accounts

### 2. Server (Node/Express)

```bash
cd server
npm install
node --test tests/rulaScoringService.test.js   # รันเทสต์ scoring engine
npm run dev
```

ตั้งค่า `.env` (ดู `.env.example`):

```
GOOGLE_APPLICATION_CREDENTIALS=./serviceAccountKey.json   # หรือใช้ FIREBASE_SERVICE_ACCOUNT_PATH
FIREBASE_PROJECT_ID=...
PORT=3020
```

### 3. Client (React + Vite)

```bash
cd client
npm install
npm run dev
```

ตั้งค่า `.env` (ดู `.env.example`):

```
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_STORAGE_BUCKET=...
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
VITE_API_URL=http://localhost:3020
```

### 4. ย้ายข้อมูลจาก Supabase เดิม (ถ้ามี)

```bash
cd server
npm run migrate:firestore
```

ต้องมี `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` ของโปรเจกต์เดิมอยู่ใน `.env` ชั่วคราว — สคริปต์จะย้าย departments, users/profiles, assessees, assessments (รวม sides), และตาราง RULA lookup ทั้งหมดไป Firestore โดยคง id เดิมไว้

**หมายเหตุ:** รหัสผ่านผู้ใช้เดิมย้ายมาไม่ได้ — ทุกคนต้องตั้งรหัสผ่านใหม่ผ่าน "ลืมรหัสผ่าน" ก่อนเข้าสู่ระบบครั้งแรกหลัง migrate

## หลักการออกแบบสำคัญ

- **แหล่งความจริงของคะแนนอยู่ที่ server เท่านั้น** — client คำนวณ preview ได้ทันที (offline-friendly) แต่ก่อนบันทึกจริง backend จะคำนวณซ้ำเสมอ ป้องกันการปลอมแปลงคะแนน
- **ตาราง RULA เป็น config** เก็บใน Firestore (`config/rulaTables`) ไม่ hardcode ใน logic — ปรับปรุงได้ในอนาคตโดยไม่ต้อง deploy โค้ดใหม่
- **Firestore Security Rules** ผูกสิทธิ์ตาม role/department ผ่าน `profiles/{uid}` — evaluator เห็นเฉพาะข้อมูลที่ authenticated แล้ว, super_admin จัดการ config/department ได้
- **assessment doc รวม sides ทั้งสองฝั่งไว้ในเอกสารเดียว** (ไม่ใช่ collection แยกแบบ relational) เพราะอ่าน/เขียนพร้อมกันเสมอ — ลด round-trip และไม่ต้องทำ join

## ทดสอบแล้ว ✅

Scoring engine ผ่านเทสต์ 7 รายการ รวมถึงการ reproduce คะแนนจริงจากไฟล์ PDF ที่คุณอัปโหลด (ฝั่งขวา = 5, ฝั่งซ้าย = 6) ตรงทุกจุด — ยืนยันอีกครั้งหลัง migrate ไป Firebase (register → login → เพิ่มผู้ถูกประเมิน → บันทึกผลประเมิน → แดชบอร์ด อัปเดตถูกต้อง)
