import { describe, it, expect, vi, beforeEach } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import { createAuthenticatedBaseQuery } from '../../src/store/base-query.js';
import { authReducer, configureAuth, setTokens, logout } from '../../src/store/auth-slice.js';

function makeStore(accessToken?: string, refreshToken?: string)
{
    const store = configureStore({ reducer: { auth: authReducer } });
    store.dispatch(configureAuth('https://api.example.com'));
    if (accessToken && refreshToken)
    {
        store.dispatch(setTokens({ accessToken, refreshToken }));
    }
    return store;
}

describe('createAuthenticatedBaseQuery', () =>
{
    beforeEach(() => vi.restoreAllMocks());

    it('injects Bearer token into request headers', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ ok: true }), { status: 200 })
        );
        vi.stubGlobal('fetch', fetchMock);

        const store = makeStore('access-token-123', 'rt');
        const baseQuery = createAuthenticatedBaseQuery('https://api.example.com', store);
        await baseQuery('/endpoint', { dispatch: store.dispatch, getState: store.getState } as never, {});

        // RTK's fetchBaseQuery calls fetch(new Request(url, config)) — headers are on the Request object
        const request = fetchMock.mock.calls[0][0] as Request;
        expect(request.headers.get('Authorization')).toBe('Bearer access-token-123');
    });

    it('does not set Authorization header when no access token', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({}), { status: 200 })
        );
        vi.stubGlobal('fetch', fetchMock);

        const store = makeStore();
        const baseQuery = createAuthenticatedBaseQuery('https://api.example.com', store);
        await baseQuery('/endpoint', { dispatch: store.dispatch, getState: store.getState } as never, {});

        const request = fetchMock.mock.calls[0][0] as Request;
        expect(request.headers.get('Authorization')).toBeNull();
    });

    it('retries with new token after 401 + successful refresh', async () =>
    {
        let callCount = 0;
        const fetchMock = vi.fn().mockImplementation(() =>
        {
            callCount++;
            if (callCount === 1)
            {
                // Original request — 401
                return Promise.resolve(new Response('{}', { status: 401 }));
            }
            if (callCount === 2)
            {
                // /refresh call
                return Promise.resolve(new Response(
                    JSON.stringify({ accessToken: 'new-at', refreshToken: 'new-rt' }),
                    { status: 200 }
                ));
            }
            // Retried original request — 200
            return Promise.resolve(new Response(JSON.stringify({ data: 'ok' }), { status: 200 }));
        });
        vi.stubGlobal('fetch', fetchMock);

        const store = makeStore('old-at', 'old-rt');
        const baseQuery = createAuthenticatedBaseQuery('https://api.example.com', store);
        const result = await baseQuery(
            '/endpoint',
            { dispatch: store.dispatch, getState: store.getState } as never,
            {}
        );

        expect(result.error).toBeUndefined();
        expect(callCount).toBe(3);
    });

    it('dispatches logout and returns 401 error when refresh fails', async () =>
    {
        // Every fetch call returns 401 — both the original request and the refresh attempt fail
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 401 })));

        const store = makeStore('at', 'rt');
        const baseQuery = createAuthenticatedBaseQuery('https://api.example.com', store);
        const result = await baseQuery(
            '/endpoint',
            { dispatch: store.dispatch, getState: store.getState } as never,
            {}
        );

        expect(result.error).toBeDefined();
        // Refresh failed → logout was called → state is cleared
        const s = store.getState().auth;
        expect(s.status).toBe('idle');
        expect(s.accessToken).toBeNull();
    });

    it('does not trigger multiple concurrent refresh calls (mutex)', async () =>
    {
        let refreshCallCount = 0;
        let didRefresh = false;

        vi.stubGlobal('fetch', vi.fn().mockImplementation((urlArg: unknown) =>
        {
            // refreshTokens thunk calls fetch(stringUrl, init); fetchBaseQuery calls fetch(Request)
            const urlStr = urlArg instanceof Request ? urlArg.url : String(urlArg);

            if (urlStr.includes('/refresh'))
            {
                refreshCallCount++;
                didRefresh = true;
                return Promise.resolve(new Response(
                    JSON.stringify({ accessToken: 'new-at', refreshToken: 'new-rt' }),
                    { status: 200 }
                ));
            }

            // Original requests: 401 until refresh completes, then 200 for retries
            const status = didRefresh ? 200 : 401;
            return Promise.resolve(new Response('{}', { status }));
        }));

        const store = makeStore('at', 'rt');
        const baseQuery = createAuthenticatedBaseQuery('https://api.example.com', store);
        const api = { dispatch: store.dispatch, getState: store.getState } as never;

        // Fire three requests simultaneously — all get 401, only one refresh should happen
        await Promise.all([
            baseQuery('/a', api, {}),
            baseQuery('/b', api, {}),
            baseQuery('/c', api, {}),
        ]);

        expect(refreshCallCount).toBe(1);
    });
});
