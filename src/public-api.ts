// The functions and classes the package exports by name, apart from the components, listed once.
// index.ts re-exports this file for bundlers, and auth-stack.ts puts the same list on one object for
// window.AuthStack. Add an export here and both entry points have it.
export { configure, getConfig, getUser, redirectIfSignedIn, signOut } from './config.js';
export { AuthManager, authManager, createAuthenticatedFetch, MagicLinkError, PasskeyError, RefreshError } from './auth-manager.js';
export { passkeysSupported, conditionalMediationSupported } from './webauthn.js';

// PRF helper: unlock a key the app keeps on the device with a passkey's PRF output; no sign-in in it
export { prfSupported, createPrfCredential, getPrfOutput } from './prf.js';
