'use strict';

/**
 * firebaseAdmin.js — Firebase Admin SDK singleton (Auth + Firestore)
 * แยกออกมาเพื่อป้องกัน circular dependency ระหว่าง app.js ↔ routes/
 */

const admin = require('firebase-admin');

if (!admin.apps.length) {
  const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;

  admin.initializeApp({
    credential: serviceAccountPath
      ? admin.credential.cert(require(require('path').resolve(serviceAccountPath)))
      : admin.credential.applicationDefault(),
    projectId: process.env.FIREBASE_PROJECT_ID,
  });
}

const auth = admin.auth();
const db = admin.firestore();

module.exports = { admin, auth, db };
