import { describe, it, expect, beforeEach, vi } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import {
    authReducer,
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
} from '../../src/store/auth-slice.js';
import type { AuthState } from '../../src/store/auth-slice.js';

function makeStore(apiBase = 'https://api.example.com/api/v1/auth')
{
    const store = configureStore({ reducer: { auth: authReducer } });
    store.dispatch(configureAuth(apiBase));
    return store;
}

// ── configureAuth / clearAuth / setTokens ─────────────────────────────────────

describe('configureAuth', () =>
{
    it('sets _apiBase and strips trailing slash', () =>
    {
        const store = makeStore('https://api.example.com/auth/');
        expect(store.getState().auth._apiBase).toBe('https://api.example.com/auth');
    });
});

describe('clearAuth', () =>
{
    it('resets to idle with null tokens', () =>
    {
        const store = makeStore();
        store.dispatch(setTokens({ accessToken: 'at', refreshToken: 'rt' }));
        store.dispatch(clearAuth());
        const s = store.getState().auth;
        expect(s.status).toBe('idle');
        expect(s.accessToken).toBeNull();
        expect(s.refreshToken).toBeNull();
        expect(s.error).toBeNull();
    });
});

describe('setTokens', () =>
{
    it('sets authenticated status and tokens', () =>
    {
        const store = makeStore();
        store.dispatch(setTokens({ accessToken: 'new-at', refreshToken: 'new-rt' }));
        const s = store.getState().auth;
        expect(s.status).toBe('authenticated');
        expect(s.accessToken).toBe('new-at');
        expect(s.refreshToken).toBe('new-rt');
    });
});

// ── exchangeNonce ─────────────────────────────────────────────────────────────

describe('exchangeNonce', () =>
{
    beforeEach(() => vi.restoreAllMocks());

    it('sets authenticated and stores tokens on success', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'at1', refreshToken: 'rt1' }),
        }));

        const store = makeStore();
        await store.dispatch(exchangeNonce('test-nonce'));

        expect(selectIsAuthenticated({ auth: store.getState().auth })).toBe(true);
        expect(selectAccessToken({ auth: store.getState().auth })).toBe('at1');
        expect(selectRefreshToken({ auth: store.getState().auth })).toBe('rt1');
    });

    it('sets error status when server returns non-ok', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: false,
            status: 404,
            json: async () => ({ message: 'State token not found or expired.' }),
        }));

        const store = makeStore();
        await store.dispatch(exchangeNonce('bad-nonce'));

        expect(selectAuthStatus({ auth: store.getState().auth })).toBe('error');
        expect(selectAuthError({ auth: store.getState().auth })).toBe('State token not found or expired.');
    });

    it('encodes the nonce in the request URL', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'at', refreshToken: 'rt' }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const store = makeStore();
        await store.dispatch(exchangeNonce('nonce with spaces'));

        const calledUrl: string = fetchMock.mock.calls[0][0] as string;
        expect(calledUrl).toContain('nonce%20with%20spaces');
    });
});

// ── refreshTokens ─────────────────────────────────────────────────────────────

describe('refreshTokens', () =>
{
    beforeEach(() => vi.restoreAllMocks());

    it('rejects immediately when no refresh token is in state', async () =>
    {
        const store = makeStore();
        const action = await store.dispatch(refreshTokens());
        expect(refreshTokens.rejected.match(action)).toBe(true);
        expect(action.payload).toBe('No refresh token available.');
    });

    it('rotates tokens on success', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'new-at', refreshToken: 'new-rt' }),
        }));

        const store = makeStore();
        store.dispatch(setTokens({ accessToken: 'old-at', refreshToken: 'old-rt' }));
        await store.dispatch(refreshTokens());

        expect(selectAccessToken({ auth: store.getState().auth })).toBe('new-at');
        expect(selectRefreshToken({ auth: store.getState().auth })).toBe('new-rt');
    });

    it('clears tokens and sets error on failure', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: false,
            status: 401,
            json: async () => ({}),
        }));

        const store = makeStore();
        store.dispatch(setTokens({ accessToken: 'at', refreshToken: 'rt' }));
        await store.dispatch(refreshTokens());

        const s = store.getState().auth;
        expect(s.status).toBe('error');
        expect(s.accessToken).toBeNull();
        expect(s.refreshToken).toBeNull();
    });

    it('sends the current refresh token in the request body', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'at', refreshToken: 'rt' }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const store = makeStore();
        store.dispatch(setTokens({ accessToken: 'at', refreshToken: 'my-rt' }));
        await store.dispatch(refreshTokens());

        const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as { refreshToken: string };
        expect(body.refreshToken).toBe('my-rt');
    });
});

// ── logout ────────────────────────────────────────────────────────────────────

describe('logout', () =>
{
    beforeEach(() => vi.restoreAllMocks());

    it('clears state on success', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

        const store = makeStore();
        store.dispatch(setTokens({ accessToken: 'at', refreshToken: 'rt' }));
        await store.dispatch(logout());

        const s = store.getState().auth;
        expect(s.status).toBe('idle');
        expect(s.accessToken).toBeNull();
        expect(s.refreshToken).toBeNull();
    });

    it('clears state even when server call fails', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

        const store = makeStore();
        store.dispatch(setTokens({ accessToken: 'at', refreshToken: 'rt' }));
        await store.dispatch(logout());

        const s = store.getState().auth;
        expect(s.status).toBe('idle');
        expect(s.accessToken).toBeNull();
    });

    it('does not call fetch when no refresh token exists', async () =>
    {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const store = makeStore();
        await store.dispatch(logout());

        expect(fetchMock).not.toHaveBeenCalled();
    });
});

// ── Selectors ─────────────────────────────────────────────────────────────────

describe('selectors', () =>
{
    it('selectIsAuthenticated is false for idle state', () =>
    {
        const store = makeStore();
        expect(selectIsAuthenticated({ auth: store.getState().auth })).toBe(false);
    });

    it('selectIsAuthenticated is true after setTokens', () =>
    {
        const store = makeStore();
        store.dispatch(setTokens({ accessToken: 'at', refreshToken: 'rt' }));
        expect(selectIsAuthenticated({ auth: store.getState().auth })).toBe(true);
    });
});
