import { fixture, expect, html, elementUpdated } from '@open-wc/testing';
import { configureStore } from '@reduxjs/toolkit';
import '../../src/components/authstack-sign-in.js';
import '../../src/components/authstack-callback.js';
import type { AuthStackSignIn } from '../../src/components/authstack-sign-in.js';
import type { AuthStackCallback } from '../../src/components/authstack-callback.js';
import { authReducer, configureAuth, exchangeNonce } from '../../src/store/auth-slice.js';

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
    function makeStore()
    {
        const store = configureStore({ reducer: { auth: authReducer } });
        store.dispatch(configureAuth('https://api.example.com/api/v1/auth'));
        return store;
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
        setHash('#nonce=test-nonce-123');
        let replacedWith = '';
        const origReplaceState = history.replaceState.bind(history);
        history.replaceState = (_s: unknown, _t: string, url: string) => { replacedWith = url; };

        const fetchMock = window.fetch;
        window.fetch = async () => new Response(
            JSON.stringify({ accessToken: 'at', refreshToken: 'rt' }),
            { status: 200 }
        );

        const store = makeStore();
        Object.defineProperty(window, 'location', {
            value: { ...window.location, replace: () => undefined },
            writable: true,
        });

        const el = await fixture<AuthStackCallback>(html`
            <authstack-callback
                .store=${store}
                redirect-to="/dashboard">
            </authstack-callback>
        `);

        expect(replacedWith).to.not.include('nonce');

        history.replaceState = origReplaceState;
        window.fetch = fetchMock;
    });

    it('shows error state when no nonce is present', async () =>
    {
        setHash('');
        const store = makeStore();

        const el = await fixture<AuthStackCallback>(html`
            <authstack-callback
                .store=${store}
                redirect-to="/dashboard">
            </authstack-callback>
        `);
        await elementUpdated(el);

        const errorEl = el.querySelector('.ak-callback--error');
        expect(errorEl).to.exist;
    });

    it('shows error when exchange fails', async () =>
    {
        setHash('#nonce=bad-nonce');
        window.fetch = async () => new Response(
            JSON.stringify({ message: 'State token not found or expired.' }),
            { status: 404 }
        );

        const store = makeStore();
        const el = await fixture<AuthStackCallback>(html`
            <authstack-callback
                .store=${store}
                redirect-to="/dashboard">
            </authstack-callback>
        `);
        await elementUpdated(el);

        const errorEl = el.querySelector('.ak-callback--error');
        expect(errorEl).to.exist;
        expect(errorEl?.textContent).to.include('State token not found or expired.');
    });
});
