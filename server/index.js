'use strict';

// จุดเริ่มต้นสำหรับ deploy ขึ้น Cloud Functions for Firebase (2nd gen)
// ห่อ Express app เดิมด้วย onRequest — ไม่เรียก app.listen() เอง

const { onRequest } = require('firebase-functions/v2/https');
const { setGlobalOptions } = require('firebase-functions/v2');

setGlobalOptions({ region: 'asia-southeast1', maxInstances: 10 });

const app = require('./app');
const { loadRulaTables, getRulaTables } = require('./rulaCache');

// โหลดตาราง RULA ครั้งเดียวตอน cold start แล้ว cache ไว้ข้าม request ที่ warm instance เดียวกัน
let tablesReady = null;
function ensureTablesLoaded() {
  if (!tablesReady) tablesReady = loadRulaTables();
  return tablesReady;
}

exports.api = onRequest(async (req, res) => {
  if (!getRulaTables()) {
    await ensureTablesLoaded();
  }
  return app(req, res);
});
