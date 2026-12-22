/**
 * firebase-config.example.js
 * Template konfigurasi untuk migrasi nanti dari localStorage ke Firebase Firestore.
 *
 * Cara pakai di masa depan (JANGAN commit key asli ke repository publik!):
 * 1. Salin file ini menjadi `firebase-config.js` (sudah masuk .gitignore).
 * 2. Isi konfigurasi dari Firebase Console > Project Settings.
 * 3. Aktifkan Firebase Auth & aturan keamanan Firestore (Security Rules).
 * 4. Hubungkan adapter baca/tulis pada `js/storage.js`.
 */
window.FIREBASE_CONFIG = {
  apiKey: "YOUR_FIREBASE_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.firebasestorage.app",
  messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
  appId: "YOUR_APP_ID"
};
