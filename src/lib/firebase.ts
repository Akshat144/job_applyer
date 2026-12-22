import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

// Separate provider for app sign-in & cloud sync (standard identity scopes only)
const signInProvider = new GoogleAuthProvider();
signInProvider.setCustomParameters({ prompt: 'select_account' });

// Dedicated provider for Gmail read-only scanning (requested only when scanning Gmail)
const gmailProvider = new GoogleAuthProvider();
gmailProvider.addScope('https://www.googleapis.com/auth/gmail.readonly');
gmailProvider.setCustomParameters({
  prompt: 'select_account consent',
  include_granted_scopes: 'true',
});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isQuotaExceededError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return msg.toLowerCase().includes('quota exceeded') || msg.toLowerCase().includes('resource-exhausted');
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;
export async function testConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

let isSigningIn = false;
// Keep Gmail OAuth access token strictly in memory (never localStorage/sessionStorage)
let cachedGmailAccessToken: string | null = null;

export function initAuth(onSignedOut?: () => void): () => void {
  void testConnection();
  return onAuthStateChanged(auth, (user: User | null) => {
    if (!user && !isSigningIn) {
      cachedGmailAccessToken = null;
      onSignedOut?.();
    }
  });
}

export function onAuthUserChanged(callback: (user: User | null) => void): () => void {
  void testConnection();
  return onAuthStateChanged(auth, (user: User | null) => {
    if (!user && !isSigningIn) {
      cachedGmailAccessToken = null;
    }
    callback(user);
  });
}

export function describeAuthError(err: unknown, context: 'signin' | 'gmail' = 'gmail'): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';
  const message =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message: unknown }).message)
      : err instanceof Error
        ? err.message
        : '';

  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  const inIframe = typeof window !== 'undefined' && window.self !== window.top;
  const label = context === 'signin' ? 'Google sign-in' : 'Gmail sign-in';

  switch (code) {
    case 'auth/unauthorized-domain':
      return `${label} rejected (${code}): Add "${host}" in Firebase Console (project ${firebaseConfig.projectId}) → Authentication → Settings → Authorized domains.`;
    case 'auth/operation-not-allowed':
      return `${label} disabled (${code}): Enable the Google sign-in provider in Firebase Authentication.`;
    case 'auth/popup-blocked':
      return `Popup blocked (${code}): Allow pop-ups for ${host || 'this site'} and try again.`;
    case 'auth/cancelled-popup-request':
      return 'Another sign-in window is already open or was interrupted. Close any stray popup and try again.';
    case 'auth/popup-closed-by-user':
      return inIframe
        ? `Sign-in popup closed immediately (${code}). Inside an embedded preview, browser cookie/popup policies often close Google sign-in — open the app URL in a full browser tab and try again.`
        : `Sign-in popup closed before finishing (${code}). Check that third-party cookies are allowed and try again.`;
    case 'auth/network-request-failed':
      return `Network error during ${label} (${code}). Check blockers/firewall and try again.`;
    case 'auth/internal-error':
      return `${label} internal error (${code}): Verify Google sign-in and OAuth setup for this app.${message ? ` (${message.slice(0, 120)})` : ''}`;
    case 'auth/popup-blocked-by-browser':
      return `Popup blocked (${code}): Allow pop-ups for ${host || 'this site'} and try again.`;
    default:
      if (/gmail read access|permission|scope/i.test(message)) {
        return 'Gmail read permission was not granted. Click Add Gmail and check the Gmail read-only access box in Google’s prompt.';
      }
      if (code) {
        return `Could not complete ${label} (${code}): ${message.slice(0, 140) || 'Please try again.'}`;
      }
      return message
        ? `Could not complete ${label}: ${message.slice(0, 160)}`
        : `Could not complete ${label}.`;
  }
}

export async function signInWithGoogle(): Promise<User> {
  if (isSigningIn) {
    throw Object.assign(new Error('Google popup is already open.'), {
      code: 'auth/cancelled-popup-request',
    });
  }
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, signInProvider);
    return result.user;
  } finally {
    isSigningIn = false;
  }
}

const LEGACY_GMAIL_SESSION_KEY = 'applydesk_v2_gmail_session';

function purgeLegacyGmailStorage(): void {
  try {
    localStorage.removeItem(LEGACY_GMAIL_SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

// Keep Gmail OAuth tokens strictly in memory; purge any legacy localStorage token on load
export function saveGmailSession(_accessToken: string, _email: string): void {
  purgeLegacyGmailStorage();
}

export function loadSavedGmailSession(): { accessToken: string; email: string } | null {
  purgeLegacyGmailStorage();
  return null;
}

export async function signOutUser(): Promise<void> {
  cachedGmailAccessToken = null;
  purgeLegacyGmailStorage();
  if (auth.currentUser) {
    await auth.signOut();
  }
}

export async function connectGmail(
  loginHint?: string
): Promise<{ user: User; accessToken: string }> {
  if (isSigningIn) {
    throw Object.assign(new Error('Google popup is already open.'), {
      code: 'auth/cancelled-popup-request',
    });
  }
  try {
    isSigningIn = true;
    purgeLegacyGmailStorage();
    const params: Record<string, string> = {
      prompt: 'select_account consent',
      include_granted_scopes: 'true',
    };
    if (loginHint && loginHint.includes('@')) {
      params.login_hint = loginHint.trim();
    }
    gmailProvider.setCustomParameters(params);

    const result = await signInWithPopup(auth, gmailProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Google signed in, but did not grant Gmail read access. Allow Gmail permission when prompted and try again.'
      );
    }
    cachedGmailAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedGmailAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function clearGmailToken(): void {
  cachedGmailAccessToken = null;
  purgeLegacyGmailStorage();
}

export async function disconnectGmail(): Promise<void> {
  clearGmailToken();
  // Keep user signed into ApplyDesk cloud sync when disconnecting only Gmail token
}

export function getAccessToken(): string | null {
  return cachedGmailAccessToken;
}
