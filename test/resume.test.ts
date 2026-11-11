import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { authManager } from '../src/auth-manager.js';
import { configure, type AuthStackConfig } from '../src/config.js';
import { bytesToBase64Url } from '../src/webauthn.js';

const BASE = 'https://api.example.com/authstack';

const CONFIG: AuthStackConfig = {
    baseUrl: BASE,
    mode: 'spa',
    redirects: { signedIn: '/', register: '/register', registered: '/', signedOut: '/sign-in' },
    signInItems: [],
    reauthOnResume: true,
};

function jsonResponse(body: unknown, status = 200): Response
{
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: new Headers(),
        json: async () => body,
    } as Response;
}

function bytes(...values: number[]): ArrayBuffer
{
    return new Uint8Array(values).buffer;
}

const ASSERTED = {
    id: 'AQID',
    rawId: bytes(1, 2, 3),
    type: 'public-key',
    response: { authenticatorData: bytes(6), clientDataJSON: bytes(7), signature: bytes(8), userHandle: bytes(9) },
    getClientExtensionResults: () => ({}),
};

type Route = () => Response | Promise<Response>;

/** Answers each request by its path under the backend, and fails the test on one it didn't expect. */
function stubBackend(routes: Record<string, Route>): ReturnType<typeof vi.fn>
{
    const fetchMock = vi.fn(async (url: string) =>
    {
        const route = routes[url.slice(BASE.length)];
        if (!route) throw new Error(`Unexpected request to ${url}`);
        return route();
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

/** A backend whose passkey sign-in succeeds, handing out `tokens` one per sign-in. */
function passkeyRoutes(...tokens: string[]): Record<string, Route>
{
    return {
        '/passkey/login/begin': () => jsonResponse({
            challengeId: 'ch',
            options: { challenge: bytesToBase64Url(new Uint8Array([5])), rpId: 'example.com', allowCredentials: [] },
        }),
        '/passkey/login/complete': () => jsonResponse({ accessToken: tokens.shift() }),
    };
}

function stubBrowser(get: () => Promise<unknown> = async () => ASSERTED): ReturnType<typeof vi.fn>
{
    vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
    const credentialsGet = vi.fn(get);
    Object.defineProperty(navigator, 'credentials', {
        configurable: true,
        value: { create: vi.fn(), get: credentialsGet },
    });
    return credentialsGet;
}

function setVisibility(visibility: DocumentVisibilityState): void
{
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    document.dispatchEvent(new Event('visibilitychange'));
}

/** Lets the checks that a resume starts run to their end, for asserting that nothing happened. */
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe('reauthOnResume', () =>
{
    beforeEach(() =>
    {
        localStorage.clear();
        authManager.clearAuth();
        configure(CONFIG);
    });

    afterEach(() =>
    {
        // Without the setting, which also takes the listener this test added off the document.
        configure({ ...CONFIG, reauthOnResume: false });
        Reflect.deleteProperty(document, 'visibilityState');
        history.replaceState(null, '', '/');
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    async function signInWithPasskey(): Promise<ReturnType<typeof vi.fn>>
    {
        const credentialsGet = stubBrowser();
        stubBackend(passkeyRoutes('at-1'));
        await authManager.signInWithPasskey();
        credentialsGet.mockClear();
        return credentialsGet;
    }

    async function signInWithMagicLink(): Promise<void>
    {
        stubBackend({ '/magic-link/verify': () => jsonResponse({ status: 'ok', accessToken: 'at-1' }) });
        await authManager.verifyMagicLink('t');
    }

    it('renews a live session without a prompt or the sign-in screen', async () =>
    {
        const credentialsGet = await signInWithPasskey();
        stubBackend({ '/refresh': () => jsonResponse({ accessToken: 'at-2' }) });

        setVisibility('visible');

        await vi.waitFor(() => expect(authManager.accessToken).toBe('at-2'));
        await settle();
        expect(credentialsGet).not.toHaveBeenCalled();
        expect(window.location.pathname).toBe('/');
    });

    it('opens the passkey prompt at once for a passkey user whose session expired', async () =>
    {
        const credentialsGet = await signInWithPasskey();
        stubBackend({ '/refresh': () => jsonResponse({}, 401), ...passkeyRoutes('at-2') });

        setVisibility('visible');

        await vi.waitFor(() => expect(authManager.accessToken).toBe('at-2'));
        expect(credentialsGet).toHaveBeenCalledOnce();
        expect(window.location.pathname).toBe('/');
    });

    it('shows the sign-in screen, with no prompt, to a user who signed in by magic link', async () =>
    {
        const credentialsGet = stubBrowser();
        await signInWithMagicLink();
        stubBackend({ '/refresh': () => jsonResponse({}, 401), ...passkeyRoutes('at-2') });

        setVisibility('visible');

        await vi.waitFor(() => expect(window.location.pathname).toBe('/sign-in'));
        expect(credentialsGet).not.toHaveBeenCalled();
        expect(authManager.isAuthenticated).toBe(false);
    });

    it('shows the sign-in screen once a magic link sign-in has followed a passkey one', async () =>
    {
        const credentialsGet = await signInWithPasskey();
        await signInWithMagicLink();
        stubBackend({ '/refresh': () => jsonResponse({}, 401), ...passkeyRoutes('at-2') });

        setVisibility('visible');

        await vi.waitFor(() => expect(window.location.pathname).toBe('/sign-in'));
        expect(credentialsGet).not.toHaveBeenCalled();
    });

    it('shows the sign-in screen when the passkey prompt is dismissed', async () =>
    {
        await signInWithPasskey();
        const credentialsGet = stubBrowser(async () => { throw new DOMException('dismissed', 'NotAllowedError'); });
        stubBackend({ '/refresh': () => jsonResponse({}, 401), ...passkeyRoutes('at-2') });

        setVisibility('visible');

        await vi.waitFor(() => expect(window.location.pathname).toBe('/sign-in'));
        expect(credentialsGet).toHaveBeenCalledOnce();
        expect(authManager.isAuthenticated).toBe(false);
    });

    it('does not send the person to sign in when the backend is down', async () =>
    {
        const credentialsGet = await signInWithPasskey();
        const fetchMock = stubBackend({ '/refresh': () => jsonResponse({}, 503) });

        setVisibility('visible');

        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
        await settle();
        expect(credentialsGet).not.toHaveBeenCalled();
        expect(window.location.pathname).toBe('/');
    });

    it('does not send the person to sign in when the phone is offline', async () =>
    {
        const credentialsGet = await signInWithPasskey();
        const fetchMock = stubBackend({ '/refresh': () => { throw new TypeError('Failed to fetch'); } });

        setVisibility('visible');

        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
        await settle();
        expect(credentialsGet).not.toHaveBeenCalled();
        expect(window.location.pathname).toBe('/');
        expect(authManager.isAuthenticated).toBe(true);
    });

    it('checks the session once when the page resumes again before the first check ends', async () =>
    {
        await signInWithPasskey();
        let answer!: (response: Response) => void;
        const fetchMock = stubBackend({ '/refresh': () => new Promise<Response>(resolve => { answer = resolve; }) });

        setVisibility('visible');
        setVisibility('visible');
        answer(jsonResponse({ accessToken: 'at-2' }));

        await vi.waitFor(() => expect(authManager.accessToken).toBe('at-2'));
        expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('does not check the session while the page is hidden', async () =>
    {
        await signInWithPasskey();
        const fetchMock = stubBackend({});

        setVisibility('hidden');
        await settle();

        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('has nothing to check when nobody is signed in on the page', async () =>
    {
        const fetchMock = stubBackend({});

        setVisibility('visible');
        await settle();

        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('changes nothing with the setting off', async () =>
    {
        await signInWithPasskey();
        configure({ ...CONFIG, reauthOnResume: false });
        const fetchMock = stubBackend({});

        setVisibility('visible');
        await settle();

        expect(fetchMock).not.toHaveBeenCalled();
        expect(authManager.isAuthenticated).toBe(true);
    });
});
