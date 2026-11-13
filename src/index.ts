// The package's main import: functions, classes and types, with no element registered. Each component is a
// subpath of its own (package.json exports), which registers it, so an app ships only the ones it imports.

// Functions and classes: call configure() once during app init. The list is public-api.ts, which the
// browser build puts on window.AuthStack too.
export * from './public-api.js';
export { AuthStack } from './auth-stack.js';

// Types
export type { AuthStackConfig, ProviderConfig, MagicLinkConfig, PasskeyConfig } from './config.js';
// Messages is the type of the `messages` option, and MessageKey the keys it takes.
export type { Messages, MessageKey } from './messages.js';
// LicenseStatus is exported so apps using the SDK functions without components can render attribution themselves.
export type { AuthState, AuthUser, TokenPair, RegistrationInfo, ExchangeResult, LicenseStatus, PasskeyRegistration, PasskeyDevice } from './auth-manager.js';
export type { PrfCredential, PrfUser, PrfOptions, PrfOutputHandler } from './prf.js';
