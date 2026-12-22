import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

const provider = new GoogleAuthProvider();
provider.addScope('https://www.googleapis.com/auth/gmail.readonly');
provider.setCustomParameters({ prompt: 'select_account' });

let isSigningIn = false;
// Keep OAuth access token strictly in memory (never localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

export function initAuth(onSignedOut?: () => void): () => void {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (!user && !isSigningIn) {
      cachedAccessToken = null;
      onSignedOut?.();
    }
  });
}

export function describeAuthError(err: unknown): string {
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

  switch (code) {
    case 'auth/unauthorized-domain':
      return `Gmail sign-in rejected (${code}): "${host}" is not authorized in Firebase Authentication → Settings → Authorized domains.`;
    case 'auth/operation-not-allowed':
      return `Gmail sign-in disabled (${code}): Enable the Google sign-in provider in Firebase Authentication.`;
    case 'auth/popup-blocked':
      return `Popup blocked (${code}): Allow pop-ups for ${host || 'this site'} and click Connect & Scan Gmail again.`;
    case 'auth/cancelled-popup-request':
      return 'Another sign-in window is already open or was interrupted. Close any stray popup and try again.';
    case 'auth/popup-closed-by-user':
      return inIframe
        ? `Sign-in popup closed immediately (${code}). Inside an embedded preview, browser cookie/popup policies often close Google sign-in — open the app URL in a full browser tab and try again.`
        : `Sign-in popup closed before finishing (${code}). Check that third-party cookies are allowed and your Google account is authorized as a test user.`;
    case 'auth/network-request-failed':
      return `Network error during Google sign-in (${code}). Check blockers/firewall and try again.`;
    case 'auth/internal-error':
      return `Google sign-in internal error (${code}): Verify Gmail API and OAuth consent setup for this app.${message ? ` (${message.slice(0, 120)})` : ''}`;
    default:
      if (code) {
        return `Could not connect Gmail (${code}): ${message.slice(0, 140) || 'Please try again.'}`;
      }
      return message ? `Could not connect Gmail: ${message.slice(0, 160)}` : 'Could not connect Gmail.';
  }
}

export async function connectGmail(loginHint?: string): Promise<{ user: User; accessToken: string }> {
  if (isSigningIn) {
    throw Object.assign(new Error('Google popup is already open.'), {
      code: 'auth/cancelled-popup-request',
    });
  }
  try {
    isSigningIn = true;
    const params: Record<string, string> = { prompt: 'select_account' };
    if (loginHint && loginHint.includes('@')) {
      params.login_hint = loginHint.trim();
    }
    provider.setCustomParameters(params);

    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Google signed in, but did not grant Gmail read access. Allow Gmail permission when prompted and try again.'
      );
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function disconnectGmail(): Promise<void> {
  cachedAccessToken = null;
  if (auth.currentUser) {
    await auth.signOut();
  }
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}
