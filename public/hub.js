import {
  auth,
  ensureGoogleSignIn,
  getStandaloneUrl,
  isEmbeddedPreview,
  isFirebaseConfigured,
  normalizeLocalhostOrigin,
  onAuthStateChanged,
  POPUP_FALLBACK_CODES,
  signOut,
} from '/firebase-config.js?v=6';

normalizeLocalhostOrigin();

const authBtn = document.getElementById('hub-auth-btn');
const authLabel = document.getElementById('hub-auth-label');
const authBanner = document.getElementById('hub-auth-banner');

function showOpenInBrowserBanner(message) {
  authBanner.replaceChildren();
  const text = document.createElement('span');
  text.textContent = message;
  const link = document.createElement('a');
  link.href = getStandaloneUrl();
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'Open in Browser to Sign In';
  authBanner.append(text, link);
  authBanner.classList.remove('hidden');
}

function hideBanner() {
  authBanner.classList.add('hidden');
  authBanner.replaceChildren();
}

if (!isFirebaseConfigured || !auth) {
  authLabel.textContent = 'Demo Ready';
  authBtn.disabled = true;
} else {
  let currentUser = null;

  onAuthStateChanged(auth, (user) => {
    currentUser = user && !user.isAnonymous ? user : null;
    hideBanner();
    if (currentUser) {
      const name = (currentUser.displayName || currentUser.email || 'Signed in').split(' ')[0];
      authLabel.textContent = `${name} · Sign out`;
    } else {
      authLabel.textContent = 'Sign in with Google';
    }
  });

  authBtn.addEventListener('click', async () => {
    hideBanner();
    if (currentUser) {
      try {
        await signOut(auth);
      } catch (err) {
        console.error('Sign-out failed:', err);
      }
      return;
    }

    if (isEmbeddedPreview()) {
      showOpenInBrowserBanner('Sign-in popups are restricted inside embedded previews.');
      return;
    }

    authBtn.disabled = true;
    try {
      await ensureGoogleSignIn();
    } catch (err) {
      const code = err?.code || '';
      if (POPUP_FALLBACK_CODES.has(code)) {
        showOpenInBrowserBanner(
          'Your browser blocked the sign-in popup. Open JoshyGames in a standalone tab to sign in.'
        );
      } else {
        authBanner.textContent = 'Could not complete sign-in right now. Please try again.';
        authBanner.classList.remove('hidden');
      }
    } finally {
      authBtn.disabled = false;
    }
  });
}
