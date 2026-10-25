// Components
export { AuthStackSignIn } from './components/authstack-sign-in.js';
export { AuthStackCallback } from './components/authstack-callback.js';
export { AuthStackRegister } from './components/authstack-register.js';
export { AuthStackAdminOpen } from './components/authstack-admin-open.js';
export { AuthStackPasskeySignIn } from './components/authstack-passkey-sign-in.js';
export { AuthStackPasskeyRegister } from './components/authstack-passkey-register.js';
export { AuthStackDeviceManager } from './components/authstack-device-manager.js';

// Config — call AuthStack.configure() once during app init
export { AuthStack, configure, signOut, getConfig } from './config.js';
export type { AuthStackConfig, ProviderConfig, MagicLinkConfig, PasskeyConfig } from './config.js';

// Auth manager — for advanced usage (token events, refresh, logout, license status, passkeys)
export { authManager, createAuthenticatedFetch, PasskeyError, RefreshError } from './auth-manager.js';
// LicenseStatus is exported so apps using the SDK functions without components can render attribution themselves.
export type { AuthManager, AuthState, AuthUser, TokenPair, RegistrationInfo, ExchangeResult, LicenseStatus, PasskeyRegistration, PasskeyDevice } from './auth-manager.js';
export { passkeysSupported, conditionalMediationSupported } from './webauthn.js';

// PRF helper — unlock a key the app keeps on the device with a passkey's PRF output; no sign-in in it
export { prfSupported, createPrfCredential, getPrfOutput } from './prf.js';
export type { PrfCredential, PrfUser, PrfOptions, PrfOutputHandler } from './prf.js';
