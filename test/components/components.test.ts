import { fixture, expect, html, elementUpdated } from '@open-wc/testing';
import '../../src/components/authstack-sign-in.js';
import '../../src/components/authstack-callback.js';
import '../../src/components/authstack-register.js';
import type { AuthStackSignIn } from '../../src/components/authstack-sign-in.js';
import type { AuthStackCallback } from '../../src/components/authstack-callback.js';
import type { AuthStackRegister } from '../../src/components/authstack-register.js';
import { authManager } from '../../src/auth-manager.js';

// ── <authstack-sign-in> ───────────────────────────────────────────────────────

describe('<authstack-sign-in>', () =>
{
    it('renders a button element', async () =>
    {
        const el = await fixture<AuthStackSignIn>(html`
            <authstack-sign-in
                provider="google"
                label="Sign in with Google"
                api-base="https://api.example.com/api/v1/auth">
            </authstack-sign-in>
        `);
        const btn = el.querySelector('button');
        expect(btn).to.exist;
    });

    it('reflects the label attribute', async () =>
    {
        const el = await fixture<AuthStackSignIn>(html`
            <authstack-sign-in
                provider="google"
                label="Continue with Google"
                api-base="https://api.example.com/api/v1/auth">
            </authstack-sign-in>
        `);
        const label = el.querySelector('.ak-sign-in-btn__label');
        expect(label?.textContent?.trim()).to.equal('Continue with Google');
    });

    it('disables the button when disabled attribute is set', async () =>
    {
        const el = await fixture<AuthStackSignIn>(html`
            <authstack-sign-in
                provider="google"
                label="Sign in"
                api-base="https://api.example.com/api/v1/auth"
                disabled>
            </authstack-sign-in>
        `);
        const btn = el.querySelector('button');
        expect(btn?.disabled).to.be.true;
    });

    it('shows loading state after click', async () =>
    {
        const origHref = Object.getOwnPropertyDescriptor(window.location, 'href');
        let navigatedTo = '';
        Object.defineProperty(window.location, 'href', {
            set: (v: string) => { navigatedTo = v; },
            configurable: true,
        });

        const el = await fixture<AuthStackSignIn>(html`
            <authstack-sign-in
                provider="google"
                label="Sign in"
                api-base="https://api.example.com/api/v1/auth">
            </authstack-sign-in>
        `);

        const btn = el.querySelector('button')!;
        btn.click();
        await elementUpdated(el);

        expect(el.loading).to.be.true;
        expect(navigatedTo).to.include('provider=google');

        if (origHref) Object.defineProperty(window.location, 'href', origHref);
    });

    it('does not navigate when api-base is missing', async () =>
    {
        let navigated = false;
        const origHref = Object.getOwnPropertyDescriptor(window.location, 'href');
        Object.defineProperty(window.location, 'href', {
            set: () => { navigated = true; },
            configurable: true,
        });

        const el = await fixture<AuthStackSignIn>(html`
            <authstack-sign-in provider="google" label="Sign in">
            </authstack-sign-in>
        `);
        el.querySelector('button')?.click();
        await elementUpdated(el);

        expect(navigated).to.be.false;

        if (origHref) Object.defineProperty(window.location, 'href', origHref);
    });
});

// ── <authstack-callback> ──────────────────────────────────────────────────────

describe('<authstack-callback>', () =>
{
    function setup()
    {
        authManager.configure('https://api.example.com/api/v1/auth');
        authManager.clearAuth();
    }

    function setHash(hash: string)
    {
        Object.defineProperty(window, 'location', {
            value: { ...window.location, hash, pathname: '/', search: '' },
            writable: true,
        });
    }

    it('strips the nonce from the URL before dispatching', async () =>
    {
        setup();
        setHash('#nonce=test-nonce-123');
        let replacedWith = '';
        const origReplaceState = history.replaceState.bind(history);
        history.replaceState = (_s: unknown, _t: string, url: string) => { replacedWith = url; };

        const origFetch = window.fetch;
        window.fetch = async () => new Response(
            JSON.stringify({ accessToken: 'at', refreshToken: 'rt' }),
            { status: 200 }
        );

        await fixture<AuthStackCallback>(html`
            <authstack-callback redirect-to="/dashboard">
            </authstack-callback>
        `);

        expect(replacedWith).to.not.include('nonce');

        history.replaceState = origReplaceState;
        window.fetch = origFetch;
    });

    it('shows error state when no nonce is present', async () =>
    {
        setup();
        setHash('');

        const el = await fixture<AuthStackCallback>(html`
            <authstack-callback redirect-to="/dashboard">
            </authstack-callback>
        `);
        await elementUpdated(el);

        const errorEl = el.querySelector('.ak-callback--error');
        expect(errorEl).to.exist;
    });

    it('shows error when exchange fails', async () =>
    {
        setup();
        setHash('#nonce=bad-nonce');
        window.fetch = async () => new Response(
            JSON.stringify({ message: 'State token not found or expired.' }),
            { status: 404 }
        );

        const el = await fixture<AuthStackCallback>(html`
            <authstack-callback redirect-to="/dashboard">
            </authstack-callback>
        `);
        await elementUpdated(el);

        const errorEl = el.querySelector('.ak-callback--error');
        expect(errorEl).to.exist;
        expect(errorEl?.textContent).to.include('State token not found or expired.');
    });

    it('stores registration info in sessionStorage when registration_required', async () =>
    {
        setup();
        Object.defineProperty(window, 'location', {
            value: { ...window.location, hash: '', pathname: '/', search: '?nonce=reg-nonce-42' },
            writable: true,
        });
        window.fetch = async () => new Response(
            JSON.stringify({ status: 'registration_required', email: 'user@example.com', name: 'Test User' }),
            { status: 200 }
        );

        await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
        await elementUpdated(document.body);

        // Callback must seed sessionStorage so the register page can pick up email+name
        // without making a second /exchange call (the server only returns email once).
        const stored = sessionStorage.getItem('authstack_reg:reg-nonce-42');
        expect(stored).to.not.be.null;
        const info = JSON.parse(stored!);
        expect(info.email).to.equal('user@example.com');
        expect(info.name).to.equal('Test User');

        sessionStorage.removeItem('authstack_reg:reg-nonce-42');
    });
});

// ── <authstack-register> ──────────────────────────────────────────────────────

describe('<authstack-register>', () =>
{
    function setup()
    {
        authManager.configure('https://api.example.com/api/v1/auth');
        authManager.clearAuth();
        Object.defineProperty(window, 'location', {
            value: { ...window.location, hash: '', pathname: '/register', search: '?state=reg-nonce-99' },
            writable: true,
        });
    }

    it('uses sessionStorage cache when present and does not call /exchange', async () =>
    {
        setup();
        sessionStorage.setItem('authstack_reg:reg-nonce-99', JSON.stringify({ email: 'a@b.com', name: 'Alice' }));
        let fetchCalled = false;
        window.fetch = async () => { fetchCalled = true; return new Response('{}', { status: 200 }); };

        const el = await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);
        await elementUpdated(el);

        expect(fetchCalled).to.be.false;
        const emailInput = el.querySelector<HTMLInputElement>('#authstack-register-email');
        expect(emailInput?.value).to.equal('a@b.com');
        // Cache must be consumed so a page refresh triggers the fallback path
        expect(sessionStorage.getItem('authstack_reg:reg-nonce-99')).to.be.null;
    });
});
