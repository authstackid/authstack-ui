import { fixture, expect, html, waitUntil } from '@open-wc/testing';
import '../../src/components/authstack-callback.js';
import '../../src/components/authstack-register.js';
import type { AuthStackCallback } from '../../src/components/authstack-callback.js';
import type { AuthStackRegister } from '../../src/components/authstack-register.js';
import { configure } from '../../src/config.js';
import { authManager } from '../../src/auth-manager.js';

// The "Back to sign in" links of the callback's failure screen and the register page's error state
// lead to redirects.signedOut the way the app routes. These run in a real browser, so the URL is set
// with history, keeping the parameter the test runner identifies its session by. A link that left
// the app would load another page and take the test runner with it.

const ORIGINAL_URL = window.location.href;

function configureApp(mode: 'spa' | 'hash', signedOut: string): void
{
    configure({
        baseUrl: 'https://api.example.com/authstack',
        mode,
        redirects: { signedIn: '/dashboard', register: '/register', registered: '/dashboard', signedOut },
        signInItems: [{ id: 'google', label: 'Continue with Google' }],
    });
    authManager.clearAuth();
}

async function callbackBackLink(): Promise<HTMLAnchorElement>
{
    const url = new URL(window.location.href);
    url.searchParams.set('error', 'email_unverified');
    url.searchParams.set('provider', 'google');
    history.replaceState(null, '', url.href);

    const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
    await waitUntil(() => el.querySelector('.authstack-callback__back'));
    return el.querySelector<HTMLAnchorElement>('.authstack-callback__back')!;
}

async function registerBackLink(): Promise<HTMLAnchorElement>
{
    // A state the backend no longer knows, which puts the page in its error state.
    window.fetch = async () => Response.json({ error: 'token_invalid', message: 'State expired.' }, { status: 404 });
    const url = new URL(window.location.href);
    url.hash = 'state=pending-secret';
    history.replaceState(null, '', url.href);

    const el = await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);
    await waitUntil(() => el.querySelector('.authstack-register__back'));
    return el.querySelector<HTMLAnchorElement>('.authstack-register__back')!;
}

const LINKS = [
    { name: '<authstack-callback>', open: callbackBackLink },
    { name: '<authstack-register>', open: registerBackLink },
];

describe('the "Back to sign in" links', () =>
{
    const realFetch = window.fetch;

    beforeEach(() => sessionStorage.clear());

    afterEach(() =>
    {
        window.fetch = realFetch;
        sessionStorage.clear();
        history.replaceState(null, '', ORIGINAL_URL);
    });

    for (const link of LINKS)
    {
        describe(link.name, () =>
        {
            for (const signedOut of ['/sign-in', '#/sign-in'])
            {
                it(`leads to the hash route for '${signedOut}' in hash mode`, async () =>
                {
                    configureApp('hash', signedOut);

                    const back = await link.open();
                    const href = new URL(back.href);

                    expect(href.origin + href.pathname).to.equal(window.location.origin + window.location.pathname);
                    expect(href.hash).to.equal('#/sign-in');
                });

                it(`takes a click to the hash route on the same page for '${signedOut}' in hash mode`, async () =>
                {
                    configureApp('hash', signedOut);
                    const back = await link.open();
                    const pathname = window.location.pathname;
                    // The href is a fragment link on this page, which the browser would follow on its
                    // own, so the component shows it took the click by having prevented the default.
                    let handled = false;
                    const onClick = (e: MouseEvent): void => { handled = e.defaultPrevented; };
                    document.addEventListener('click', onClick);

                    back.click();

                    document.removeEventListener('click', onClick);
                    expect(handled).to.equal(true);
                    expect(window.location.pathname).to.equal(pathname);
                    expect(window.location.hash).to.equal('#/sign-in');
                });
            }

            it('pushes the route with no page load in spa mode', async () =>
            {
                configureApp('spa', '/sign-in');
                const back = await link.open();
                let popstates = 0;
                const onPopstate = (): void => { popstates++; };
                window.addEventListener('popstate', onPopstate);

                back.click();

                window.removeEventListener('popstate', onPopstate);
                expect(back.getAttribute('href')).to.equal('/sign-in');
                expect(window.location.pathname).to.equal('/sign-in');
                expect(popstates).to.equal(1);
            });
        });
    }
});
