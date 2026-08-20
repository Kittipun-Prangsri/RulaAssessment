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

/**
 * POST /api/auth/line-callback
 * - แลก authorization code จาก LINE Login เป็น token
 * - upsert Firebase user (uid = `line:${lineUserId}`) + Firestore profile
 * - คืน Firebase custom token ให้ client เอาไป signInWithCustomToken ต่อ
 */
function decodeIdToken(idToken) {
  const payloadB64 = idToken.split('.')[1];
  const json = Buffer.from(payloadB64, 'base64url').toString('utf8');
  return JSON.parse(json);
}

router.post('/line-callback', async (req, res) => {
  const { code, redirectUri } = req.body;
  if (!code || !redirectUri) {
    return res.status(400).json({ error: 'ข้อมูลไม่ครบถ้วน' });
  }
  if (!process.env.LINE_CHANNEL_ID || !process.env.LINE_CHANNEL_SECRET) {
    return res.status(503).json({ error: 'ยังไม่ได้ตั้งค่า LINE Login บน server' });
  }

  let idTokenPayload;
  try {
    const tokenRes = await fetch('https://api.line.me/oauth2/v2.1/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: process.env.LINE_CHANNEL_ID,
        client_secret: process.env.LINE_CHANNEL_SECRET,
      }),
    });
    const tokenData = await tokenRes.json();
    if (!tokenRes.ok) throw new Error(tokenData.error_description || 'แลก token กับ LINE ไม่สำเร็จ');

    idTokenPayload = decodeIdToken(tokenData.id_token);
    if (idTokenPayload.aud !== process.env.LINE_CHANNEL_ID) {
      throw new Error('id_token audience ไม่ตรงกับ channel');
    }
  } catch (err) {
    console.error('LINE token exchange error:', err);
    return res.status(400).json({ error: err.message || 'เข้าสู่ระบบด้วย LINE ไม่สำเร็จ' });
  }

  const lineUserId = idTokenPayload.sub;
  const displayName = idTokenPayload.name || 'ผู้ใช้ LINE';
  const email = idTokenPayload.email || null;
  const uid = `line:${lineUserId}`;

  try {
    let userRecord;
    try {
      userRecord = await auth.getUser(uid);
    } catch (err) {
      if (err.code !== 'auth/user-not-found') throw err;
      userRecord = await auth.createUser({ uid, email: email || undefined, displayName });
      await db.collection('profiles').doc(uid).set({
        fullName: displayName,
        role: 'evaluator',
        departmentId: null,
        loginProvider: 'line',
        createdAt: new Date(),
      });
    }

    const customToken = await auth.createCustomToken(userRecord.uid);
    res.json({ customToken });
  } catch (err) {
    console.error('LINE login upsert error:', err);
    res.status(500).json({ error: 'ไม่สามารถเข้าสู่ระบบด้วย LINE ได้ กรุณาลองใหม่' });
  }
});

module.exports = router;
