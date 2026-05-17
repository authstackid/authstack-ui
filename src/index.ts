// Components
export { AuthStackSignIn } from './components/authstack-sign-in.js';
export { AuthStackCallback } from './components/authstack-callback.js';
export { AuthStackRegister } from './components/authstack-register.js';

// Config — call AuthStack.configure() once during app init
export { AuthStack, configure, signOut, getConfig } from './config.js';
export type { AuthStackConfig, ProviderConfig, MagicLinkConfig } from './config.js';

// Auth manager — for advanced usage (token events, refresh, logout)
export { authManager, createAuthenticatedFetch } from './auth-manager.js';
export type { AuthManager, AuthState, AuthUser, TokenPair, RegistrationInfo, ExchangeResult } from './auth-manager.js';
