import { createSlice, createAsyncThunk } from '@reduxjs/toolkit';
import type { PayloadAction } from '@reduxjs/toolkit';

// ── Types ────────────────────────────────────────────────────────────────────

export interface AuthState {
    status: 'idle' | 'pending' | 'authenticated' | 'error';
    accessToken: string | null;
    refreshToken: string | null;
    error: string | null;
    /** Internal: base URL for all auth API calls, set once via configureAuth(). */
    _apiBase: string;
    /** Internal: when true, refresh token is stored in an HttpOnly cookie, not Redux state. */
    _cookieRefresh: boolean;
}

export interface TokenPair {
    accessToken: string;
    /** Absent when the server is configured to use HttpOnly cookie refresh tokens. */
    refreshToken?: string;
}

export interface AuthStackConfig {
    apiBase: string;
    /** Set to true when the backend uses HttpOnly cookie refresh tokens. Default: false. */
    cookieRefresh?: boolean;
}

// ── Thunks ───────────────────────────────────────────────────────────────────

/**
 * Exchanges a one-time nonce (from the /auth/callback URL) for tokens.
 * Calls GET {apiBase}/exchange?state=<nonce>.
 */
export const exchangeNonce = createAsyncThunk<TokenPair, string, { state: { auth: AuthState } }>(
    'auth/exchangeNonce',
    async (nonce, { getState, rejectWithValue }) =>
    {
        const { _apiBase } = getState().auth;
        const url = `${_apiBase}/exchange?state=${encodeURIComponent(nonce)}`;

        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok)
        {
            const body = await res.json().catch(() => ({})) as { message?: string };
            return rejectWithValue(body.message ?? `Exchange failed (${res.status})`);
        }

        return (await res.json()) as TokenPair;
    }
);

/**
 * Rotates the refresh token. Calls POST {apiBase}/refresh.
 * In cookie mode, the refresh token is sent automatically as an HttpOnly cookie.
 */
export const refreshTokens = createAsyncThunk<TokenPair, void, { state: { auth: AuthState } }>(
    'auth/refreshTokens',
    async (_, { getState, rejectWithValue }) =>
    {
        const { _apiBase, refreshToken, _cookieRefresh } = getState().auth;
        if (!_cookieRefresh && !refreshToken)
        {
            return rejectWithValue('No refresh token available.');
        }

        const res = await fetch(`${_apiBase}/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: _cookieRefresh ? '{}' : JSON.stringify({ refreshToken }),
        });

        if (!res.ok)
        {
            const body = await res.json().catch(() => ({})) as { message?: string };
            return rejectWithValue(body.message ?? `Refresh failed (${res.status})`);
        }

        return (await res.json()) as TokenPair;
    }
);

/**
 * Revokes the current session. Calls POST {apiBase}/logout.
 * In cookie mode, the refresh token is sent automatically as an HttpOnly cookie.
 * Always clears local state regardless of server response.
 */
export const logout = createAsyncThunk<void, void, { state: { auth: AuthState } }>(
    'auth/logout',
    async (_, { getState }) =>
    {
        const { _apiBase, refreshToken, _cookieRefresh } = getState().auth;
        if (!_cookieRefresh && !refreshToken) return;

        // Best-effort — we clear state regardless of outcome
        await fetch(`${_apiBase}/logout`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: _cookieRefresh ? '{}' : JSON.stringify({ refreshToken }),
        }).catch(() => undefined);
    }
);

// ── Slice ────────────────────────────────────────────────────────────────────

const initialState: AuthState = {
    status: 'idle',
    accessToken: null,
    refreshToken: null,
    error: null,
    _apiBase: '',
    _cookieRefresh: false,
};

export const authSlice = createSlice({
    name: 'auth',
    initialState,
    reducers: {
        /**
         * Configures the auth kit. Call once during store setup.
         * Accepts either a plain API base URL string (backward compatible)
         * or an AuthStackConfig object for additional options.
         */
        configureAuth(state, action: PayloadAction<string | AuthStackConfig>)
        {
            if (typeof action.payload === 'string')
            {
                state._apiBase = action.payload.replace(/\/$/, '');
            }
            else
            {
                state._apiBase = action.payload.apiBase.replace(/\/$/, '');
                state._cookieRefresh = action.payload.cookieRefresh ?? false;
            }
        },
        /** Clears auth state without a network call. */
        clearAuth(state)
        {
            state.status = 'idle';
            state.accessToken = null;
            state.refreshToken = null;
            state.error = null;
        },
        /** Updates tokens directly (e.g. after re-auth in base query). */
        setTokens(state, action: PayloadAction<TokenPair>)
        {
            state.status = 'authenticated';
            state.accessToken = action.payload.accessToken;
            if (action.payload.refreshToken !== undefined)
                state.refreshToken = action.payload.refreshToken;
            state.error = null;
        },
    },
    extraReducers: (builder) =>
    {
        // exchangeNonce
        builder
            .addCase(exchangeNonce.pending, (state) =>
            {
                state.status = 'pending';
                state.error = null;
            })
            .addCase(exchangeNonce.fulfilled, (state, { payload }) =>
            {
                state.status = 'authenticated';
                state.accessToken = payload.accessToken;
                if (payload.refreshToken !== undefined)
                    state.refreshToken = payload.refreshToken;
                state.error = null;
            })
            .addCase(exchangeNonce.rejected, (state, { payload }) =>
            {
                state.status = 'error';
                state.error = (payload as string) ?? 'Exchange failed.';
            });

        // refreshTokens
        builder
            .addCase(refreshTokens.pending, (state) =>
            {
                state.status = 'pending';
                state.error = null;
            })
            .addCase(refreshTokens.fulfilled, (state, { payload }) =>
            {
                state.status = 'authenticated';
                state.accessToken = payload.accessToken;
                if (payload.refreshToken !== undefined)
                    state.refreshToken = payload.refreshToken;
                state.error = null;
            })
            .addCase(refreshTokens.rejected, (state, { payload }) =>
            {
                state.status = 'error';
                state.accessToken = null;
                state.refreshToken = null;
                state.error = (payload as string) ?? 'Token refresh failed.';
            });

        // logout
        builder
            .addCase(logout.fulfilled, (state) =>
            {
                state.status = 'idle';
                state.accessToken = null;
                state.refreshToken = null;
                state.error = null;
            })
            .addCase(logout.rejected, (state) =>
            {
                // Clear state regardless — logout is always effective locally
                state.status = 'idle';
                state.accessToken = null;
                state.refreshToken = null;
                state.error = null;
            });
    },
});

export const { configureAuth, clearAuth, setTokens } = authSlice.actions;
export const authReducer = authSlice.reducer;

// ── Selectors ─────────────────────────────────────────────────────────────────

export const selectAccessToken = (state: { auth: AuthState }): string | null =>
    state.auth.accessToken;

export const selectRefreshToken = (state: { auth: AuthState }): string | null =>
    state.auth.refreshToken;

export const selectAuthStatus = (state: { auth: AuthState }): AuthState['status'] =>
    state.auth.status;

export const selectIsAuthenticated = (state: { auth: AuthState }): boolean =>
    state.auth.status === 'authenticated';

export const selectAuthError = (state: { auth: AuthState }): string | null =>
    state.auth.error;
