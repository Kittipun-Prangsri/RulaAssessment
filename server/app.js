'use strict';

const express = require('express');
const cors = require('cors');

// ============================================================
// นำเข้า shared singleton (Firebase Admin client + RULA cache)
// ============================================================
const { loadRulaTables, getRulaTables, getCachedAt } = require('./rulaCache');

const app = express();

app.use(cors());
app.use(express.json());

// ============================================================
// Routes
// ============================================================
const assessmentsRouter = require('./routes/assessments');
app.use('/api/assessments', assessmentsRouter);

const authRouter = require('./routes/auth');
app.use('/api/auth', authRouter);

// Health check — แสดงสถานะ cache ด้วย
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    rulaTablesLoaded: !!getRulaTables(),
    rulaTablesCachedAt: getCachedAt()?.toISOString() || null,
  });
});

// Reload RULA tables จาก Firestore โดยไม่ต้อง restart server
// TODO: เพิ่ม middleware ตรวจ admin auth ก่อน deploy production
app.post('/api/admin/reload-rula-tables', async (req, res) => {
  try {
    await loadRulaTables();
    res.json({
      success: true,
      message: 'RULA tables reloaded from Firestore',
      cachedAt: getCachedAt()?.toISOString(),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = app;
