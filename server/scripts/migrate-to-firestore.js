'use strict';

/**
 * migrate-to-firestore.js — สคริปต์ย้ายข้อมูลครั้งเดียวจาก Supabase (Postgres) ไป Firestore
 *
 * รันจากโฟลเดอร์ server/:
 *   npm run migrate:firestore
 *
 * ต้องมี SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY อยู่ใน server/.env (ของเดิม)
 * และต้อง config Firebase Admin ให้พร้อมใช้งานแล้ว (ดู firebaseAdmin.js)
 *
 * ปลอดภัยที่จะรันซ้ำ — ใช้ .set() overwrite ด้วย id เดิมจาก Supabase เสมอ
 */

require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const { auth, db } = require('../firebaseAdmin');
const localRulaTables = require('../data/rulaTables.json');

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error('❌ ต้องตั้งค่า SUPABASE_URL และ SUPABASE_SERVICE_ROLE_KEY ใน server/.env ก่อนรัน migration');
  process.exit(1);
}

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const toDate = (value) => (value ? new Date(value) : new Date());

async function migrateDepartments() {
  const { data, error } = await supabase.from('departments').select('*');
  if (error) throw error;

  for (const row of data) {
    await db.collection('departments').doc(row.id).set({
      name: row.name,
      hospitalName: row.hospital_name || null,
      createdAt: toDate(row.created_at),
    });
  }
  console.log(`✅ departments: ${data.length} รายการ`);
  return data;
}

async function migrateUsersAndProfiles() {
  const { data: profiles, error: profileErr } = await supabase.from('profiles').select('*');
  if (profileErr) throw profileErr;
  const profileById = new Map(profiles.map((p) => [p.id, p]));

  // ดึงรายชื่อ auth.users ทั้งหมด (มี email ที่ profiles table ไม่มี)
  let allUsers = [];
  let page = 1;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    allUsers = allUsers.concat(data.users);
    if (data.users.length < 1000) break;
    page += 1;
  }

  let createdCount = 0;
  let missingProfileCount = 0;
  const resetEmails = [];

  for (const user of allUsers) {
    const profile = profileById.get(user.id);
    // ถ้าไม่มี profile row ใน Supabase (เช่น trigger handle_new_user ไม่เคยรันให้ user นี้)
    // ให้ตั้งค่า default เดียวกับที่ trigger เดิมจะสร้างให้ แทนการข้ามไปเฉยๆ (จะทำให้ login ไม่ได้)
    const fullName = profile?.full_name || user.user_metadata?.full_name || user.email.split('@')[0];
    const role = profile?.role || 'evaluator';
    const departmentId = profile?.department_id || null;
    if (!profile) missingProfileCount += 1;

    try {
      await auth.createUser({
        uid: user.id,
        email: user.email,
        emailVerified: !!user.email_confirmed_at,
        displayName: fullName,
        // สุ่มรหัสผ่านชั่วคราว — ผู้ใช้ต้อง reset password ใหม่หลัง migrate (ดูหมายเหตุท้ายสคริปต์)
        password: require('crypto').randomBytes(24).toString('hex'),
      });
      createdCount += 1;
    } catch (err) {
      if (err.code !== 'auth/uid-already-exists') throw err;
      // มี Firebase user นี้อยู่แล้ว (รันสคริปต์ซ้ำ) — ข้ามการสร้าง
    }

    await db.collection('profiles').doc(user.id).set({
      fullName,
      role,
      departmentId,
      createdAt: toDate(profile?.created_at),
    });
    resetEmails.push(user.email);
  }

  console.log(`✅ profiles/users: สร้างใหม่ ${createdCount} คน, เขียน profile ทั้งหมด ${resetEmails.length} คน (${missingProfileCount} คนไม่มี profile เดิมใน Supabase — ใช้ค่า default แทน)`);
  return resetEmails;
}

async function migrateAssessees() {
  const { data, error } = await supabase.from('assessees').select('*');
  if (error) throw error;

  const byId = new Map();
  for (const row of data) {
    await db.collection('assessees').doc(row.id).set({
      fullName: row.full_name,
      employeeCode: row.employee_code || null,
      position: row.position || null,
      departmentId: row.department_id || null,
      createdAt: toDate(row.created_at),
    });
    byId.set(row.id, row);
  }
  console.log(`✅ assessees: ${data.length} รายการ`);
  return byId;
}

function buildSideDoc(row) {
  if (!row) return null;
  return {
    upperArm: row.upper_arm_score,
    lowerArm: row.lower_arm_score,
    wrist: row.wrist_score,
    wristTwist: row.wrist_twist_score,
    neck: row.neck_score,
    trunk: row.trunk_score,
    legs: row.legs_score,
    muscleUse: row.muscle_use_score || 0,
    forceLoad: row.force_load_score || 0,
    tableAScore: row.table_a_score,
    wristArmScore: row.wrist_arm_score,
    tableBScore: row.table_b_score,
    neckTrunkLegScore: row.neck_trunk_leg_score,
    finalScore: row.final_score,
    actionLevel: row.action_level,
  };
}

async function migrateAssessments(assesseeById) {
  const { data: assessments, error: assessErr } = await supabase.from('assessments').select('*');
  if (assessErr) throw assessErr;

  const { data: sides, error: sidesErr } = await supabase.from('assessment_sides').select('*');
  if (sidesErr) throw sidesErr;

  const sidesByAssessment = new Map();
  for (const row of sides) {
    if (!sidesByAssessment.has(row.assessment_id)) sidesByAssessment.set(row.assessment_id, {});
    sidesByAssessment.get(row.assessment_id)[row.side] = row;
  }

  for (const row of assessments) {
    const assessee = assesseeById.get(row.assessee_id);
    const sidePair = sidesByAssessment.get(row.id) || {};

    await db.collection('assessments').doc(row.id).set({
      assesseeId: row.assessee_id,
      assesseeName: assessee?.full_name || null,
      assesseePosition: assessee?.position || null,
      evaluatorId: row.evaluator_id,
      departmentId: row.department_id || null,
      taskDescription: row.task_description || null,
      photoUrl: row.photo_url || null,
      status: row.status,
      assessedAt: toDate(row.assessed_at),
      createdAt: toDate(row.created_at),
      updatedAt: toDate(row.updated_at),
      sides: {
        right: buildSideDoc(sidePair.right),
        left: buildSideDoc(sidePair.left),
      },
    });
  }
  console.log(`✅ assessments: ${assessments.length} รายการ (พร้อม sides ${sides.length} แถว)`);
}

// Firestore ห้ามเก็บ array ซ้อน array โดยตรง (matrix เป็น array 2 มิติ)
// จึงเก็บเป็น { cols, flat } แทน — สอดคล้องกับ rulaCache.js ฝั่ง server
function flattenMatrix(table) {
  return { cols: table.matrix[0].length, flat: table.matrix.flat() };
}

async function migrateRulaTables() {
  const { data, error } = await supabase
    .from('rula_lookup_tables')
    .select('table_name, data')
    .eq('is_active', true)
    .eq('version', 'v1');
  if (error) throw error;

  const tables = {};
  for (const row of data) tables[row.table_name] = row.data;

  await db.collection('config').doc('rulaTables').set({
    table_a: flattenMatrix(tables.table_a || localRulaTables.table_a),
    table_b: flattenMatrix(tables.table_b || localRulaTables.table_b),
    table_c: flattenMatrix(tables.table_c || localRulaTables.table_c),
    action_levels: localRulaTables.action_levels,
  });
  console.log('✅ config/rulaTables: บันทึกแล้ว');
}

async function main() {
  console.log('🚀 เริ่ม migrate ข้อมูลจาก Supabase → Firestore\n');

  await migrateDepartments();
  const resetEmails = await migrateUsersAndProfiles();
  const assesseeById = await migrateAssessees();
  await migrateAssessments(assesseeById);
  await migrateRulaTables();

  console.log('\n🎉 Migrate เสร็จสมบูรณ์');
  console.log('\n⚠️  หมายเหตุสำคัญ: รหัสผ่านเดิมย้ายมาไม่ได้ (Supabase ไม่ export hash ที่ Firebase ใช้ได้)');
  console.log('   ผู้ใช้ทุกคนต้องตั้งรหัสผ่านใหม่ผ่าน "ลืมรหัสผ่าน" ใน Firebase Auth ก่อนเข้าสู่ระบบครั้งแรก');
  console.log(`   รายชื่ออีเมลที่ต้อง reset password (${resetEmails.length} คน):`);
  resetEmails.forEach((email) => console.log(`   - ${email}`));
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('💥 Migration ล้มเหลว:', err);
    process.exit(1);
  });
