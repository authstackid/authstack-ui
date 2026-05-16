import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AuthManager } from '../src/auth-manager.js';

function makeManager(apiBase = 'https://api.example.com/api/v1/auth')
{
    const manager = new AuthManager();
    manager.configure(apiBase);
    return manager;
}

// ── configure ─────────────────────────────────────────────────────────────────

describe('configure', () =>
{
    it('strips trailing slash from baseUrl', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'at' }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const manager = new AuthManager();
        manager.configure('https://api.example.com/auth/');
        await manager.exchangeNonce('x');

        const calledUrl = fetchMock.mock.calls[0][0] as string;
        expect(calledUrl).toContain('auth/exchange');
        expect(calledUrl).not.toContain('auth//exchange');
        vi.restoreAllMocks();
    });

    it('accepts an object with baseUrl', () =>
    {
        const manager = new AuthManager();
        manager.configure({ baseUrl: 'https://api.example.com' });
        expect(manager.status).toBe('idle');
    });
});

// ── clearAuth / setTokens ─────────────────────────────────────────────────────

describe('clearAuth', () =>
{
    it('resets to idle with null tokens', () =>
    {
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at' });
        manager.clearAuth();

        expect(manager.status).toBe('idle');
        expect(manager.accessToken).toBeNull();
        expect(manager.error).toBeNull();
        expect(manager.isAuthenticated).toBe(false);
    });
});

describe('setTokens', () =>
{
    it('sets authenticated status and access token', () =>
    {
        const manager = makeManager();
        manager.setTokens({ accessToken: 'new-at' });

        expect(manager.status).toBe('authenticated');
        expect(manager.accessToken).toBe('new-at');
        expect(manager.isAuthenticated).toBe(true);
    });
});

// ── exchangeNonce ─────────────────────────────────────────────────────────────

describe('exchangeNonce', () =>
{
    beforeEach(() => vi.restoreAllMocks());

    it('sets authenticated and stores access token on success', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'at1' }),
        }));

        const manager = makeManager();
        await manager.exchangeNonce('test-nonce');

        expect(manager.isAuthenticated).toBe(true);
        expect(manager.accessToken).toBe('at1');
    });

    it('sets error status and throws when server returns non-ok', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: false,
            status: 404,
            json: async () => ({ message: 'State token not found or expired.' }),
        }));

        const manager = makeManager();
        await expect(manager.exchangeNonce('bad-nonce'))
            .rejects.toThrow('State token not found or expired.');

        expect(manager.status).toBe('error');
        expect(manager.error).toBe('State token not found or expired.');
    });

    it('encodes the nonce in the request URL', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'at' }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const manager = makeManager();
        await manager.exchangeNonce('nonce with spaces');

        const calledUrl = fetchMock.mock.calls[0][0] as string;
        expect(calledUrl).toContain('nonce%20with%20spaces');
    });

    it('emits a change event on success', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'at' }),
        }));

        const manager = makeManager();
        let changeCount = 0;
        manager.addEventListener('change', () => { changeCount++; });
        await manager.exchangeNonce('nonce');

        expect(changeCount).toBeGreaterThan(0);
    });
});

// ── refreshTokens ─────────────────────────────────────────────────────────────

describe('refreshTokens', () =>
{
    beforeEach(() => vi.restoreAllMocks());

    it('updates access token on success', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'new-at' }),
        }));

        const manager = makeManager();
        manager.setTokens({ accessToken: 'old-at' });
        await manager.refreshTokens();

        expect(manager.accessToken).toBe('new-at');
    });

    it('clears tokens, sets error, and throws on failure', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: false,
            status: 401,
            json: async () => ({}),
        }));

        const manager = makeManager();
        manager.setTokens({ accessToken: 'at' });
        await expect(manager.refreshTokens()).rejects.toThrow();

        expect(manager.status).toBe('error');
        expect(manager.accessToken).toBeNull();
    });

    it('sends no body — relies on HttpOnly session cookie', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'at' }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const manager = makeManager();
        await manager.refreshTokens();

        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect(init.body).toBeUndefined();
        expect(init.credentials).toBe('include');
    });
});

// ── logout ────────────────────────────────────────────────────────────────────

describe('logout', () =>
{
    beforeEach(() => vi.restoreAllMocks());

    it('clears state on success', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

        const manager = makeManager();
        manager.setTokens({ accessToken: 'at' });
        await manager.logout();

        expect(manager.status).toBe('idle');
        expect(manager.accessToken).toBeNull();
    });

    it('clears state even when server call fails', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

        const manager = makeManager();
        manager.setTokens({ accessToken: 'at' });
        await manager.logout();

        expect(manager.status).toBe('idle');
        expect(manager.accessToken).toBeNull();
    });

    it('always calls the logout endpoint regardless of auth state', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue({ ok: true });
        vi.stubGlobal('fetch', fetchMock);

        const manager = makeManager();
        await manager.logout();

        expect(fetchMock).toHaveBeenCalledWith(
            'https://api.example.com/api/v1/auth/logout',
            expect.objectContaining({ method: 'POST', credentials: 'include' }),
        );
    });
});

// ── ready ─────────────────────────────────────────────────────────────────────

describe('ready', () =>
{
    beforeEach(() => vi.restoreAllMocks());

    it('resolves after a successful refresh', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'at' }),
        }));

        const manager = makeManager();
        manager.refreshTokens().catch(() => {});
        await expect(manager.ready).resolves.toBeUndefined();
    });

    it('still resolves when refresh fails — never rejects', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: false,
            status: 401,
            json: async () => ({}),
        }));

        const manager = makeManager();
        manager.refreshTokens().catch(() => {});
        // .ready must resolve even when the refresh itself rejects
        await expect(manager.ready).resolves.toBeUndefined();
    });

    it('is immediately resolved before any refresh is called', async () =>
    {
        const manager = makeManager();
        await expect(manager.ready).resolves.toBeUndefined();
    });

    it('updates to track the most recent refreshTokens() call', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'at' }),
        }));

        const manager = makeManager();
        manager.refreshTokens().catch(() => {});
        const first = manager.ready;

        manager.refreshTokens().catch(() => {});
        const second = manager.ready;

        // Each call produces a new promise
        expect(second).not.toBe(first);
        await second;
    });
});

// ── change event ──────────────────────────────────────────────────────────────

describe('change event', () =>
{
    it('fires after setTokens', () =>
    {
        const manager = makeManager();
        let fired = false;
        manager.addEventListener('change', () => { fired = true; });
        manager.setTokens({ accessToken: 'at' });
        expect(fired).toBe(true);
    });

    it('fires after clearAuth', () =>
    {
        const manager = makeManager();
        let fired = false;
        manager.addEventListener('change', () => { fired = true; });
        manager.clearAuth();
        expect(fired).toBe(true);
    });
});

// ── isAuthenticated / state snapshot ─────────────────────────────────────────

describe('selectors', () =>
{
    it('isAuthenticated is false for idle state', () =>
    {
        const manager = makeManager();
        expect(manager.isAuthenticated).toBe(false);
    });

    it('isAuthenticated is true after setTokens', () =>
    {
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at' });
        expect(manager.isAuthenticated).toBe(true);
    });

    it('state snapshot is a copy, not a live reference', () =>
    {
        const manager = makeManager();
        const snap = manager.state;
        manager.setTokens({ accessToken: 'at' });
        expect(snap.accessToken).toBeNull();
    });
});
