// Firebase setup for Phase 1 (not wired into the store yet).
// Spark plan: Firestore + Auth + Hosting + FCM, all $0. Scheduled jobs run in
// GitHub Actions instead of Cloud Functions (docs/PLAN.md section 2.3).

import { initializeApp, type FirebaseApp } from "firebase/app";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore
} from "firebase/firestore";

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID
};

export const firebaseConfigured = Boolean(config.apiKey && config.projectId);

let app: FirebaseApp | null = null;
let db: Firestore | null = null;

/** Returns Firestore with offline persistence (writes queue while offline), or null until .env.local is filled in. */
export function getDb(): Firestore | null {
  if (!firebaseConfigured) return null;
  if (!db) {
    app = initializeApp(config);
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
    });
  }
  return db;
}
