import { getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.activity',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/drive.apps.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.install',
  'https://www.googleapis.com/auth/drive.meet.readonly',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.photos.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
] as const;

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

// Security requirement: Keep Google OAuth access token strictly in JS memory (never localStorage/sessionStorage).
let cachedAccessToken: string | null = null;
let cachedTokenExpiryMs = 0;

export function getAccessToken(): string | null {
  if (!cachedAccessToken) return null;
  if (cachedTokenExpiryMs > 0 && Date.now() >= cachedTokenExpiryMs) {
    cachedAccessToken = null;
    cachedTokenExpiryMs = 0;
    return null;
  }
  return cachedAccessToken;
}

export function clearCachedToken(): void {
  cachedAccessToken = null;
  cachedTokenExpiryMs = 0;
}

export function getCurrentGoogleUser(): User | null {
  return auth.currentUser;
}

export function subscribeGoogleAuth(onChange: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      clearCachedToken();
    }
    onChange(user);
  });
}

export async function googleDriveSignIn(): Promise<{ user: User; accessToken: string }> {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: 'consent',
    include_granted_scopes: 'true',
  });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;
  if (!accessToken) {
    throw new Error('Token akses Google Drive tidak diterima dari proses login.');
  }

  cachedAccessToken = accessToken;
  // Standard OAuth2 token lifetime is ~3600s; refresh slightly before 55 minutes.
  cachedTokenExpiryMs = Date.now() + 55 * 60 * 1000;

  return { user: result.user, accessToken };
}

export async function googleDriveLogout(): Promise<void> {
  clearCachedToken();
  await signOut(auth);
}
