'use strict';

/**
 * rulaCache.js — ตัวกลางเก็บ RULA tables cache (โหลดจาก Firestore ตอน startup)
 */

const { db } = require('./firebaseAdmin');

// Firestore ห้ามเก็บ array ซ้อน array โดยตรง (matrix เป็น array 2 มิติ)
// จึงเก็บเป็น { cols, flat } แล้วค่อยประกอบกลับเป็น 2D array ตอนโหลด
function unflattenMatrix({ cols, flat }) {
  const matrix = [];
  for (let i = 0; i < flat.length; i += cols) {
    matrix.push(flat.slice(i, i + cols));
  }
  return { matrix };
}

// ============================================================
// In-Memory Cache
// ============================================================
let _tables = null;
let _cachedAt = null;

async function loadRulaTables() {
  console.log('📊 Loading RULA lookup tables from Firestore...');
  try {
    const snap = await db.collection('config').doc('rulaTables').get();
    if (!snap.exists) throw new Error('config/rulaTables document not found in Firestore');

    const data = snap.data();
    const required = ['table_a', 'table_b', 'table_c'];
    for (const key of required) {
      if (!data[key]) throw new Error(`Missing required table: ${key}`);
    }

    _tables = {
      table_a: unflattenMatrix(data.table_a),
      table_b: unflattenMatrix(data.table_b),
      table_c: unflattenMatrix(data.table_c),
      action_levels: data.action_levels || require('./data/rulaTables.json').action_levels,
    };
    _cachedAt = new Date();
    console.log(`✅ RULA tables loaded from Firestore. Cached at: ${_cachedAt.toISOString()}`);
    return _tables;
  } catch (err) {
    console.error('❌ Failed to load RULA tables from Firestore:', err.message);

    // Fallback — โหลดจาก JSON file ในเครื่อง ให้ server ยังทำงานได้
    console.warn('⚠️  Falling back to local rulaTables.json');
    const localTables = require('./data/rulaTables.json');
    _tables = {
      table_a: localTables.table_a,
      table_b: localTables.table_b,
      table_c: localTables.table_c,
      action_levels: localTables.action_levels,
    };
    _cachedAt = new Date();
    console.log('✅ Loaded RULA tables from local fallback JSON.');
    return _tables;
  }
}

function getRulaTables() {
  return _tables;
}

function getCachedAt() {
  return _cachedAt;
}

module.exports = { loadRulaTables, getRulaTables, getCachedAt };
