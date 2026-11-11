import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/components/authstack-register.js';
import '../src/components/authstack-sign-in.js';
import { authManager } from '../src/auth-manager.js';
import { configure } from '../src/config.js';

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function jsonResponse(body: unknown, status = 200): Response
{
    return { ok: status >= 200 && status < 300, status, headers: new Headers({ 'X-AuthStack': 'ok' }), json: async () => body } as unknown as Response;
}

/** Answers /refresh with `refresh()` and every other request with an empty object. */
function stubBackend(refresh: () => Promise<Response>): ReturnType<typeof vi.fn>
{
    const fetchMock = vi.fn(async (url: string) => url.endsWith('/refresh') ? refresh() : jsonResponse({}));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

function pageshow(persisted: boolean): void
{
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted }));
}

beforeEach(() =>
{
    configure({
        baseUrl: 'https://api.example.com/authstack',
        mode: 'spa',
        redirects: { signedIn: '/dashboard', register: '/register', registered: '/welcome', signedOut: '/sign-in' },
        signInItems: [{ id: 'github', label: 'GitHub' }],
    });
    authManager.clearAuth();
    sessionStorage.clear();
});

afterEach(() =>
{
    document.body.innerHTML = '';
    sessionStorage.clear();
    history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
});

describe('<authstack-register>', () =>
{
    function mountRegister(): HTMLElement
    {
        sessionStorage.setItem('authstack_reg_info', JSON.stringify({ email: 'new@example.com', name: 'New' }));
        history.replaceState(null, '', '/register#state=pending');
        const el = document.createElement('authstack-register');
        document.body.append(el);
        return el;
    }

    it('waits for the silent refresh before it sends a signed-in person on', async () =>
    {
        let answer!: (response: Response) => void;
        stubBackend(() => new Promise<Response>(resolve => { answer = resolve; }));
        void authManager.refreshTokens();
        mountRegister();
        await flush();
        expect(location.pathname).toBe('/register');

        answer(jsonResponse({ accessToken: 'at' }));

        await vi.waitFor(() => expect(location.pathname).toBe('/dashboard'));
    });

    it('stays when the silent refresh finds no session', async () =>
    {
        stubBackend(async () => jsonResponse({}, 401));
        void authManager.refreshTokens().catch(() => undefined);

        mountRegister();
        await flush();
        await flush();

        expect(location.pathname).toBe('/register');
    });

    it('sends a signed-in person on when it comes back from the back/forward cache', async () =>
    {
        stubBackend(async () => jsonResponse({ accessToken: 'at' }));
        mountRegister();
        await flush();
        expect(location.pathname).toBe('/register');

        pageshow(true);

        await vi.waitFor(() => expect(location.pathname).toBe('/dashboard'));
    });

    it('goes back to the sign-in page the app configured', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'token_invalid', message: 'State expired.' }, 404)));
        history.replaceState(null, '', '/register#state=pending');
        const el = document.createElement('authstack-register');
        el.setAttribute('no-redirect', '');
        document.body.append(el);

        await vi.waitFor(() => expect(el.querySelector('.authstack-register__back')).not.toBeNull());

        expect(el.querySelector('.authstack-register__back')?.getAttribute('href')).toBe('/sign-in');
    });
});

describe('<authstack-sign-in>', () =>
{
    it('sends a person signed in elsewhere on when it comes back from the back/forward cache', async () =>
    {
        stubBackend(async () => jsonResponse({ accessToken: 'at' }));
        history.replaceState(null, '', '/sign-in');
        document.body.append(document.createElement('authstack-sign-in'));
        await flush();
        expect(location.pathname).toBe('/sign-in');

        pageshow(true);

        await vi.waitFor(() => expect(location.pathname).toBe('/dashboard'));
    });

    it('stays when the refresh on coming back finds no session', async () =>
    {
        const fetchMock = stubBackend(async () => jsonResponse({}, 401));
        history.replaceState(null, '', '/sign-in');
        document.body.append(document.createElement('authstack-sign-in'));
        await flush();

        pageshow(true);
        await vi.waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/refresh'))).toBe(true));
        await flush();

        expect(location.pathname).toBe('/sign-in');
    });

    it('does not refresh for a page shown the ordinary way', async () =>
    {
        const fetchMock = stubBackend(async () => jsonResponse({ accessToken: 'at' }));
        history.replaceState(null, '', '/sign-in');
        document.body.append(document.createElement('authstack-sign-in'));
        await flush();

        pageshow(false);
        await flush();

        expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/refresh'))).toBe(false);
        expect(location.pathname).toBe('/sign-in');
    });
});
