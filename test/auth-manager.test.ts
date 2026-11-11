import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AuthManager, MagicLinkError } from '../src/auth-manager.js';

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

    it('posts the nonce in the body and never puts it in the URL', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ accessToken: 'at' }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const manager = makeManager();
        await manager.exchangeNonce('nonce with spaces');

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('https://api.example.com/api/v1/auth/exchange');
        expect(init.method).toBe('POST');
        expect(init.credentials).toBe('include');
        expect(JSON.parse(init.body as string)).toEqual({ state: 'nonce with spaces' });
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

// ── getRegistrationInfo ───────────────────────────────────────────────────────

describe('getRegistrationInfo', () =>
{
    beforeEach(() => vi.restoreAllMocks());

    it('posts the state in the body and returns the email and name', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ status: 'registration_required', email: 'a@example.com', name: 'A' }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const info = await makeManager().getRegistrationInfo('pending-state');

        expect(info).toEqual({ email: 'a@example.com', name: 'A' });
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('https://api.example.com/api/v1/auth/exchange');
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body as string)).toEqual({ state: 'pending-state' });
    });
});

// ── verifyMagicLink ───────────────────────────────────────────────────────────

describe('verifyMagicLink', () =>
{
    beforeEach(() => vi.restoreAllMocks());

    it('posts the token in the body, never the URL, and signs in', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ status: 'ok', accessToken: 'at-link' }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const manager = makeManager();
        await manager.verifyMagicLink('link-token');

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('https://api.example.com/api/v1/auth/magic-link/verify');
        expect(init.method).toBe('POST');
        expect(init.credentials).toBe('include');
        expect(JSON.parse(init.body as string)).toEqual({ token: 'link-token' });
        expect(manager.isAuthenticated).toBe(true);
        expect(manager.accessToken).toBe('at-link');
    });

    it('throws a MagicLinkError with the backend\'s code when the link is refused', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: false,
            status: 404,
            json: async () => ({ error: 'link_expired', message: 'This sign-in link has expired or was already used.' }),
        }));

        const manager = makeManager();
        const failure = await manager.verifyMagicLink('spent').catch((err: unknown) => err);

        expect(failure).toBeInstanceOf(MagicLinkError);
        expect((failure as MagicLinkError).code).toBe('link_expired');
        expect((failure as MagicLinkError).message).toBe('This sign-in link has expired or was already used.');
        expect(manager.status).toBe('error');
        expect(manager.isAuthenticated).toBe(false);
    });

    it('leaves the code out when the answer has no error body', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: false,
            status: 502,
            json: async () => { throw new Error('not json'); },
        }));

        const failure = await makeManager().verifyMagicLink('t').catch((err: unknown) => err);

        expect(failure).toBeInstanceOf(MagicLinkError);
        expect((failure as MagicLinkError).code).toBeUndefined();
        expect((failure as MagicLinkError).message).toBe('Sign-in failed (502)');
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

// ── licenseStatus ─────────────────────────────────────────────────────────────

// Builds a fetch response double carrying an optional X-AuthStack header, so tests can model a
// licensed backend, an unlicensed one, and a proxy error page that never passed through AuthStack.
function responseWithLicense(ok: boolean, license?: string)
{
    const headers = new Headers();
    if (license !== undefined) headers.set('X-AuthStack', license);
    return { ok, status: ok ? 200 : 502, headers, json: async () => ({ accessToken: 'at' }) };
}

describe('licenseStatus', () =>
{
    beforeEach(() => vi.restoreAllMocks());

    it('is undefined before any response has reported it', () =>
    {
        expect(makeManager().licenseStatus).toBeUndefined();
    });

    it.each([
        ['ok', 'ok'],
        ['unregistered', 'unregistered'],
        ['expired', 'expired'],
        ['EXPIRED', 'expired'],
    ])('records %s from the X-AuthStack header', async (header, expected) =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(responseWithLicense(true, header)));

        const manager = makeManager();
        await manager.refreshTokens();

        expect(manager.licenseStatus).toBe(expected);
    });

    it('treats a successful response without the header as unregistered', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(responseWithLicense(true)));

        const manager = makeManager();
        await manager.refreshTokens();

        expect(manager.licenseStatus).toBe('unregistered');
    });

    it('ignores a failed response without the header', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(responseWithLicense(false)));

        const manager = makeManager();
        await manager.refreshTokens().catch(() => {});

        expect(manager.licenseStatus).toBeUndefined();
    });

    it('records the header from a failed response that carries it', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(responseWithLicense(false, 'expired')));

        const manager = makeManager();
        await manager.refreshTokens().catch(() => {});

        expect(manager.licenseStatus).toBe('expired');
    });

    it('dispatches a license event only when the status changes', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(responseWithLicense(true, 'ok')));

        const manager = makeManager();
        let events = 0;
        manager.addEventListener('license', () => { events++; });
        await manager.refreshTokens();
        await manager.refreshTokens();

        expect(events).toBe(1);
    });
});

// ── resolveLicenseStatus ──────────────────────────────────────────────────────

describe('resolveLicenseStatus', () =>
{
    beforeEach(() => vi.restoreAllMocks());

    it('probes the providers endpoint when no response has reported a status', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue(responseWithLicense(true, 'unregistered'));
        vi.stubGlobal('fetch', fetchMock);

        const manager = makeManager();

        await expect(manager.resolveLicenseStatus()).resolves.toBe('unregistered');
        expect(fetchMock).toHaveBeenCalledWith('https://api.example.com/api/v1/auth/providers');
    });

    it('shares one request between concurrent callers', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue(responseWithLicense(true, 'ok'));
        vi.stubGlobal('fetch', fetchMock);

        const manager = makeManager();
        await Promise.all([manager.resolveLicenseStatus(), manager.resolveLicenseStatus()]);

        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('skips the request when a response has already reported a status', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue(responseWithLicense(true, 'ok'));
        vi.stubGlobal('fetch', fetchMock);

        const manager = makeManager();
        await manager.refreshTokens();
        await manager.resolveLicenseStatus();

        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('resolves undefined and probes again after a network failure', async () =>
    {
        const fetchMock = vi.fn()
            .mockRejectedValueOnce(new Error('Network error'))
            .mockResolvedValueOnce(responseWithLicense(true, 'expired'));
        vi.stubGlobal('fetch', fetchMock);

        const manager = makeManager();

        await expect(manager.resolveLicenseStatus()).resolves.toBeUndefined();
        await expect(manager.resolveLicenseStatus()).resolves.toBe('expired');
    });
});

// ── takeRedirectUrl ───────────────────────────────────────────────────────────

describe('takeRedirectUrl', () =>
{
    function stubAnswer(body: unknown): void
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, headers: new Headers(), json: async () => body }));
    }

    afterEach(() =>
    {
        vi.unstubAllGlobals();
    });

    it('hands over the destination a redeemed nonce came with, once', async () =>
    {
        const manager = makeManager();
        stubAnswer({ status: 'ok', accessToken: 'at', redirectUrl: '/welcome' });

        await manager.exchangeNonce('n');

        expect(manager.takeRedirectUrl()).toBe('/welcome');
        expect(manager.takeRedirectUrl()).toBeUndefined();
    });

    it('hands over the destination of a magic link sign-in', async () =>
    {
        const manager = makeManager();
        stubAnswer({ status: 'ok', accessToken: 'at', redirectUrl: '/from-link' });

        await manager.verifyMagicLink('t');

        expect(manager.takeRedirectUrl()).toBe('/from-link');
    });

    it('hands over the destination of a registration', async () =>
    {
        const manager = makeManager();
        stubAnswer({ accessToken: 'at', redirectUrl: '/onboarding' });

        await manager.register('state', 'Ada');

        expect(manager.takeRedirectUrl()).toBe('/onboarding');
    });

    it('has none when the backend sent none, or an empty one', async () =>
    {
        const manager = makeManager();
        stubAnswer({ status: 'ok', accessToken: 'at', redirectUrl: '' });

        await manager.exchangeNonce('n');

        expect(manager.takeRedirectUrl()).toBeUndefined();
    });

    it('does not keep the destination across a refresh, which has none of its own', async () =>
    {
        const manager = makeManager();
        stubAnswer({ status: 'ok', accessToken: 'at', redirectUrl: '/welcome' });
        await manager.exchangeNonce('n');
        stubAnswer({ accessToken: 'at-2' });

        await manager.refreshTokens();

        expect(manager.takeRedirectUrl()).toBeUndefined();
    });

    it('is cleared with the rest of the state', async () =>
    {
        const manager = makeManager();
        stubAnswer({ status: 'ok', accessToken: 'at', redirectUrl: '/welcome' });
        await manager.exchangeNonce('n');

        manager.clearAuth();

        expect(manager.takeRedirectUrl()).toBeUndefined();
    });
});
