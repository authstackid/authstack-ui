import { fixture, expect, html, waitUntil } from '@open-wc/testing';
import '../../src/components/authstack-callback.js';
import '../../src/components/authstack-register.js';
import type { AuthStackCallback } from '../../src/components/authstack-callback.js';
import type { AuthStackRegister } from '../../src/components/authstack-register.js';
import { configure } from '../../src/config.js';
import { authManager } from '../../src/auth-manager.js';

// The destination a sign-in hook chooses reaches the page as `redirectUrl`, and the components go
// there on their own, if it is a path on the app or a URL on the page's own origin. These run in a
// real browser, so the URL is set and read with history, keeping what is on it: the test runner
// identifies its session by a parameter on it.

const ORIGINAL_URL = window.location.href;

function configureApp(): void
{
    configure({
        baseUrl: 'https://api.example.com/authstack',
        // Never 'mpa': that navigate() assigns window.location.href and would take the test
        // runner's own page with it.
        mode: 'spa',
        redirects: { signedIn: '/dashboard', register: '/register', registered: '/welcome-aboard', signedOut: '/sign-in' },
        signInItems: [{ id: 'google', label: 'Continue with Google' }],
    });
    authManager.clearAuth();
}

function setFragment(fragment: string): void
{
    const url = new URL(window.location.href);
    url.hash = fragment;
    history.replaceState(null, '', url.toString());
}

describe('the destination a sign-in hook chose', () =>
{
    const realFetch = window.fetch;

    function stubBackend(respond: (url: string) => Response): void
    {
        window.fetch = async input => respond(String(input));
    }

    beforeEach(() =>
    {
        configureApp();
        sessionStorage.clear();
    });

    afterEach(() =>
    {
        window.fetch = realFetch;
        sessionStorage.clear();
        history.replaceState(null, '', ORIGINAL_URL);
    });

    describe('<authstack-callback>', () =>
    {
        it('goes there after a magic link sign-in', async () =>
        {
            stubBackend(() => Response.json({ status: 'ok', accessToken: 'at', redirectUrl: '/onboarding' }));
            setFragment('token=link-secret');

            await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => window.location.pathname === '/onboarding');
        });

        it('goes there after an OAuth sign-in', async () =>
        {
            stubBackend(() => Response.json({ status: 'ok', accessToken: 'at', redirectUrl: '/invite/accept?code=abc' }));
            setFragment('nonce=nonce-secret');

            await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => window.location.pathname === '/invite/accept');

            expect(window.location.search).to.include('code=abc');
        });

        it('follows a URL on its own origin as the path', async () =>
        {
            stubBackend(() => Response.json({ status: 'ok', accessToken: 'at', redirectUrl: `${window.location.origin}/onboarding` }));
            setFragment('nonce=nonce-secret');

            await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => window.location.pathname === '/onboarding');
        });

        it('goes to the configured route instead for a destination on another site', async () =>
        {
            stubBackend(() => Response.json({ status: 'ok', accessToken: 'at', redirectUrl: 'https://evil.example/phish' }));
            setFragment('nonce=nonce-secret');

            await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => window.location.pathname === '/dashboard');

            expect(window.location.hostname).to.not.equal('evil.example');
        });

        it('goes to the configured route instead for a path on its own origin that is another host once it is a path', async () =>
        {
            stubBackend(() => Response.json({ status: 'ok', accessToken: 'at', redirectUrl: `${window.location.origin}//evil.example/phish` }));
            setFragment('nonce=nonce-secret');

            await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => window.location.pathname === '/dashboard');
        });

        it('goes to the configured route when the backend chose no destination', async () =>
        {
            stubBackend(() => Response.json({ status: 'ok', accessToken: 'at' }));
            setFragment('token=link-secret');

            await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => window.location.pathname === '/dashboard');
        });
    });

    describe('<authstack-register>', () =>
    {
        async function openRegisterPage(): Promise<AuthStackRegister>
        {
            sessionStorage.setItem('authstack_reg_info', JSON.stringify({ email: 'new@example.com', name: 'New' }));
            setFragment('state=pending-secret');
            const el = await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);
            await waitUntil(() => el.querySelector('form'));
            return el;
        }

        async function submit(el: AuthStackRegister): Promise<void>
        {
            el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
        }

        it('goes there after the person registers', async () =>
        {
            stubBackend(() => Response.json({ accessToken: 'at', redirectUrl: '/onboarding' }));
            const el = await openRegisterPage();

            await submit(el);
            await waitUntil(() => window.location.pathname === '/onboarding');
        });

        it('goes to the configured route instead for a destination on another site', async () =>
        {
            stubBackend(() => Response.json({ accessToken: 'at', redirectUrl: '//evil.example/phish' }));
            const el = await openRegisterPage();

            await submit(el);
            await waitUntil(() => window.location.pathname === '/welcome-aboard');
        });
    });
});

describe('a pending registration\'s state', () =>
{
    beforeEach(() =>
    {
        configureApp();
        sessionStorage.clear();
        localStorage.clear();
    });

    afterEach(() =>
    {
        sessionStorage.clear();
        history.replaceState(null, '', ORIGINAL_URL);
    });

    it('is held in memory and in no storage, so a copy of it cannot be taken from the browser', async () =>
    {
        sessionStorage.setItem('authstack_reg_info', JSON.stringify({ email: 'new@example.com', name: 'New' }));
        setFragment('state=pending-secret');

        const el = await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);
        await waitUntil(() => el.querySelector('form'));

        const everything = [sessionStorage, localStorage].flatMap(store =>
            Array.from({ length: store.length }, (_, i) => [store.key(i)!, store.getItem(store.key(i)!)!]).flat());
        expect(everything.join('\n')).to.not.include('pending-secret');
        expect(window.location.href).to.not.include('pending-secret');
    });

    it('reads the address and name once: the entry is gone after the page has it', async () =>
    {
        sessionStorage.setItem('authstack_reg_info', JSON.stringify({ email: 'new@example.com', name: 'New' }));
        setFragment('state=pending-secret');

        await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);

        expect(sessionStorage.getItem('authstack_reg_info')).to.equal(null);
    });

    it('is lost with a refresh of the register page, which sends the person to sign in again', async () =>
    {
        // The state was taken out of the URL when the page first opened, and kept nowhere.
        await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);

        await waitUntil(() => window.location.pathname === '/sign-in');
    });
});
