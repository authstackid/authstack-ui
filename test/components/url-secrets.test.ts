import { fixture, expect, html, waitUntil } from '@open-wc/testing';
import '../../src/components/authstack-callback.js';
import '../../src/components/authstack-register.js';
import type { AuthStackCallback } from '../../src/components/authstack-callback.js';
import { configure } from '../../src/config.js';
import { authManager } from '../../src/auth-manager.js';

// A sign-in's secrets, the nonce, a magic link's token and a pending registration's state, travel in
// the URL fragment, which no server receives, and in request bodies. These run in a real browser,
// where window.location is not configurable, so the URL is set with history.replaceState and what is
// already on it is kept, because the test runner identifies its session by a parameter on it.

const ORIGINAL_URL = window.location.href;

function restoreUrl(): void
{
    history.replaceState(null, '', ORIGINAL_URL);
}

function configureApp(mode: 'spa' | 'hash' = 'spa'): void
{
    configure({
        baseUrl: 'https://api.example.com/authstack',
        // Never 'mpa': that navigate() assigns window.location.href and would take the test
        // runner's own page with it.
        mode,
        redirects: {
            signedIn: '/dashboard',
            register: '/register',
            registered: '/dashboard',
            signedOut: '/sign-in',
        },
        signInItems: [
            { id: 'google', label: 'Continue with Google' },
            { id: 'github', label: 'Continue with GitHub' },
        ],
    });
    authManager.clearAuth();
}

/** Everything in the page's storage, keys and values, for asserting that a secret is nowhere in it. */
function storedText(): string
{
    const entries: string[] = [];
    for (const store of [sessionStorage, localStorage])
    {
        for (let i = 0; i < store.length; i++)
        {
            const key = store.key(i)!;
            entries.push(key, store.getItem(key) ?? '');
        }
    }
    return entries.join('\n');
}

describe('a secret in the URL fragment', () =>
{
    const realFetch = window.fetch;
    let requests: { url: string; body: unknown; hashAtRequest: string }[];

    function stubBackend(respond: (url: string) => Response): void
    {
        window.fetch = async (input, init) =>
        {
            const url = String(input);
            requests.push({
                url,
                body: init?.body ? JSON.parse(String(init.body)) : undefined,
                hashAtRequest: window.location.hash,
            });
            return respond(url);
        };
    }

    function setFragment(fragment: string): void
    {
        const url = new URL(window.location.href);
        url.hash = fragment;
        history.replaceState(null, '', url.toString());
    }

    beforeEach(() =>
    {
        configureApp();
        requests = [];
        sessionStorage.clear();
    });

    afterEach(() =>
    {
        window.fetch = realFetch;
        sessionStorage.clear();
        restoreUrl();
    });

    describe('<authstack-callback>', () =>
    {
        it('signs in from the token of a magic link and posts it in the body, with the URL already clean', async () =>
        {
            stubBackend(() => Response.json({ status: 'ok', accessToken: 'at-link' }));
            setFragment('token=link-secret');

            await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => authManager.isAuthenticated);

            expect(requests.map(r => ({ url: r.url, body: r.body })))
                .to.deep.equal([{ url: 'https://api.example.com/authstack/magic-link/verify', body: { token: 'link-secret' } }]);
            expect(requests[0].hashAtRequest).to.not.include('link-secret');
            expect(authManager.accessToken).to.equal('at-link');
        });

        it('signs in from the nonce of an OAuth redirect and posts it in the body', async () =>
        {
            stubBackend(() => Response.json({ status: 'ok', accessToken: 'at-oauth' }));
            setFragment('nonce=nonce-secret');

            await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => authManager.isAuthenticated);

            expect(requests.map(r => ({ url: r.url, body: r.body })))
                .to.deep.equal([{ url: 'https://api.example.com/authstack/exchange', body: { state: 'nonce-secret' } }]);
            expect(requests[0].hashAtRequest).to.not.include('nonce-secret');
        });

        it('reads the nonce after the ? of a hash route', async () =>
        {
            stubBackend(() => Response.json({ status: 'ok', accessToken: 'at-hash' }));
            setFragment('/auth/callback?nonce=hash-secret');

            await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => authManager.isAuthenticated);

            expect(requests[0].body).to.deep.equal({ state: 'hash-secret' });
        });

        it('sends a new user to the register route with the state in the fragment', async () =>
        {
            stubBackend(() => Response.json({ status: 'registration_required', email: 'new@example.com', name: 'New' }));
            setFragment('nonce=pending-secret');

            await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => window.location.pathname === '/register');

            expect(window.location.hash).to.equal('#state=pending-secret');
            expect(window.location.search).to.not.include('state=');
        });

        it('hands a new user to the register page in hash mode with a plain route, and the page reads the state', async () =>
        {
            // In hash mode navigate() assigns the whole route to location.hash, so the state has to
            // follow the ? of the route: `/register#state=…` would be read as a route, not a parameter.
            configureApp('hash');
            stubBackend(() => Response.json({ status: 'registration_required', email: 'new@example.com', name: 'New' }));
            setFragment('/auth/callback?nonce=pending-secret');

            await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => window.location.hash === '#/register?state=pending-secret');

            await fixture(html`<authstack-register no-redirect></authstack-register>`);

            expect(window.location.hash).to.equal('#/register');
            expect(storedText()).to.not.include('pending-secret');
        });

        it('shows the failure screen for a link the backend refused', async () =>
        {
            stubBackend(() => Response.json({ error: 'user_locked', message: 'This account has been locked.' }, { status: 403 }));
            setFragment('token=locked-link');

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => el.querySelector('.authstack-callback--refused'));

            expect(el.querySelector('.authstack-callback__message')?.textContent?.trim())
                .to.equal('This account has been locked. Contact support for help.');
            expect(authManager.isAuthenticated).to.equal(false);
        });

        it('says a link the backend no longer takes expired or was used, with no retry', async () =>
        {
            stubBackend(() => Response.json({ error: 'link_expired', message: 'The link was spent, has expired, or is unknown.' }, { status: 404 }));
            setFragment('token=spent-link');

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await waitUntil(() => el.querySelector('.authstack-callback--failed'));

            expect(el.querySelector('.authstack-callback__message')?.textContent?.trim())
                .to.equal('This sign-in link has expired or was already used. Please request a new one.');
            expect(el.querySelector('.authstack-callback__provider--retry')).to.not.exist;
        });
    });

    describe('<authstack-register>', () =>
    {
        it('reads the pending state from the fragment and takes it out of the URL', async () =>
        {
            sessionStorage.setItem('authstack_reg_info', JSON.stringify({ email: 'new@example.com', name: 'New' }));
            setFragment('state=pending-secret');

            await fixture(html`<authstack-register no-redirect></authstack-register>`);

            expect(window.location.hash).to.equal('');
            expect(storedText()).to.not.include('pending-secret');
        });
    });
});
