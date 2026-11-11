import { fixture, expect, html, elementUpdated, waitUntil } from '@open-wc/testing';
import '../../src/components/authstack-sign-in.js';
import '../../src/components/authstack-callback.js';
import '../../src/components/authstack-admin-open.js';
import '../../src/components/authstack-passkey-sign-in.js';
import '../../src/components/authstack-passkey-register.js';
import type { AuthStackSignIn } from '../../src/components/authstack-sign-in.js';
import type { AuthStackCallback } from '../../src/components/authstack-callback.js';
import type { AuthStackAdminOpen } from '../../src/components/authstack-admin-open.js';
import type { AuthStackPasskeySignIn } from '../../src/components/authstack-passkey-sign-in.js';
import type { AuthStackPasskeyRegister } from '../../src/components/authstack-passkey-register.js';
import { configure } from '../../src/config.js';
import { authManager } from '../../src/auth-manager.js';

// These run in a real browser, where window.location is not configurable — so the URL is set with
// history.replaceState and the existing query is kept, because the test runner identifies its
// session by a parameter already on it.

const ORIGINAL_URL = window.location.href;

function setParams(entries: Record<string, string>): void
{
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(entries)) url.searchParams.set(key, value);
    history.replaceState(null, '', url.toString());
}

function restoreUrl(): void
{
    history.replaceState(null, '', ORIGINAL_URL);
}

function configureApp(): void
{
    configure({
        baseUrl: 'https://api.example.com/authstack',
        // Never 'mpa': that navigate() assigns window.location.href and would take the test
        // runner's own page with it.
        mode: 'spa',
        redirects: {
            signedIn: '/dashboard',
            register: '/register',
            registered: '/dashboard',
            signedOut: '/sign-in',
        },
        signInItems: [
            { id: 'google', label: 'Continue with Google' },
            { id: 'github', label: 'Continue with GitHub' },
            { type: 'divider', label: 'or' },
            { id: 'magic-link', label: 'Email' },
        ],
    });
    authManager.clearAuth();
}

// ── <authstack-sign-in> ───────────────────────────────────────────────────────

describe('<authstack-sign-in>', () =>
{
    beforeEach(configureApp);
    afterEach(restoreUrl);

    it('renders one button per configured provider', async () =>
    {
        const el = await fixture<AuthStackSignIn>(html`<authstack-sign-in no-redirect></authstack-sign-in>`);
        await elementUpdated(el);

        const labels = [...el.querySelectorAll('.authstack-sign-in__btn .authstack-sign-in__label')]
            .map(n => n.textContent?.trim());
        expect(labels).to.deep.equal(['Continue with Google', 'Continue with GitHub']);
    });

    it('renders the magic-link item as a form rather than a redirect button', async () =>
    {
        const el = await fixture<AuthStackSignIn>(html`<authstack-sign-in no-redirect></authstack-sign-in>`);
        await elementUpdated(el);

        expect(el.querySelector('form.authstack-sign-in__ml')).to.exist;
    });
});

// ── <authstack-callback> ──────────────────────────────────────────────────────

describe('<authstack-callback>', () =>
{
    beforeEach(configureApp);
    afterEach(restoreUrl);

    it('shows an error when no nonce is present', async () =>
    {
        const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
        await elementUpdated(el);

        expect(el.querySelector('.authstack-callback--error')).to.exist;
    });

    describe('a refused sign-in', () =>
    {
        it('renders the refusal rather than the error state', async () =>
        {
            setParams({ error: 'email_unverified', provider: 'microsoft' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            expect(el.querySelector('.authstack-callback--error')).to.not.exist;
            const refused = el.querySelector('.authstack-callback--refused');
            expect(refused).to.exist;
            expect(refused!.querySelector('.authstack-callback__message')?.textContent?.trim())
                .to.equal('Seems we are not able to verify your email. Try a different provider or email identity.');
        });

        it('leaves the code in the URL so a refresh shows the same screen', async () =>
        {
            setParams({ error: 'email_unverified', provider: 'microsoft' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            expect(window.location.search).to.include('error=email_unverified');
        });

        it('offers the other providers and not the one that refused', async () =>
        {
            setParams({ error: 'email_unverified', provider: 'github' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            const offered = [...el.querySelectorAll('.authstack-callback__provider')]
                .map(n => n.getAttribute('data-provider'));
            expect(offered).to.deep.equal(['google']);
        });

        it('does not offer magic-link, which needs a form this screen has no room for', async () =>
        {
            setParams({ error: 'email_unverified', provider: 'github' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            expect(el.querySelector('[data-provider="magic-link"]')).to.not.exist;
        });

        it('offers no retry when the person can do nothing about it', async () =>
        {
            setParams({ error: 'email_unverified', provider: 'github' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            expect(el.querySelector('.authstack-callback__provider--retry')).to.not.exist;
        });

        it('offers a retry with the same provider when the person can act on it', async () =>
        {
            setParams({ error: 'email_unverified_action_required', provider: 'github' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            const retry = el.querySelector('.authstack-callback__provider--retry');
            expect(retry).to.exist;
            expect(retry!.getAttribute('data-provider')).to.equal('github');
            expect(retry!.textContent).to.include('Continue with GitHub');
        });

        it('falls back to neutral wording for a code it does not know', async () =>
        {
            // A backend can add a code before this package ships support for it. The fallback must
            // not be the verification wording: claiming the email could not be verified when the
            // real cause is unknown sends the person to fix something that is not broken.
            setParams({ error: 'something_the_backend_added_later', provider: 'github' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            const message = el.querySelector('.authstack-callback__message')?.textContent ?? '';
            expect(message).to.include('could not be completed');
            expect(message).to.not.include('verify your email');
        });

        it('links back to the configured signed-out route', async () =>
        {
            setParams({ error: 'email_unverified', provider: 'github' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            expect(el.querySelector('.authstack-callback__back')?.getAttribute('href')).to.equal('/sign-in');
        });
    });

    describe('a sign-in that broke rather than being refused', () =>
    {
        it('renders as a failure, not a refusal, so hosts can style them apart', async () =>
        {
            setParams({ error: 'state_replayed' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            expect(el.querySelector('.authstack-callback--failed')).to.exist;
            expect(el.querySelector('.authstack-callback--refused')).to.not.exist;
        });

        it('keeps a refusal on the refused modifier', async () =>
        {
            setParams({ error: 'email_unverified', provider: 'github' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            expect(el.querySelector('.authstack-callback--refused')).to.exist;
            expect(el.querySelector('.authstack-callback--failed')).to.not.exist;
        });

        it('offers every provider when none is named, since none of them is at fault', async () =>
        {
            setParams({ error: 'csrf_invalid' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            const offered = [...el.querySelectorAll('.authstack-callback__provider')]
                .map(n => n.getAttribute('data-provider'));
            expect(offered).to.deep.equal(['google', 'github']);
        });

        it('says the link expired for an invalid state token', async () =>
        {
            setParams({ error: 'token_invalid' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            expect(el.querySelector('.authstack-callback__message')?.textContent)
                .to.include('expired');
        });

        it('never offers a retry, because there is no provider to retry', async () =>
        {
            setParams({ error: 'provider_error' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            expect(el.querySelector('.authstack-callback__provider--retry')).to.not.exist;
        });
    });

    describe('a sign-in cancelled at the provider', () =>
    {
        it('says so, as a failure rather than a refusal', async () =>
        {
            setParams({ error: 'provider_denied', provider: 'google' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            expect(el.querySelector('.authstack-callback__message')?.textContent).to.include('cancelled');
            expect(el.querySelector('.authstack-callback--failed')).to.exist;
        });

        it('offers every provider again, the one cancelled at included', async () =>
        {
            setParams({ error: 'provider_denied', provider: 'google' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            const offered = [...el.querySelectorAll('.authstack-callback__provider')]
                .map(n => n.getAttribute('data-provider'));
            expect(offered).to.deep.equal(['google', 'github']);
        });

        it('still offers the provider when it is the only one', async () =>
        {
            configure({
                baseUrl: 'https://api.example.com/authstack',
                mode: 'spa',
                redirects: { signedIn: '/dashboard', register: '/register', registered: '/dashboard', signedOut: '/sign-in' },
                signInItems: [
                    { id: 'google', label: 'Continue with Google' },
                    { id: 'magic-link', label: 'Email' },
                ],
            });
            setParams({ error: 'provider_denied', provider: 'google' });

            const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
            await elementUpdated(el);

            const offered = [...el.querySelectorAll('.authstack-callback__provider')]
                .map(n => n.getAttribute('data-provider'));
            expect(offered).to.deep.equal(['google']);
        });
    });
});

// ── <authstack-admin-open> ────────────────────────────────────────────────────

describe('<authstack-admin-open>', () =>
{
    afterEach(restoreUrl);

    it('renders nothing before configure() has been called', async () =>
    {
        const el = await fixture<AuthStackAdminOpen>(html`<authstack-admin-open></authstack-admin-open>`);
        await elementUpdated(el);

        expect(el.shadowRoot!.querySelector('a')).to.not.exist;
    });

    describe('once configured', () =>
    {
        beforeEach(configureApp);

        it('links to {baseUrl}/admin in a new tab', async () =>
        {
            const el = await fixture<AuthStackAdminOpen>(html`<authstack-admin-open></authstack-admin-open>`);
            await elementUpdated(el);

            const link = el.shadowRoot!.querySelector('a');
            expect(link).to.exist;
            expect(link!.getAttribute('href')).to.equal('https://api.example.com/authstack/admin');
            expect(link!.getAttribute('target')).to.equal('_blank');
            expect(link!.getAttribute('rel')).to.equal('noopener noreferrer');
        });

        it('defaults the label to "AuthStack Admin"', async () =>
        {
            const el = await fixture<AuthStackAdminOpen>(html`<authstack-admin-open></authstack-admin-open>`);
            await elementUpdated(el);

            expect(el.shadowRoot!.querySelector('.label')?.textContent?.trim()).to.equal('AuthStack Admin');
        });

        it('takes a custom label', async () =>
        {
            const el = await fixture<AuthStackAdminOpen>(html`<authstack-admin-open label="Open AuthStack"></authstack-admin-open>`);
            await elementUpdated(el);

            expect(el.shadowRoot!.querySelector('.label')?.textContent?.trim()).to.equal('Open AuthStack');
        });
    });
});

// ── <authstack-passkey-sign-in> and <authstack-passkey-register> ──────────────

describe('passkeys', () =>
{
    const realFetch = window.fetch;
    let requests: string[];

    // Answers each passkey endpoint the way the backend would; login/begin's challenge only feeds
    // the background autofill request, which no test completes.
    function stubBackend(answers: Record<string, { status: number; body: unknown }> = {}): void
    {
        requests = [];
        window.fetch = (async (input: RequestInfo | URL) =>
        {
            const path = String(input).replace('https://api.example.com/authstack', '');
            requests.push(path);
            const answer = answers[path]
                ?? (path === '/passkey/login/begin'
                    ? { status: 200, body: { challengeId: 'ch', options: { challenge: 'AAAA', rpId: 'localhost', allowCredentials: [], userVerification: 'required' } } }
                    : { status: 200, body: {} });
            return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'Content-Type': 'application/json' } });
        }) as typeof window.fetch;
    }

    function configurePasskeys(): void
    {
        configure({
            baseUrl: 'https://api.example.com/authstack',
            mode: 'spa',
            redirects: { signedIn: '/dashboard', register: '/register', registered: '/dashboard' },
            signInItems: [{ id: 'passkey' }, { type: 'divider', label: 'or' }, { id: 'google', label: 'Continue with Google' }],
        });
        authManager.clearAuth();
    }

    async function typeInto(input: HTMLInputElement, value: string): Promise<void>
    {
        input.value = value;
        input.dispatchEvent(new InputEvent('input'));
    }

    beforeEach(() =>
    {
        stubBackend();
        configurePasskeys();
    });

    afterEach(() =>
    {
        window.fetch = realFetch;
        restoreUrl();
    });

    it('renders the passkey item with a field whose autofill can offer passkeys', async () =>
    {
        const el = await fixture<AuthStackSignIn>(html`<authstack-sign-in no-redirect></authstack-sign-in>`);
        await elementUpdated(el);

        const passkey = el.querySelector('authstack-passkey-sign-in');
        expect(passkey).to.exist;
        expect(passkey!.querySelector('input')!.getAttribute('autocomplete')).to.equal('username webauthn');
        expect(passkey!.querySelector('.authstack-passkey__sign-in .authstack-sign-in__label')?.textContent?.trim())
            .to.equal('Sign in with a passkey');
    });

    it('asks for a code and moves to the code step', async () =>
    {
        const el = await fixture<AuthStackPasskeySignIn>(html`<authstack-passkey-sign-in no-redirect></authstack-passkey-sign-in>`);
        await typeInto(el.querySelector<HTMLInputElement>('input[type="email"]')!, 'a@example.com');
        await elementUpdated(el);

        el.querySelector<HTMLFormElement>('form.authstack-passkey')!.requestSubmit();
        await waitUntil(() => el.querySelector('.authstack-passkey__input--code'));

        expect(requests).to.include('/passkey/register/code');
        expect(el.querySelector('.authstack-passkey__sent')?.textContent).to.include('a@example.com');
    });

    it('shows the wording for a wrong code', async () =>
    {
        stubBackend({ '/passkey/register/begin': { status: 400, body: { error: 'code_invalid', message: 'x' } } });
        const el = await fixture<AuthStackPasskeySignIn>(html`<authstack-passkey-sign-in no-redirect></authstack-passkey-sign-in>`);
        await typeInto(el.querySelector<HTMLInputElement>('input[type="email"]')!, 'a@example.com');
        await elementUpdated(el);
        el.querySelector<HTMLFormElement>('form.authstack-passkey')!.requestSubmit();
        await waitUntil(() => el.querySelector('.authstack-passkey__input--code'));

        await typeInto(el.querySelector<HTMLInputElement>('.authstack-passkey__input--code')!, '000000');
        await elementUpdated(el);
        el.querySelector<HTMLFormElement>('form.authstack-passkey')!.requestSubmit();
        await waitUntil(() => el.querySelector('.authstack-passkey__error'));

        expect(el.querySelector('.authstack-passkey__error')?.textContent?.trim())
            .to.equal('That code is wrong or has expired. Check it, or send a new one.');
    });

    it('offers "Add a passkey" to a signed-in user', async () =>
    {
        const el = await fixture<AuthStackPasskeyRegister>(html`<authstack-passkey-register></authstack-passkey-register>`);
        await elementUpdated(el);

        expect(el.querySelector('.authstack-passkey-register__btn .authstack-sign-in__label')?.textContent?.trim())
            .to.equal('Add a passkey');
    });
});
