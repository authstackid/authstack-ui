// Components
export { AuthStackSignIn } from './components/authstack-sign-in.js';
export { AuthStackCallback } from './components/authstack-callback.js';

// Auth manager — configure once via authManager.configure(...) during app init
export { authManager } from './auth-manager.js';
export type { AuthManager, AuthState, TokenPair, AuthStackConfig } from './auth-manager.js';

