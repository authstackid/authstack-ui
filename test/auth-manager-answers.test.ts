import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthManager, MagicLinkError } from '../src/auth-manager.js';

const API = 'https://api.example.com/api/v1/auth';

function makeManager(): AuthManager
{
    const manager = new AuthManager();
    manager.configure(API);
    return manager;
}

function answer(body: unknown, status = 200): Response
{
    return { ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => body } as unknown as Response;
}

// What a dev server sends for a route it doesn't know: a 200 with a page, not JSON.
function htmlPage(): Response
{
    return {
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': 'text/html' }),
        json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0'); },
    } as unknown as Response;
}

function stubFetch(response: () => Promise<Response>): void
{
    vi.stubGlobal('fetch', vi.fn(response));
}

const offline = async (): Promise<Response> => { throw new TypeError('Failed to fetch'); };

afterEach(() => vi.unstubAllGlobals());

describe('exchangeNonce with an answer that is not a sign-in', () =>
{
    it.each([
        ['pending', { status: 'pending' }],
        ['failed', { status: 'failed', accessToken: 'at' }],
        ['without a token', { status: 'ok' }],
        ['with an empty token', { status: 'ok', accessToken: '' }],
    ])('does not sign in on a 200 that is %s', async (_name, body) =>
    {
        stubFetch(async () => answer(body));
        const manager = makeManager();

        await expect(manager.exchangeNonce('n')).rejects.toThrow('did not complete the sign-in');

        expect(manager.status).toBe('error');
        expect(manager.isAuthenticated).toBe(false);
        expect(manager.accessToken).toBeNull();
    });

    it('signs in on a 200 that says the token is in the cookie', async () =>
    {
        stubFetch(async () => answer({ status: 'ok', accessTokenInCookie: true }));
        const manager = makeManager();

        await manager.exchangeNonce('n');

        expect(manager.isAuthenticated).toBe(true);
        expect(manager.accessTokenInCookie).toBe(true);
    });

    it('ends in error, not pending, when the network fails', async () =>
    {
        stubFetch(offline);
        const manager = makeManager();

        await expect(manager.exchangeNonce('n')).rejects.toThrow('Failed to fetch');

        expect(manager.status).toBe('error');
        expect(manager.error).toBe('Failed to fetch');
    });

    it('ends in error, with a message about the server, when the body is not JSON', async () =>
    {
        stubFetch(async () => htmlPage());
        const manager = makeManager();

        await expect(manager.exchangeNonce('n')).rejects.toThrow('Check that baseUrl points at AuthStack');

        expect(manager.status).toBe('error');
    });

    it('does not take a page that is not AuthStack\'s for an unlicensed AuthStack', async () =>
    {
        stubFetch(async () => htmlPage());
        const manager = makeManager();

        await manager.exchangeNonce('n').catch(() => undefined);

        expect(manager.licenseStatus).toBeUndefined();
    });
});

describe('getRegistrationInfo with a body that is not JSON', () =>
{
    it('says the server sent something unreadable', async () =>
    {
        stubFetch(async () => htmlPage());

        await expect(makeManager().getRegistrationInfo('s')).rejects.toThrow('Check that baseUrl points at AuthStack');
    });
});

describe('verifyMagicLink with an answer that is not a sign-in', () =>
{
    it('ends in error, not pending, when the network fails', async () =>
    {
        stubFetch(offline);
        const manager = makeManager();

        await expect(manager.verifyMagicLink('t')).rejects.toThrow('Failed to fetch');

        expect(manager.status).toBe('error');
    });

    it('does not sign in on a 200 without a token', async () =>
    {
        stubFetch(async () => answer({ status: 'ok' }));
        const manager = makeManager();

        await expect(manager.verifyMagicLink('t')).rejects.toThrow('did not complete the sign-in');

        expect(manager.isAuthenticated).toBe(false);
        expect(manager.status).toBe('error');
    });

    it('still carries the code when the link is refused', async () =>
    {
        stubFetch(async () => answer({ error: 'link_expired', message: 'Gone.' }, 404));
        const manager = makeManager();

        const error = await manager.verifyMagicLink('t').catch(e => e);

        expect(error).toBeInstanceOf(MagicLinkError);
        expect(error.code).toBe('link_expired');
        expect(manager.status).toBe('error');
    });
});

describe('register with an answer that is not a sign-in', () =>
{
    it('does not sign in on a 200 without a token', async () =>
    {
        stubFetch(async () => answer({}));
        const manager = makeManager();

        await expect(manager.register('s', 'Ada')).rejects.toThrow('did not complete the sign-in');

        expect(manager.isAuthenticated).toBe(false);
    });
});

describe('refreshTokens with an answer that is not a session', () =>
{
    it('keeps the session it had when the network fails', async () =>
    {
        stubFetch(offline);
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at-1' });

        await expect(manager.refreshTokens()).rejects.toThrow('Failed to fetch');

        expect(manager.status).toBe('authenticated');
        expect(manager.accessToken).toBe('at-1');
    });

    it('keeps the session it had when the body is not JSON, and records no license', async () =>
    {
        stubFetch(async () => htmlPage());
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at-1' });

        await expect(manager.refreshTokens()).rejects.toThrow('Check that baseUrl points at AuthStack');

        expect(manager.status).toBe('authenticated');
        expect(manager.accessToken).toBe('at-1');
        expect(manager.licenseStatus).toBeUndefined();
    });

    it('keeps the session it had when a 200 carries no token', async () =>
    {
        stubFetch(async () => answer({ status: 'pending' }));
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at-1' });

        await expect(manager.refreshTokens()).rejects.toThrow('did not complete the sign-in');

        expect(manager.accessToken).toBe('at-1');
    });

    it('leaves a session that is refused with a 401 error and without its token', async () =>
    {
        stubFetch(async () => answer({}, 401));
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at-1' });

        await expect(manager.refreshTokens()).rejects.toMatchObject({ status: 401 });

        expect(manager.status).toBe('error');
        expect(manager.accessToken).toBeNull();
    });
});
