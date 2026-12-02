import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi } from '../src/admin/admin-api.js';

function deferred<T>()
{
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(res =>
    {
        resolve = res;
    });
    return { promise, resolve };
}

function jsonResponse(body: unknown, status = 200): Response
{
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

beforeEach(() => adminApi.init());
afterEach(() => vi.unstubAllGlobals());

describe('the admin client refresh', () =>
{
    it('is shared by the requests that get a 401 together', async () =>
    {
        const refresh = deferred<Response>();
        let refreshes = 0;
        vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) =>
        {
            if (input.endsWith('/refresh'))
            {
                refreshes++;
                return refresh.promise;
            }
            const bearer = new Headers(init?.headers).get('Authorization');
            return jsonResponse({}, bearer === 'Bearer new-token' ? 200 : 401);
        }));

        const calls = ['/admin/api/stats', '/admin/api/users', '/admin/api/config', '/admin/api/sessions']
            .map(path => adminApi.authFetch(path));
        await flush(); // all four 401s are in, and each has asked for a refresh
        refresh.resolve(jsonResponse({ accessToken: 'new-token' }));
        const responses = await Promise.all(calls);

        expect(refreshes).toBe(1);
        expect(responses.map(response => response?.status)).toEqual([200, 200, 200, 200]);
    });

    it('makes a request of its own once the one in flight has settled', async () =>
    {
        const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ accessToken: 'token' }));
        vi.stubGlobal('fetch', fetchMock);

        expect(await adminApi.refresh()).toBe(true);
        expect(await adminApi.refresh()).toBe(true);

        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('answers every caller false when the session is refused', async () =>
    {
        const refresh = deferred<Response>();
        const fetchMock = vi.fn().mockReturnValue(refresh.promise);
        vi.stubGlobal('fetch', fetchMock);

        const callers = [adminApi.refresh(), adminApi.refresh()];
        refresh.resolve(jsonResponse({}, 401));

        expect(await Promise.all(callers)).toEqual([false, false]);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('is made again after a failure', async () =>
    {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({}, 401))
            .mockResolvedValueOnce(jsonResponse({ accessToken: 'token' }));
        vi.stubGlobal('fetch', fetchMock);

        expect(await adminApi.refresh()).toBe(false);
        expect(await adminApi.refresh()).toBe(true);
    });
});

describe('the admin client\'s JSON writes', () =>
{
    it('sends the body as JSON and reads the saved record', async () =>
    {
        const fetch = vi.fn(async () => jsonResponse({ id: 'acme' }, 201));
        vi.stubGlobal('fetch', fetch);

        const result = await adminApi.sendJson<{ id: string }>('POST', '/admin/api/saml/providers', { id: 'acme' });

        expect(result).toEqual({ ok: true, status: 201, data: { id: 'acme' } });
        expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/admin\/api\/saml\/providers$/), expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ id: 'acme' }),
            headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
        }));
    });

    it('reads a refusal with the field each of its errors names', async () =>
    {
        const refusal = { error: 'validation_error', message: 'Name must be set.', errors: [{ field: 'name', message: 'Name must be set.' }] };
        vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(refusal, 400)));

        const result = await adminApi.sendJson('PUT', '/admin/api/saml/providers/acme', {});

        expect(result).toEqual({ ok: false, status: 400, refusal });
    });

    it('has no refusal for an answer that isn\'t one, such as a proxy\'s error page', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () =>
            ({ ok: false, status: 502, json: async () => { throw new SyntaxError('not JSON'); } }) as unknown as Response));

        expect(await adminApi.sendJson('POST', '/admin/api/saml/providers', {})).toEqual({ ok: false, status: 502, refusal: null });
    });

    it('answers 401 when no session refreshes', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, 401)));

        expect(await adminApi.sendJson('POST', '/admin/api/saml/providers', {})).toEqual({ ok: false, status: 401, refusal: null });
    });
});
