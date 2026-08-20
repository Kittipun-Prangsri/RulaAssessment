'use strict';

/**
 * POST /api/assessments
 * - รับ input ดิบจาก client (ไม่ใช่คะแนน)
 * - คำนวณคะแนนซ้ำด้วย RulaScoringService ฝั่ง server (แหล่งความจริงเดียว)
 * - โหลดตาราง RULA จาก in-memory cache (ดึงมาจาก Firestore ตอน startup)
 * - บันทึกลง Firestore ด้วย Admin SDK
 */

const express = require('express');
const { RulaScoringService } = require('../services/rulaScoringService');
const { auth, db } = require('../firebaseAdmin');
const { getRulaTables } = require('../rulaCache');

const router = express.Router();

// ตรวจสอบ Firebase ID token จาก header แล้วคืน user + profile
async function requireAuth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'unauthorized' });

  try {
    const decoded = await auth.verifyIdToken(token);
    const profileSnap = await db.collection('profiles').doc(decoded.uid).get();

    req.user = { id: decoded.uid, email: decoded.email };
    req.profile = profileSnap.exists ? { id: profileSnap.id, ...profileSnap.data() } : null;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'unauthorized' });
  }
}

router.post('/', requireAuth, async (req, res) => {
  const { assesseeId, taskDescription, sides } = req.body;

  if (!assesseeId || !sides?.right || !sides?.left) {
    return res.status(400).json({ error: 'ข้อมูลไม่ครบถ้วน' });
  }

  // ดึง RULA tables จาก cache (โหลดจาก Firestore ตอน startup)
  const tables = getRulaTables();
  if (!tables) {
    return res.status(503).json({ error: 'RULA lookup tables not available. Please try again shortly.' });
  }

  const scoreCalculator = new RulaScoringService(tables);

  try {
    // 1) ดึงข้อมูลผู้ถูกประเมิน เพื่อ denormalize ชื่อ/ตำแหน่งลงใน assessment doc
    const assesseeSnap = await db.collection('assessees').doc(assesseeId).get();
    if (!assesseeSnap.exists) {
      return res.status(400).json({ error: 'ไม่พบผู้ถูกประเมิน' });
    }
    const assessee = assesseeSnap.data();

    // 2) คำนวณคะแนนจริงฝั่ง server (ไม่เชื่อคะแนนที่ client ส่งมา)
    const rightResult = scoreCalculator.calculateSide(sides.right);
    const leftResult = scoreCalculator.calculateSide(sides.left);

    const buildSide = (input, result) => ({
      upperArm: input.upperArm,
      lowerArm: input.lowerArm,
      wrist: input.wrist,
      wristTwist: input.wristTwist,
      neck: input.neck,
      trunk: input.trunk,
      legs: input.legs,
      muscleUse: input.muscleUse ?? 0,
      forceLoad: input.forceLoad ?? 0,
      tableAScore: result.tableAScore,
      wristArmScore: result.wristArmScore,
      tableBScore: result.tableBScore,
      neckTrunkLegScore: result.neckTrunkLegScore,
      finalScore: result.finalScore,
      actionLevel: result.actionLevel,
      actionLevelLabel: result.actionLevelLabel,
    });

    // 3) บันทึกเป็น assessment doc เดียว (รวม sides ทั้งสองฝั่งไว้ในเอกสารเดียว)
    const now = new Date();
    const docRef = await db.collection('assessments').add({
      assesseeId,
      assesseeName: assessee.fullName || null,
      assesseePosition: assessee.position || null,
      evaluatorId: req.user.id,
      departmentId: req.profile?.departmentId || null,
      taskDescription: taskDescription || null,
      status: 'completed',
      assessedAt: now,
      createdAt: now,
      updatedAt: now,
      sides: {
        right: buildSide(sides.right, rightResult),
        left: buildSide(sides.left, leftResult),
      },
    });

    // 4) แจ้งเตือนถ้า action level สูง
    const highestLevel = Math.max(rightResult.actionLevel, leftResult.actionLevel);
    if (highestLevel >= 3) {
      // TODO: ส่ง LINE Notify / email ไปหา จป. หรือหัวหน้าแผนก
      console.warn(`⚠️  High action level (${highestLevel}) for assessment ${docRef.id}`);
    }

    res.status(201).json({
      assessmentId: docRef.id,
      right: rightResult,
      left: leftResult,
    });
  } catch (err) {
    console.error('Assessment error:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
