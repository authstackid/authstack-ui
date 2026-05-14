// Components
export { AuthStackSignIn } from './components/authstack-sign-in.js';
export { AuthStackCallback } from './components/authstack-callback.js';

// Store — slice, reducer, actions, thunks, selectors
export {
    authReducer,
    authSlice,
    configureAuth,
    clearAuth,
    setTokens,
    exchangeNonce,
    refreshTokens,
    logout,
    selectAccessToken,
    selectRefreshToken,
    selectAuthStatus,
    selectIsAuthenticated,
    selectAuthError,
} from './store/auth-slice.js';
export type { AuthState, TokenPair, AuthStackConfig } from './store/auth-slice.js';

// Base query factory
export { createAuthenticatedBaseQuery } from './store/base-query.js';
