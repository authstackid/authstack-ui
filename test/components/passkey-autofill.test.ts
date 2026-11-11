import { fixture, expect, html, aTimeout, waitUntil } from '@open-wc/testing';
import '../../src/components/authstack-passkey-sign-in.js';
import type { AuthStackPasskeySignIn } from '../../src/components/authstack-passkey-sign-in.js';
import { AUTOFILL_RESTART_DELAYS_MS } from '../../src/autofill-policy.js';
import { configure } from '../../src/config.js';
import { authManager } from '../../src/auth-manager.js';

// The passkey autofill is the background `navigator.credentials.get` behind the email field. These
// tests stub the browser's side of it, so that a request can stay pending until it is aborted, fail
// the way a browser does, or return a passkey the person picked, and count what is left open.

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

    async function mount(): Promise<AuthStackPasskeySignIn>
    {
        return fixture<AuthStackPasskeySignIn>(html`<authstack-passkey-sign-in no-redirect></authstack-passkey-sign-in>`);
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
                await fixture<AuthStackPasskeySignIn>(html`<authstack-passkey-sign-in></authstack-passkey-sign-in>`);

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

        it('counts afresh when the email step comes back', async () =>
        {
            const el = await mount();
            await aTimeout(400);

            const emailInput = el.querySelector<HTMLInputElement>('input[type="email"]')!;
            emailInput.value = 'a@example.com';
            emailInput.dispatchEvent(new InputEvent('input'));
            await el.updateComplete;
            el.querySelector<HTMLFormElement>('form.authstack-passkey')!.requestSubmit();
            await waitUntil(() => el.querySelector('.authstack-passkey__input--code'), 'the code step did not open', { timeout: 5000 });
            const back = [...el.querySelectorAll<HTMLButtonElement>('.authstack-passkey__link')]
                .find(button => button.textContent?.includes('Use a different email'))!;
            back.click();
            await aTimeout(400);

            expect(requestedDelays).to.deep.equal([...AUTOFILL_RESTART_DELAYS_MS, ...AUTOFILL_RESTART_DELAYS_MS]);
            expect(beginCalls).to.equal((RESTARTS + 1) * 2);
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

    describe('when the person moves on to the code step during start-up', () =>
    {
        it('starts no request', async () =>
        {
            const answered = deferred<boolean>();
            PublicKeyCredential.isConditionalMediationAvailable = () => answered.promise;

            const el = await mount();
            const emailInput = el.querySelector<HTMLInputElement>('input[type="email"]')!;
            emailInput.value = 'a@example.com';
            emailInput.dispatchEvent(new InputEvent('input'));
            await el.updateComplete;
            el.querySelector<HTMLFormElement>('form.authstack-passkey')!.requestSubmit();
            await waitUntil(() => el.querySelector('.authstack-passkey__input--code'));
            answered.resolve(true);
            await aTimeout(50);

            expect(beginCalls).to.equal(0);
            expect(browser.calls).to.equal(0);
        });
    });
});
