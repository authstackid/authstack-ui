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
    it('strips trailing slash from apiBase', async () =>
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

    it('accepts an AuthStackConfig object', () =>
    {
        const manager = new AuthManager();
        manager.configure({ apiBase: 'https://api.example.com', cookieRefresh: true });
        expect(manager.status).toBe('idle');
    });
});

// ── clearAuth / setTokens ─────────────────────────────────────────────────────

describe('clearAuth', () =>
{
    it('resets to idle with null tokens', () =>
    {
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at', refreshToken: 'rt' });
        manager.clearAuth();

        expect(manager.status).toBe('idle');
        expect(manager.accessToken).toBeNull();
        expect(manager.refreshToken).toBeNull();
        expect(manager.error).toBeNull();
        expect(manager.isAuthenticated).toBe(false);
    });
});

describe('setTokens', () =>
{
    it('sets authenticated status and tokens', () =>
    {
        const manager = makeManager();
        manager.setTokens({ accessToken: 'new-at', refreshToken: 'new-rt' });

        expect(manager.status).toBe('authenticated');
        expect(manager.accessToken).toBe('new-at');
        expect(manager.refreshToken).toBe('new-rt');
        expect(manager.isAuthenticated).toBe(true);
    });

    it('preserves existing refreshToken when not provided', () =>
    {
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at', refreshToken: 'rt' });
        manager.setTokens({ accessToken: 'new-at' });

        expect(manager.refreshToken).toBe('rt');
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

        const manager = makeManager();
        await manager.exchangeNonce('test-nonce');

        expect(manager.isAuthenticated).toBe(true);
        expect(manager.accessToken).toBe('at1');
        expect(manager.refreshToken).toBe('rt1');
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
            json: async () => ({ accessToken: 'at', refreshToken: 'rt' }),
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
            json: async () => ({ accessToken: 'at', refreshToken: 'rt' }),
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

    it('throws immediately when no refresh token is in state', async () =>
    {
        const manager = makeManager();
        await expect(manager.refreshTokens()).rejects.toThrow('No refresh token available.');
    });

    it('rotates tokens on success', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'new-at', refreshToken: 'new-rt' }),
        }));

        const manager = makeManager();
        manager.setTokens({ accessToken: 'old-at', refreshToken: 'old-rt' });
        await manager.refreshTokens();

        expect(manager.accessToken).toBe('new-at');
        expect(manager.refreshToken).toBe('new-rt');
    });

    it('clears tokens, sets error, and throws on failure', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: false,
            status: 401,
            json: async () => ({}),
        }));

        const manager = makeManager();
        manager.setTokens({ accessToken: 'at', refreshToken: 'rt' });
        await expect(manager.refreshTokens()).rejects.toThrow();

        expect(manager.status).toBe('error');
        expect(manager.accessToken).toBeNull();
        expect(manager.refreshToken).toBeNull();
    });

    it('sends the current refresh token in the request body', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'at', refreshToken: 'rt' }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const manager = makeManager();
        manager.setTokens({ accessToken: 'at', refreshToken: 'my-rt' });
        await manager.refreshTokens();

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

        const manager = makeManager();
        manager.setTokens({ accessToken: 'at', refreshToken: 'rt' });
        await manager.logout();

        expect(manager.status).toBe('idle');
        expect(manager.accessToken).toBeNull();
        expect(manager.refreshToken).toBeNull();
    });

    it('clears state even when server call fails', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

        const manager = makeManager();
        manager.setTokens({ accessToken: 'at', refreshToken: 'rt' });
        await manager.logout();

        expect(manager.status).toBe('idle');
        expect(manager.accessToken).toBeNull();
    });

    it('does not call fetch when no refresh token exists', async () =>
    {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const manager = makeManager();
        await manager.logout();

        expect(fetchMock).not.toHaveBeenCalled();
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
        manager.setTokens({ accessToken: 'at', refreshToken: 'rt' });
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
