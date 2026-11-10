// Components
export { AuthStackSignIn } from './components/authstack-sign-in.js';
export { AuthStackCallback } from './components/authstack-callback.js';
export { AuthStackRegister } from './components/authstack-register.js';
export { AuthStackAdminOpen } from './components/authstack-admin-open.js';
export { AuthStackPasskeySignIn } from './components/authstack-passkey-sign-in.js';
export { AuthStackPasskeyRegister } from './components/authstack-passkey-register.js';
export { AuthStackDeviceManager } from './components/authstack-device-manager.js';

// Functions and classes: call configure() once during app init. The list is public-api.ts, which the
// browser build puts on window.AuthStack too.
export * from './public-api.js';
export { AuthStack } from './auth-stack.js';

// Types
export type { AuthStackConfig, ProviderConfig, MagicLinkConfig, PasskeyConfig } from './config.js';
// LicenseStatus is exported so apps using the SDK functions without components can render attribution themselves.
export type { AuthState, AuthUser, TokenPair, RegistrationInfo, ExchangeResult, LicenseStatus, PasskeyRegistration, PasskeyDevice } from './auth-manager.js';
export type { PrfCredential, PrfUser, PrfOptions, PrfOutputHandler } from './prf.js';
