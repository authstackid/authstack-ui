import * as api from './public-api.js';

/**
 * Everything in `public-api.ts` on one object: `AuthStack.configure(...)`, `AuthStack.authManager`.
 * It is the same object the browser build puts on `window.AuthStack`.
 */
export const AuthStack = { ...api };
