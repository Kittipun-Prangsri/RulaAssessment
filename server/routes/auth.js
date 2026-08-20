'use strict';

/**
 * POST /api/auth/register
 * - สร้าง Firebase Auth user + Firestore profile doc พร้อมกัน
 * - แทน Postgres trigger `handle_new_user` เดิมของ Supabase
 */

const express = require('express');
const { auth, db } = require('../firebaseAdmin');

const router = express.Router();

router.post('/register', async (req, res) => {
  const { email, password, fullName } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'ต้องระบุอีเมลและรหัสผ่าน' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร' });
  }

  let userRecord;
  try {
    userRecord = await auth.createUser({
      email,
      password,
      displayName: fullName || email.split('@')[0],
    });
  } catch (err) {
    const message = err.code === 'auth/email-already-exists'
      ? 'อีเมลนี้ถูกใช้งานแล้ว'
      : err.message;
    return res.status(400).json({ error: message });
  }

  try {
    await db.collection('profiles').doc(userRecord.uid).set({
      fullName: fullName || email.split('@')[0],
      role: 'evaluator',
      departmentId: null,
      createdAt: new Date(),
    });
  } catch (err) {
    // profile สร้างไม่สำเร็จ — ลบ user ที่เพิ่งสร้างเพื่อไม่ให้ค้างเป็น user ไม่มี profile
    await auth.deleteUser(userRecord.uid).catch(() => {});
    console.error('Register profile error:', err);
    return res.status(500).json({ error: 'ไม่สามารถสร้างบัญชีผู้ใช้ได้ กรุณาลองใหม่' });
  }

  res.status(201).json({ uid: userRecord.uid, email: userRecord.email });
});

module.exports = router;
