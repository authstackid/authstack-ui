import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthManager, createAuthenticatedFetch, RefreshError } from '../src/auth-manager.js';

const API = 'https://api.example.com/api/v1/auth';

function makeManager(): AuthManager
{
    const manager = new AuthManager();
    manager.configure(API);
    return manager;
}

// A promise settled by hand, so a test decides when a request is answered.
function deferred<T>()
{
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) =>
    {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function jsonResponse(body: unknown, status = 200): Response
{
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function bearerOf(init: RequestInit | undefined): string | null
{
    return new Headers(init?.headers).get('Authorization');
}

// Lets every promise that is already settled run its continuations.
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

beforeEach(() => vi.restoreAllMocks());
afterEach(() => vi.unstubAllGlobals());

// ── one refresh in flight ─────────────────────────────────────────────────────

describe('a refresh in flight', () =>
{
    it('is shared by every caller that asks while it runs', async () =>
    {
        const answer = deferred<Response>();
        const fetchMock = vi.fn().mockReturnValue(answer.promise);
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();

        const callers = [manager.refreshTokens(), manager.refreshTokens(), manager.refreshTokens(), manager.refreshTokens()];
        answer.resolve(jsonResponse({ accessToken: 'new-at' }));
        await Promise.all(callers);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(manager.accessToken).toBe('new-at');
    });

    it('hands every caller the refusal when it fails', async () =>
    {
        const answer = deferred<Response>();
        const fetchMock = vi.fn().mockReturnValue(answer.promise);
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();

        const callers = [manager.refreshTokens(), manager.refreshTokens()];
        answer.resolve(jsonResponse({ message: 'There is no session. Sign in again.' }, 401));
        const outcomes = await Promise.allSettled(callers);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        for (const outcome of outcomes)
        {
            expect(outcome.status).toBe('rejected');
            expect((outcome as PromiseRejectedResult).reason).toBeInstanceOf(RefreshError);
        }
    });

    it('is over once it settles: the next call makes a request of its own', async () =>
    {
        const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ accessToken: 'at' }));
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();

        await manager.refreshTokens();
        await manager.refreshTokens();

        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('is over after a failure too', async () =>
    {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({}, 401))
            .mockResolvedValueOnce(jsonResponse({ accessToken: 'at' }));
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();

        await expect(manager.refreshTokens()).rejects.toBeInstanceOf(RefreshError);
        await manager.refreshTokens();

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(manager.accessToken).toBe('at');
    });

    it('is not joined by a caller once the state has changed under it', async () =>
    {
        // The refresh in flight began for a session that has since been replaced, so its answer will
        // be dropped. A caller that asked for a fresh token after the change must not be handed that.
        const first = deferred<Response>();
        const fetchMock = vi.fn()
            .mockReturnValueOnce(first.promise)
            .mockResolvedValueOnce(jsonResponse({ accessToken: 'second' }));
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();

        const stale = manager.refreshTokens();
        manager.setTokens({ accessToken: 'newer' });
        const fresh = manager.refreshTokens();
        first.resolve(jsonResponse({ accessToken: 'first' }));
        await Promise.all([stale, fresh]);

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(manager.accessToken).toBe('second');
    });

    it('costs one request for four parallel 401s through the authenticated fetch', async () =>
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
            return jsonResponse({}, bearerOf(init) === 'Bearer new-at' ? 200 : 401);
        }));
        const manager = makeManager();
        manager.setTokens({ accessToken: 'old-at' });
        const authenticatedFetch = createAuthenticatedFetch(manager);

        const calls = [1, 2, 3, 4].map(i => authenticatedFetch(`https://api.example.com/items/${i}`));
        await flush(); // all four 401s are in, and each has asked for a refresh
        refresh.resolve(jsonResponse({ accessToken: 'new-at' }));
        const responses = await Promise.all(calls);

        expect(refreshes).toBe(1);
        expect(responses.map(response => response.status)).toEqual([200, 200, 200, 200]);
    });
});

// ── a stale answer ────────────────────────────────────────────────────────────

describe('an answer to a refresh that the state has moved past', () =>
{
    it('does not sign anyone in after a sign-out', async () =>
    {
        const refresh = deferred<Response>();
        vi.stubGlobal('fetch', vi.fn(async (input: string) =>
            input.endsWith('/refresh') ? refresh.promise : jsonResponse({}, 204)));
        const manager = makeManager();
        manager.setTokens({ accessToken: 'old-at' });

        const refreshing = manager.refreshTokens();
        const loggingOut = manager.logout();
        refresh.resolve(jsonResponse({ accessToken: 'issued-after-logout' }));
        await Promise.all([refreshing, loggingOut]);

        expect(manager.status).toBe('idle');
        expect(manager.accessToken).toBeNull();
    });

    it('does not overwrite a sign-in with its failure', async () =>
    {
        const refresh = deferred<Response>();
        vi.stubGlobal('fetch', vi.fn(async (input: string) =>
            input.endsWith('/refresh') ? refresh.promise : jsonResponse({ status: 'ok', accessToken: 'from-exchange' })));
        const manager = makeManager();

        const refreshing = manager.refreshTokens();
        await manager.exchangeNonce('nonce');
        refresh.resolve(jsonResponse({ message: 'There is no session. Sign in again.' }, 401));

        // The answer is dropped, so the call has nothing to report.
        await expect(refreshing).resolves.toBeUndefined();
        expect(manager.status).toBe('authenticated');
        expect(manager.accessToken).toBe('from-exchange');
        expect(manager.error).toBeNull();
    });

    it('does not replace a newer token with an older one', async () =>
    {
        const refresh = deferred<Response>();
        vi.stubGlobal('fetch', vi.fn().mockReturnValue(refresh.promise));
        const manager = makeManager();

        const refreshing = manager.refreshTokens();
        manager.setTokens({ accessToken: 'newer' });
        refresh.resolve(jsonResponse({ accessToken: 'older' }));
        await refreshing;

        expect(manager.accessToken).toBe('newer');
    });

    it('does not set an error after the state was cleared', async () =>
    {
        const refresh = deferred<Response>();
        vi.stubGlobal('fetch', vi.fn().mockReturnValue(refresh.promise));
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at' });

        const refreshing = manager.refreshTokens();
        manager.clearAuth();
        refresh.resolve(jsonResponse({}, 401));
        await refreshing;

        expect(manager.status).toBe('idle');
        expect(manager.error).toBeNull();
    });

    it('is still applied when nothing changed meanwhile', async () =>
    {
        const refresh = deferred<Response>();
        vi.stubGlobal('fetch', vi.fn().mockReturnValue(refresh.promise));
        const manager = makeManager();
        manager.setTokens({ accessToken: 'old-at' });

        const refreshing = manager.refreshTokens();
        refresh.resolve(jsonResponse({ accessToken: 'new-at' }));
        await refreshing;

        expect(manager.accessToken).toBe('new-at');
    });
});

// ── logout and a refresh in flight ────────────────────────────────────────────

describe('logout with a refresh in flight', () =>
{
    it('waits for the refresh before it signs out, so it carries the cookie the refresh set', async () =>
    {
        const refresh = deferred<Response>();
        const order: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (input: string) =>
        {
            if (input.endsWith('/refresh'))
            {
                order.push('refresh sent');
                const answer = await refresh.promise;
                order.push('refresh answered');
                return answer;
            }
            order.push('logout sent');
            return jsonResponse({}, 204);
        }));
        const manager = makeManager();
        manager.setTokens({ accessToken: 'old-at' });

        const refreshing = manager.refreshTokens();
        const loggingOut = manager.logout();
        await flush();
        expect(order).toEqual(['refresh sent']);

        refresh.resolve(jsonResponse({ accessToken: 'new-at' }));
        await Promise.all([refreshing, loggingOut]);

        expect(order).toEqual(['refresh sent', 'refresh answered', 'logout sent']);
        expect(manager.status).toBe('idle');
        expect(manager.accessToken).toBeNull();
    });

    it('signs out even when the refresh it waited for failed', async () =>
    {
        const refresh = deferred<Response>();
        const fetchMock = vi.fn(async (input: string) =>
            input.endsWith('/refresh') ? refresh.promise : jsonResponse({}, 204));
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();
        manager.setTokens({ accessToken: 'old-at' });

        const refreshing = manager.refreshTokens().catch(() => undefined);
        const loggingOut = manager.logout();
        refresh.reject(new TypeError('Failed to fetch'));
        await Promise.all([refreshing, loggingOut]);

        expect(fetchMock).toHaveBeenCalledWith(`${API}/logout`, expect.objectContaining({ method: 'POST' }));
        expect(manager.status).toBe('idle');
    });

    it('stops waiting for a refresh that hangs, and aborts it', async () =>
    {
        vi.useFakeTimers();
        try
        {
            let aborted = false;
            vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) =>
            {
                if (!input.endsWith('/refresh')) return Promise.resolve(jsonResponse({}, 204));
                return new Promise<Response>((_, reject) =>
                    init?.signal?.addEventListener('abort', () =>
                    {
                        aborted = true;
                        reject(new DOMException('The operation was aborted.', 'AbortError'));
                    }));
            }));
            const manager = makeManager();
            manager.setTokens({ accessToken: 'old-at' });

            const refreshing = manager.refreshTokens().catch(() => undefined);
            const loggingOut = manager.logout();
            await vi.advanceTimersByTimeAsync(5000);
            await Promise.all([refreshing, loggingOut]);

            expect(aborted).toBe(true);
            expect(manager.status).toBe('idle');
        }
        finally
        {
            vi.useRealTimers();
        }
    });

    it('signs out at once when no refresh is in flight', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 204));
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at' });

        await manager.logout();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(manager.status).toBe('idle');
    });
});
