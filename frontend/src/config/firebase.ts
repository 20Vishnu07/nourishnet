import { getApp, getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  type Auth,
  type ConfirmationResult,
} from "firebase/auth";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const missingConfig = Object.entries(firebaseConfig)
  .filter(([, value]) => !value?.trim())
  .map(([key]) => `VITE_FIREBASE_${key.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}`);

let auth: Auth | null = null;
let firebaseConfigError: string | null = null;

if (missingConfig.length > 0) {
  firebaseConfigError =
    `Authentication is unavailable because frontend Firebase configuration is missing: ${missingConfig.join(", ")}.`;
} else {
  try {
    const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
    auth = getAuth(app);
  } catch (error) {
    console.error("Firebase authentication could not be initialized.", error);
    firebaseConfigError =
      "Authentication is unavailable because Firebase could not be initialized. Contact the site administrator.";
  }
}

export { auth, firebaseConfigError, RecaptchaVerifier, signInWithPhoneNumber };
export type { ConfirmationResult };

