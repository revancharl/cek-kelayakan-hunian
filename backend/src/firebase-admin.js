const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');

let firebaseServices;

function getFirebaseServices() {
  if (firebaseServices) return firebaseServices;

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error('Firebase Admin environment variables belum lengkap.');
  }

  const app = getApps().find((item) => item.name === 'self-survey-admin')
    || initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey,
      }),
      projectId,
    }, 'self-survey-admin');

  firebaseServices = {
    db: getFirestore(app),
    messaging: getMessaging(app),
  };

  return firebaseServices;
}

module.exports = { getFirebaseServices };
