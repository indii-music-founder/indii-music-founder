import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAuth } from 'firebase/auth';
import { getFunctions } from 'firebase/functions';

/**
 * Firebase client config for the admin dashboard.
 *
 * These are public identifiers (not secrets) — they identify the project for
 * Identity Platform. Authorization is enforced server-side: the Express backend
 * (server.ts requireAdminAuth) only accepts ID tokens whose email ends in
 * @indii.music, and Firestore Security Rules gate the data itself.
 *
 * Values come from Vite env (VITE_FIREBASE_*) with the production project as a
 * fallback so the dashboard works out of the box.
 */
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
  throw new Error("Missing Firebase environment variables. Please check your .env file.");
}

export const app = initializeApp(firebaseConfig);

/**
 * Admin callables (Benchmarks, founding-artist invitations) check App Check in
 * production, as the studio's do. This uses the studio's reCAPTCHA Enterprise
 * key, so the dashboard's host must be on that key's allowed domains.
 */
const appCheckKey = import.meta.env.VITE_FIREBASE_APP_CHECK_KEY;
if (appCheckKey) {
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(appCheckKey), isTokenAutoRefreshEnabled: true });
} else {
  console.warn('[firebase] VITE_FIREBASE_APP_CHECK_KEY is not set: admin callables will be refused where App Check is enforced.');
}
export const auth = getAuth(app);
export const functions = getFunctions(app, 'us-central1');

/** localStorage key the data modules read their Bearer token from. */
export const ADMIN_TOKEN_KEY = 'indii_admin_token';

/** Helper to retrieve or proactively refresh the admin ID token. */
export const getAdminToken = async (): Promise<string | null> => {
  try {
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      localStorage.setItem(ADMIN_TOKEN_KEY, token);
      return token;
    }
    return localStorage.getItem(ADMIN_TOKEN_KEY);
  } catch {
    return localStorage.getItem(ADMIN_TOKEN_KEY);
  }
};
