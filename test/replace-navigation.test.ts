import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/components/authstack-callback.js';
import '../src/components/authstack-register.js';
import { authManager } from '../src/auth-manager.js';
import { configure, redirectIfSignedIn } from '../src/config.js';

// After a sign-in the page that did the work is behind the person, not a stop they can come back to:
// the callback's address is spent, and a sign-in page forwards a signed-in person on again. So the
// components replace their history entry with the next page instead of adding one.

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function jsonResponse(body: unknown, status = 200): Response
{
    return { ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => body } as unknown as Response;
}

function setFragment(fragment: string): void
{
    history.replaceState(null, '', `${location.pathname}#${fragment}`);
}

async function mountCallback(): Promise<void>
{
    document.body.append(document.createElement('authstack-callback'));
    await vi.waitFor(() => expect(location.pathname).not.toBe('/auth/callback'));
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
    history.pushState(null, '', '/auth/callback');
});

afterEach(() =>
{
    document.body.innerHTML = '';
    sessionStorage.clear();
    history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
});

describe('<authstack-callback>', () =>
{
    it('replaces the callback entry after an OAuth sign-in', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ status: 'ok', accessToken: 'at' })));
        setFragment('nonce=n');
        const before = history.length;

        await mountCallback();

        expect(location.pathname).toBe('/dashboard');
        expect(history.length).toBe(before);
    });

    it('replaces the callback entry after a magic link sign-in', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ status: 'ok', accessToken: 'at' })));
        setFragment('token=t');
        const before = history.length;

        await mountCallback();

        expect(location.pathname).toBe('/dashboard');
        expect(history.length).toBe(before);
    });

    it('replaces the callback entry with the register page for a person who has to register', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ status: 'registration_required', email: 'new@example.com', name: 'New' })));
        setFragment('nonce=n');
        const before = history.length;

        await mountCallback();

        expect(location.pathname).toBe('/register');
        expect(history.length).toBe(before);
    });
});

describe('<authstack-register>', () =>
{
    it('replaces the register entry after the person registers', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ accessToken: 'at' })));
        sessionStorage.setItem('authstack_reg_info', JSON.stringify({ email: 'new@example.com', name: 'New' }));
        history.pushState(null, '', '/register');
        setFragment('state=pending');
        const el = document.createElement('authstack-register');
        el.setAttribute('no-redirect', '');
        document.body.append(el);
        await vi.waitFor(() => expect(el.querySelector('form')).not.toBeNull());
        const before = history.length;

        el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
        await flush();

        await vi.waitFor(() => expect(location.pathname).toBe('/welcome'));
        expect(history.length).toBe(before);
    });
});

describe('redirectIfSignedIn', () =>
{
    it('replaces the sign-in entry, so Back does not land on a page that forwards again', () =>
    {
        authManager.setTokens({ accessToken: 'at' });
        history.pushState(null, '', '/sign-in');
        const before = history.length;

        redirectIfSignedIn();

        expect(location.pathname).toBe('/dashboard');
        expect(history.length).toBe(before);
    });
});
