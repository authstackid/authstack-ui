import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthManager, createAuthenticatedFetch } from '../src/auth-manager.js';

const API = 'https://api.example.com/api/v1/auth';
const RESOURCE = 'https://api.example.com/api/v1/things';

function jsonResponse(body: unknown, status = 200): Response
{
    return { ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => body } as unknown as Response;
}

function makeManager(): AuthManager
{
    const manager = new AuthManager();
    manager.configure(API);
    return manager;
}

async function cookieModeManager(): Promise<AuthManager>
{
    const manager = makeManager();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ accessTokenInCookie: true })));
    await manager.refreshTokens();
    return manager;
}

afterEach(() => vi.unstubAllGlobals());

describe('createAuthenticatedFetch with a Request', () =>
{
    it('keeps the headers the Request carries and adds the token', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}));
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at-1' });
        const request = new Request(RESOURCE, { headers: { 'Content-Type': 'application/json', 'X-Tenant': 'acme' } });

        await createAuthenticatedFetch(manager)(request);

        const headers = new Headers((fetchMock.mock.calls[0][1] as RequestInit).headers);
        expect(headers.get('Content-Type')).toBe('application/json');
        expect(headers.get('X-Tenant')).toBe('acme');
        expect(headers.get('Authorization')).toBe('Bearer at-1');
    });

    it('prefers the headers of the init, as fetch does', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}));
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at-1' });
        const request = new Request(RESOURCE, { headers: { 'X-Tenant': 'acme' } });

        await createAuthenticatedFetch(manager)(request, { headers: { 'X-Other': '1' } });

        const headers = new Headers((fetchMock.mock.calls[0][1] as RequestInit).headers);
        expect(headers.get('X-Other')).toBe('1');
        expect(headers.get('X-Tenant')).toBeNull();
    });

    it('sends the body again, and the renewed token, when it replays after a 401', async () =>
    {
        const bodies: string[] = [];
        const bearers: (string | null)[] = [];
        vi.stubGlobal('fetch', vi.fn(async (input: string | Request, init?: RequestInit) =>
        {
            if (typeof input === 'string') return jsonResponse({ accessToken: 'at-2' });

            bodies.push(await input.text());
            bearers.push(new Headers(init?.headers).get('Authorization'));
            return jsonResponse({}, bodies.length === 1 ? 401 : 200);
        }));
        const manager = makeManager();
        manager.setTokens({ accessToken: 'expired' });
        const request = new Request(RESOURCE, { method: 'POST', body: '{"name":"x"}', headers: { 'Content-Type': 'application/json' } });

        const res = await createAuthenticatedFetch(manager)(request);

        expect(res.status).toBe(200);
        expect(bodies).toEqual(['{"name":"x"}', '{"name":"x"}']);
        expect(bearers).toEqual(['Bearer expired', 'Bearer at-2']);
    });

    it('answers the 401 as it is when the session cannot be renewed', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, 401)));
        const manager = makeManager();
        manager.setTokens({ accessToken: 'expired' });

        const res = await createAuthenticatedFetch(manager)(new Request(RESOURCE, { method: 'POST', body: 'x' }));

        expect(res.status).toBe(401);
    });
});

describe('createAuthenticatedFetch in cookie mode', () =>
{
    it('sends the cookie, which a cross-origin call does not unless asked to', async () =>
    {
        const manager = await cookieModeManager();
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}));
        vi.stubGlobal('fetch', fetchMock);

        await createAuthenticatedFetch(manager)(RESOURCE);

        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect(init.credentials).toBe('include');
        expect(new Headers(init.headers).get('Authorization')).toBeNull();
    });

    it('sends it for a Request too', async () =>
    {
        const manager = await cookieModeManager();
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}));
        vi.stubGlobal('fetch', fetchMock);

        await createAuthenticatedFetch(manager)(new Request(RESOURCE));

        expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBe('include');
    });

    it('leaves the credentials the caller chose', async () =>
    {
        const manager = await cookieModeManager();
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}));
        vi.stubGlobal('fetch', fetchMock);

        await createAuthenticatedFetch(manager)(RESOURCE, { credentials: 'same-origin' });
        await createAuthenticatedFetch(manager)(new Request(RESOURCE, { credentials: 'omit' }));

        expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBe('same-origin');
        expect((fetchMock.mock.calls[1][1] as RequestInit).credentials).toBeUndefined();
    });

    it('sets no credentials when the token is in the page', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}));
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at-1' });

        await createAuthenticatedFetch(manager)(RESOURCE);

        expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBeUndefined();
    });
});
