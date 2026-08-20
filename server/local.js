'use strict';

// จุดเริ่มต้นสำหรับรัน server บนเครื่อง local (ไม่ใช้ตอน deploy ขึ้น Cloud Functions)

const dotenv = require('dotenv');
dotenv.config();

const app = require('./app');
const { loadRulaTables } = require('./rulaCache');

const PORT = process.env.PORT || 3000;

(async () => {
  try {
    await loadRulaTables();
  } catch (err) {
    console.error('💥 Fatal: Cannot start server without RULA tables:', err.message);
    process.exit(1);
  }

  app.listen(PORT, () => {
    console.log(`🚀 RULA Server running on http://localhost:${PORT}`);
    console.log(`   Health: http://localhost:${PORT}/api/health`);
    console.log(`   Reload tables: POST http://localhost:${PORT}/api/admin/reload-rula-tables`);
  });
})();
