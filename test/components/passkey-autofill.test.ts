import { fixture, expect, html, aTimeout, waitUntil } from '@open-wc/testing';
import '../../src/components/authstack-passkey-sign-in.js';
import '../../src/components/authstack-sign-in.js';
import type { AuthStackPasskeySignIn } from '../../src/components/authstack-passkey-sign-in.js';
import type { AuthStackSignIn } from '../../src/components/authstack-sign-in.js';
import { AUTOFILL_RESTART_DELAYS_MS } from '../../src/autofill-policy.js';
import { configure } from '../../src/config.js';
import { authManager } from '../../src/auth-manager.js';

// The passkey autofill is the background `navigator.credentials.get` behind a field marked
// `autocomplete="… webauthn"`, the magic link's in <authstack-sign-in>. These tests stub the
// browser's side of it, so that a request can stay pending until it is aborted, fail the way a
// browser does, or return a passkey the person picked, and count what is left open.

const BASE = 'https://api.example.com/authstack';

// Past the first restart's wait: a restart that was going to happen has happened by then.
const PAST_FIRST_RESTART_MS = AUTOFILL_RESTART_DELAYS_MS[0] + 300;

const BEGIN_BODY = {
    challengeId: 'ch',
    options: { challenge: 'AAAA', rpId: 'localhost', allowCredentials: [], userVerification: 'required' },
};

interface Backend
{
    begin: () => Promise<Response>;
    complete: () => Promise<Response>;
}

function answer(status: number, body?: unknown): Response
{
    return body === undefined
        ? new Response('Bad Gateway', { status, headers: { 'Content-Type': 'text/plain' } })
        : new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void }
{
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(r => { resolve = r; });
    return { promise, resolve };
}

/** A passkey the person picked, in the shape the sign-in reads. */
function pickedPasskey(): PublicKeyCredential
{
    return {
        id: 'AQID',
        rawId: new Uint8Array([1, 2, 3]).buffer,
        type: 'public-key',
        response: {
            authenticatorData: new ArrayBuffer(1),
            clientDataJSON: new ArrayBuffer(1),
            signature: new ArrayBuffer(1),
            userHandle: null,
        },
        getClientExtensionResults: () => ({}),
    } as unknown as PublicKeyCredential;
}

/** A conditional request as the browser holds it: open until it is aborted. */
function untilAborted(options: CredentialRequestOptions): Promise<never>
{
    return new Promise((_, reject) =>
    {
        const abort = (): void => reject(new DOMException('The request was aborted.', 'AbortError'));
        if (options.signal?.aborted) abort();
        else options.signal?.addEventListener('abort', abort, { once: true });
    });
}

describe('passkey autofill', function ()
{
    // Waiting out a restart takes a second or more; mocha's default of 2 s leaves no margin.
    this.timeout(10_000);

    const realFetch = window.fetch;
    const realAvailable = PublicKeyCredential.isConditionalMediationAvailable;

    let beginCalls: number;
    let browser: { calls: number; pending: number };

    function stubBackend(overrides: Partial<Backend> = {}): void
    {
        beginCalls = 0;
        const backend: Backend = {
            begin: async () => answer(200, BEGIN_BODY),
            complete: async () => answer(200, { accessToken: 'at' }),
            ...overrides,
        };
        window.fetch = (async (input: RequestInfo | URL) =>
        {
            const path = String(input).replace(BASE, '');
            if (path === '/passkey/login/begin')
            {
                beginCalls++;
                return backend.begin();
            }
            return path === '/passkey/login/complete' ? backend.complete() : answer(200, {});
        }) as typeof window.fetch;
    }

    function stubBrowser(get: (options: CredentialRequestOptions) => Promise<Credential | null> = untilAborted): void
    {
        // Each stub counts into its own object: a request of the test before can settle late.
        const counts = { calls: 0, pending: 0 };
        browser = counts;
        navigator.credentials.get = (async (options: CredentialRequestOptions) =>
        {
            counts.calls++;
            counts.pending++;
            try
            {
                return await get(options);
            }
            finally
            {
                counts.pending--;
            }
        }) as typeof navigator.credentials.get;
    }

    /** The first request returns the passkey the person picked; the ones after it stay open. */
    function pickOnce(): (options: CredentialRequestOptions) => Promise<Credential | null>
    {
        let requests = 0;
        return options => requests++ === 0 ? Promise.resolve(pickedPasskey()) : untilAborted(options);
    }

    /** The element beside a field the autofill attaches to, as <authstack-sign-in> draws the magic link's. */
    async function mount(redirect = false): Promise<AuthStackPasskeySignIn>
    {
        const page = await fixture<HTMLElement>(redirect
            ? html`<div><input type="email" autocomplete="username webauthn"><authstack-passkey-sign-in></authstack-passkey-sign-in></div>`
            : html`<div><input type="email" autocomplete="username webauthn"><authstack-passkey-sign-in no-redirect></authstack-passkey-sign-in></div>`);
        const el = page.querySelector('authstack-passkey-sign-in')!;
        await el.updateComplete;
        return el;
    }

    beforeEach(() =>
    {
        configure({
            baseUrl: BASE,
            mode: 'spa',
            redirects: { signedIn: '/dashboard', register: '/register', registered: '/dashboard' },
            signInItems: [{ id: 'passkey' }],
        });
        authManager.clearAuth();
        PublicKeyCredential.isConditionalMediationAvailable = async () => true;
        stubBackend();
        stubBrowser();
    });

    afterEach(() =>
    {
        window.fetch = realFetch;
        PublicKeyCredential.isConditionalMediationAvailable = realAvailable;
        // The stub is an own property that shadows the browser's method; dropping it restores that.
        Reflect.deleteProperty(navigator.credentials, 'get');
    });

    describe('the destination a sign-in hook chose', () =>
    {
        const originalUrl = window.location.href;

        afterEach(() =>
        {
            history.replaceState(null, '', originalUrl);
        });

        const cases: [string, string, string][] = [
            ['goes there after a passkey sign-in', '/onboarding', '/onboarding'],
            ['goes to the configured route instead for a destination on another site', 'https://evil.example/phish', '/dashboard'],
        ];

        for (const [name, chosen, lands] of cases)
        {
            it(name, async () =>
            {
                stubBackend({ complete: async () => answer(200, { accessToken: 'at', redirectUrl: chosen }) });
                stubBrowser(pickOnce());

                // Without no-redirect: this component navigates on its own.
                await mount(true);

                await waitUntil(() => window.location.pathname === lands, `the page did not go to ${lands}`, { timeout: 3000 });
            });
        }
    });

    describe('after a failure that a new request would not change', () =>
    {
        const cases: Record<string, () => void> = {
            'the network is down': () => stubBackend({ begin: async () => { throw new TypeError('Failed to fetch'); } }),
            'the backend answers 502 with no body': () => stubBackend({ begin: async () => answer(502) }),
            'the backend answers 500 with an error body': () => stubBackend({
                begin: async () => answer(500, { error: 'server_error', message: 'Something went wrong.' }),
            }),
            'the browser refuses the page\'s address': () => stubBrowser(async () => { throw new DOMException('Bad RP ID.', 'SecurityError'); }),
            'the browser fails in a way it cannot name': () => stubBrowser(async () => { throw new DOMException('Broke.', 'UnknownError'); }),
        };

        for (const [name, arrange] of Object.entries(cases))
        {
            it(`makes one begin call and stops when ${name}`, async () =>
            {
                arrange();

                await mount();
                await aTimeout(PAST_FIRST_RESTART_MS);

                expect(beginCalls).to.equal(1);
                expect(browser.pending).to.equal(0);
            });
        }
    });

    describe('after the backend refuses a passkey the person picked', () =>
    {
        const refusals: Record<string, Response> = {
            'a challenge that expired': answer(400, { error: 'challenge_invalid', message: 'Expired.' }),
            'a response that did not verify': answer(401, { error: 'passkey_invalid', message: 'Did not verify.' }),
            'a passkey it does not know': answer(401, { error: 'passkey_unknown', message: 'Unknown.' }),
        };

        for (const [name, refusal] of Object.entries(refusals))
        {
            it(`starts one new request after ${name}`, async () =>
            {
                stubBackend({ complete: async () => refusal.clone() });
                stubBrowser(pickOnce());

                await mount();
                await waitUntil(() => beginCalls === 2, 'the autofill did not restart', { timeout: 3000 });
                await aTimeout(100);

                expect(beginCalls).to.equal(2);
                expect(browser.pending).to.equal(1);
            });
        }

        it('waits at least the first backoff before it starts again', async () =>
        {
            stubBackend({ complete: async () => answer(400, { error: 'challenge_invalid', message: 'Expired.' }) });
            stubBrowser(pickOnce());

            await mount();
            await waitUntil(() => browser.calls === 1);
            await aTimeout(AUTOFILL_RESTART_DELAYS_MS[0] / 2);

            expect(beginCalls).to.equal(1);
        });

        it('stops starting again once the element is removed during the wait', async () =>
        {
            stubBackend({ complete: async () => answer(400, { error: 'challenge_invalid', message: 'Expired.' }) });
            stubBrowser(pickOnce());

            const el = await mount();
            await waitUntil(() => browser.calls === 1);
            await aTimeout(50);
            el.remove();
            await aTimeout(PAST_FIRST_RESTART_MS);

            expect(beginCalls).to.equal(1);
            expect(browser.pending).to.equal(0);
        });
    });

    describe('when the backend refuses every passkey the person picks', () =>
    {
        const RESTARTS = AUTOFILL_RESTART_DELAYS_MS.length;
        let requestedDelays: number[];
        let realSetTimeout: typeof window.setTimeout;

        // The restarts are waited out in a test: a wait of one of the policy's delays runs at once,
        // and is recorded. Other timers, such as the ones in this file, are left alone, so the tests
        // below wait in times that aren't one of the delays, and give `waitUntil` its own timeout.
        beforeEach(() =>
        {
            requestedDelays = [];
            realSetTimeout = window.setTimeout;
            window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) =>
            {
                if (timeout === undefined || !AUTOFILL_RESTART_DELAYS_MS.includes(timeout))
                    return realSetTimeout(handler, timeout, ...args);

                requestedDelays.push(timeout);
                return realSetTimeout(handler, 0, ...args);
            }) as typeof window.setTimeout;

            stubBackend({ complete: async () => answer(400, { error: 'challenge_invalid', message: 'Expired.' }) });
            stubBrowser(() => Promise.resolve(pickedPasskey()));
        });

        afterEach(() =>
        {
            window.setTimeout = realSetTimeout;
        });

        it('waits longer before each restart, and stops after the third restart in a row', async () =>
        {
            await mount();
            await aTimeout(400);

            expect(requestedDelays).to.deep.equal([...AUTOFILL_RESTART_DELAYS_MS]);
            expect(beginCalls).to.equal(RESTARTS + 1);

            await aTimeout(400);

            expect(beginCalls).to.equal(RESTARTS + 1);
        });

        it('counts afresh when the person uses the button', async () =>
        {
            const el = await mount();
            await aTimeout(400);

            el.querySelector<HTMLButtonElement>('.authstack-passkey__sign-in')!.click();
            await aTimeout(400);

            expect(requestedDelays).to.deep.equal([...AUTOFILL_RESTART_DELAYS_MS, ...AUTOFILL_RESTART_DELAYS_MS]);
            // The first run, the button's own request, then a start and its restarts.
            expect(beginCalls).to.equal(RESTARTS + 1 + 1 + RESTARTS + 1);
        });
    });

    describe('when the browser says a request is already pending', () =>
    {
        it('says so in its own words and makes no new request', async () =>
        {
            stubBrowser(async () => { throw new DOMException('A request is already pending.', 'OperationError'); });

            const el = await mount();
            await waitUntil(() => el.querySelector('.authstack-passkey__error'));
            await aTimeout(PAST_FIRST_RESTART_MS);

            expect(el.querySelector('.authstack-passkey__error')?.textContent?.trim())
                .to.equal('Another passkey prompt is already open. Close it, then try again.');
            expect(beginCalls).to.equal(1);
        });
    });

    describe('when the element is removed', () =>
    {
        it('aborts the request that is open', async () =>
        {
            const el = await mount();
            await waitUntil(() => browser.pending === 1);

            el.remove();

            await waitUntil(() => browser.pending === 0, 'the request is still open');
        });

        it('while the browser is asked whether it can offer autofill, starts no request', async () =>
        {
            const answered = deferred<boolean>();
            PublicKeyCredential.isConditionalMediationAvailable = () => answered.promise;

            const el = await mount();
            el.remove();
            answered.resolve(true);
            await aTimeout(50);

            expect(beginCalls).to.equal(0);
            expect(browser.calls).to.equal(0);
        });

        it('while the begin call is in flight, leaves no request open', async () =>
        {
            const begun = deferred<Response>();
            stubBackend({ begin: () => begun.promise });

            const el = await mount();
            await waitUntil(() => beginCalls === 1);
            el.remove();
            begun.resolve(answer(200, BEGIN_BODY));
            await aTimeout(50);

            expect(browser.pending).to.equal(0);
        });
    });

    describe('restartAutofill()', () =>
    {
        it('starts no request while the button\'s prompt is open', async () =>
        {
            // The autofill waits until it is aborted; the button's prompt stays open.
            stubBrowser(options => options.mediation === 'conditional'
                ? untilAborted(options)
                : new Promise<never>(() => undefined));
            const el = await mount();
            await waitUntil(() => browser.pending === 1, 'the autofill did not start');

            el.querySelector<HTMLButtonElement>('.authstack-passkey__sign-in')!.click();
            await waitUntil(() => beginCalls === 2 && browser.calls === 2, 'the button did not open its prompt');

            el.restartAutofill();
            await aTimeout(100);

            expect(beginCalls).to.equal(2);
            expect(browser.calls).to.equal(2);
            expect(el.querySelector('.authstack-passkey__error')).to.equal(null);
        });
    });

    describe('with no field for it on the page', () =>
    {
        it('starts no request, and the button still signs in', async () =>
        {
            stubBrowser(pickOnce());

            const el = await fixture<AuthStackPasskeySignIn>(html`<authstack-passkey-sign-in no-redirect></authstack-passkey-sign-in>`);
            await aTimeout(100);

            expect(beginCalls).to.equal(0);
            expect(browser.calls).to.equal(0);

            el.querySelector<HTMLButtonElement>('.authstack-passkey__sign-in')!.click();
            await waitUntil(() => authManager.isAuthenticated, 'the button did not sign in');
            expect(beginCalls).to.equal(1);
        });
    });

    describe('inside <authstack-sign-in>', () =>
    {
        async function mountSignIn(signInItems: Parameters<typeof configure>[0]['signInItems'], redirect = false): Promise<AuthStackSignIn>
        {
            configure({
                baseUrl: BASE,
                mode: 'spa',
                redirects: { signedIn: '/dashboard', register: '/register', registered: '/dashboard' },
                signInItems,
            });
            const el = await fixture<AuthStackSignIn>(html`<authstack-sign-in ?no-redirect=${!redirect}></authstack-sign-in>`);
            await el.querySelector<AuthStackPasskeySignIn>('authstack-passkey-sign-in')?.updateComplete;
            return el;
        }

        it('with a magic link, offers passkeys in the link\'s field, the only email field', async () =>
        {
            const el = await mountSignIn([{ id: 'passkey' }, { type: 'divider', label: 'or' }, { id: 'magic-link' }]);
            await waitUntil(() => browser.pending === 1, 'the autofill did not start');

            const fields = el.querySelectorAll('input');
            expect(fields.length).to.equal(1);
            expect(fields[0].classList.contains('authstack-sign-in__ml-input')).to.equal(true);
            expect(fields[0].getAttribute('autocomplete')).to.equal('username webauthn');
            expect(el.querySelectorAll('.authstack-passkey__sign-in').length).to.equal(1);
            expect(beginCalls).to.equal(1);
        });

        it('starts the autofill again when the link\'s field comes back after "Send again"', async () =>
        {
            // The autofill waits; the button's prompt is dismissed.
            stubBrowser(options => options.mediation === 'conditional'
                ? untilAborted(options)
                : Promise.reject(new DOMException('Dismissed.', 'NotAllowedError')));
            const el = await mountSignIn([{ id: 'passkey' }, { type: 'divider', label: 'or' }, { id: 'magic-link' }]);
            await waitUntil(() => browser.pending === 1, 'the autofill did not start');

            // The link is sent, so the panel takes the field's place.
            const field = el.querySelector<HTMLInputElement>('.authstack-sign-in__ml-input')!;
            field.value = 'a@example.com';
            field.dispatchEvent(new InputEvent('input'));
            await el.updateComplete;
            el.querySelector<HTMLFormElement>('form.authstack-sign-in__ml')!.requestSubmit();
            await waitUntil(() => el.querySelector('.authstack-sign-in__ml-sent'), 'the link was not sent');

            // The button's prompt is dismissed, and the restart after it finds no field.
            el.querySelector<HTMLButtonElement>('.authstack-passkey__sign-in')!.click();
            await waitUntil(() => beginCalls === 2 && browser.pending === 0, 'the button did not open its prompt');
            await aTimeout(100);
            expect(beginCalls).to.equal(2);

            // "Send again" brings the field back, and the autofill with it.
            el.querySelector<HTMLButtonElement>('.authstack-sign-in__ml-retry')!.click();
            await waitUntil(() => browser.pending === 1, 'the autofill did not start again');
            expect(beginCalls).to.equal(3);
        });

        it('with social providers only, is the button, and starts no request', async () =>
        {
            const el = await mountSignIn([{ id: 'google', label: 'Google' }, { id: 'passkey' }]);
            await aTimeout(100);

            expect(el.querySelectorAll('input').length).to.equal(0);
            expect(el.querySelectorAll('.authstack-passkey__sign-in').length).to.equal(1);
            expect(beginCalls).to.equal(0);
            expect(browser.calls).to.equal(0);
        });

        it('without a passkey item, leaves the link\'s field to email autofill', async () =>
        {
            const el = await mountSignIn([{ id: 'magic-link' }]);

            expect(el.querySelector('.authstack-sign-in__ml-input')?.getAttribute('autocomplete')).to.equal('email');
            expect(browser.calls).to.equal(0);
        });

        describe('after a passkey sign-in', () =>
        {
            const originalUrl = window.location.href;
            const items: Parameters<typeof configure>[0]['signInItems'] = [{ id: 'passkey' }, { type: 'divider', label: 'or' }, { id: 'magic-link' }];

            beforeEach(() =>
            {
                stubBackend({ complete: async () => answer(200, { accessToken: 'at', redirectUrl: '/onboarding' }) });
                stubBrowser(pickOnce());
            });

            afterEach(() =>
            {
                history.replaceState(null, '', originalUrl);
            });

            it('stays on the page when the sign-in has no-redirect', async () =>
            {
                const before = window.location.pathname;

                await mountSignIn(items);
                await waitUntil(() => authManager.isAuthenticated, 'the autofill did not sign in');
                await aTimeout(100);

                expect(window.location.pathname).to.equal(before);
            });

            it('goes to the destination the hook chose when the sign-in has no no-redirect', async () =>
            {
                await mountSignIn(items, true);

                await waitUntil(() => window.location.pathname === '/onboarding', 'the page did not go to /onboarding', { timeout: 3000 });
            });
        });
    });
});
