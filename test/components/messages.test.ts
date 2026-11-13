import { fixture, expect, html, elementUpdated, waitUntil } from '@open-wc/testing';
import '../../src/components/authstack-sign-in.js';
import '../../src/components/authstack-callback.js';
import '../../src/components/authstack-register.js';
import '../../src/components/authstack-passkey-sign-in.js';
import '../../src/components/authstack-passkey-register.js';
import '../../src/components/authstack-device-manager.js';
import '../../src/components/authstack-admin-open.js';
import type { AuthStackSignIn } from '../../src/components/authstack-sign-in.js';
import type { AuthStackCallback } from '../../src/components/authstack-callback.js';
import type { AuthStackRegister } from '../../src/components/authstack-register.js';
import type { AuthStackPasskeySignIn } from '../../src/components/authstack-passkey-sign-in.js';
import type { AuthStackPasskeyRegister } from '../../src/components/authstack-passkey-register.js';
import type { AuthStackDeviceManager } from '../../src/components/authstack-device-manager.js';
import type { AuthStackAdminOpen } from '../../src/components/authstack-admin-open.js';
import { configure, type AuthStackConfig } from '../../src/config.js';
import { authManager } from '../../src/auth-manager.js';
import { DEFAULT_MESSAGES, type MessageKey, type Messages } from '../../src/messages.js';

// The `messages` option of configure(): every text the components write can be replaced, and a key
// left out keeps its English. These run in a real browser, where window.location is not
// configurable, so the URL is set with history.replaceState and what is already on it is kept,
// because the test runner identifies its session by a parameter on it.

const BASE = 'https://api.example.com/authstack';
const ORIGINAL_URL = window.location.href;
const realFetch = window.fetch;
const realAvailable = PublicKeyCredential.isConditionalMediationAvailable;

// The codes the callback has wording for, and the codes a failed passkey step has. They are the
// feature's reach, stated here once: a code missing from the component's list shows no override.
const CALLBACK_CODES = [
    'email_unverified', 'email_unverified_action_required', 'token_invalid', 'state_replayed', 'csrf_missing',
    'csrf_invalid', 'provider_unknown', 'provider_error', 'provider_denied', 'link_expired', 'user_locked',
] as const satisfies readonly MessageKey[];

const PASSKEY_CODES = [
    'invalid_email', 'rate_limited', 'code_invalid', 'challenge_invalid', 'passkey_invalid', 'passkey_unknown',
    'registration_conflict', 'sign_in_required', 'passkey_not_found', 'invalid_name', 'user_locked',
    'already_registered', 'not_supported', 'security', 'request_pending', 'prf_unavailable', 'wrong_passkey',
] as const satisfies readonly MessageKey[];

const KEYS = Object.keys(DEFAULT_MESSAGES) as MessageKey[];

// Every key replaced by its own name in guillemets, so a screen shows which key it reads, and a text
// that no key controls is the English one.
const MARKED: Messages = Object.fromEntries(KEYS.map(key => [key, `«${key}»`]));

// ── Helpers ───────────────────────────────────────────────────────────────────

function setParams(entries: Record<string, string>): void
{
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(entries)) url.searchParams.set(key, value);
    history.replaceState(null, '', url.toString());
}

function setFragment(fragment: string): void
{
    const url = new URL(window.location.href);
    url.hash = fragment;
    history.replaceState(null, '', url.toString());
}

function restoreUrl(): void
{
    history.replaceState(null, '', ORIGINAL_URL);
}

const DEFAULT_ITEMS: AuthStackConfig['signInItems'] = [
    { id: 'google', label: 'Continue with Google' },
    { id: 'github', label: 'Continue with GitHub' },
    { type: 'divider', label: 'or' },
    { id: 'magic-link' },
    { id: 'passkey' },
];

function configureApp(messages?: Messages, extra: Partial<AuthStackConfig> = {}): void
{
    configure({
        baseUrl: BASE,
        // Never 'mpa': that navigate() assigns window.location.href and would take the test
        // runner's own page with it.
        mode: 'spa',
        redirects: { signedIn: '/dashboard', register: '/register', registered: '/dashboard', signedOut: '/sign-in' },
        signInItems: DEFAULT_ITEMS,
        messages,
        ...extra,
    });
    authManager.clearAuth();
}

// Answers each path with `answer`, and any path it has no answer for with an empty 200.
type Answers = Record<string, { status: number; body?: unknown }>;

function stubFetch(answers: Answers = {}): void
{
    window.fetch = (async (input: RequestInfo | URL) =>
    {
        const path = String(input).replace(BASE, '');
        const answer = answers[path] ?? { status: 200, body: {} };
        return Response.json(answer.body ?? {}, { status: answer.status });
    }) as typeof window.fetch;
}

// A request that never comes back, for the screen that waits on it.
function stubFetchHanging(): void
{
    window.fetch = (() => new Promise<Response>(() => {})) as typeof window.fetch;
}

// A request that fails with something that is not an Error, as a fault outside the library can.
function stubFetchRejecting(reason: unknown): void
{
    window.fetch = (() => Promise.reject(reason)) as typeof window.fetch;
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void>
{
    input.value = value;
    input.dispatchEvent(new InputEvent('input'));
}

// The markup of a component, with the shadow root some of them keep: the text is in the light DOM, the
// attributes (an aria-label, a placeholder) are in the markup, and <authstack-admin-open> draws in a shadow root.
function snapshot(el: Element): string
{
    return el.outerHTML + (el.shadowRoot?.innerHTML ?? '');
}

async function renderCallback(params: Record<string, string> = {}): Promise<AuthStackCallback>
{
    setParams(params);
    const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
    await elementUpdated(el);
    return el;
}

// Opens the callback on a fragment the backend answers with `answer`, and waits for its error state.
async function renderCallbackError(fragment: string, answers: Answers): Promise<AuthStackCallback>
{
    stubFetch(answers);
    setFragment(fragment);
    const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
    await waitUntil(() => el.querySelector('.authstack-callback--error'));
    restoreUrl();
    return el;
}

// Opens the register page, with no entry from the callback, on a state the backend answers with `answers`,
// and waits for its error state.
async function renderRegisterError(answers: Answers): Promise<AuthStackRegister>
{
    stubFetch(answers);
    setFragment('state=pending-secret');
    const el = await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);
    await waitUntil(() => el.querySelector('.authstack-register--error'));
    restoreUrl();
    return el;
}

async function renderSignIn(): Promise<AuthStackSignIn>
{
    const el = await fixture<AuthStackSignIn>(html`<authstack-sign-in no-redirect></authstack-sign-in>`);
    await elementUpdated(el);
    return el;
}

// Sends a magic link to an address, and waits for the form's answer: the confirmation, or its error.
async function sendMagicLink(answer: { status: number; body?: unknown }): Promise<AuthStackSignIn>
{
    stubFetch({ '/magic-link/send': answer });
    const el = await renderSignIn();
    await typeInto(el.querySelector<HTMLInputElement>('.authstack-sign-in__ml-input')!, 'a@example.com');
    await elementUpdated(el);
    el.querySelector<HTMLFormElement>('form.authstack-sign-in__ml')!.requestSubmit();
    await waitUntil(() => el.querySelector('.authstack-sign-in__ml-error, .authstack-sign-in__ml-sent'));
    return el;
}

async function renderPasskeySignIn(): Promise<AuthStackPasskeySignIn>
{
    const el = await fixture<AuthStackPasskeySignIn>(html`<authstack-passkey-sign-in no-redirect></authstack-passkey-sign-in>`);
    await elementUpdated(el);
    return el;
}

// Asks for a sign-up code for an address and waits for the answer: the code step, or an error.
async function askForPasskeyCode(answer?: { status: number; body?: unknown }): Promise<AuthStackPasskeySignIn>
{
    stubFetch(answer ? { '/passkey/register/code': answer } : {});
    const el = await renderPasskeySignIn();
    await typeInto(el.querySelector<HTMLInputElement>('input[type="email"]')!, 'a@example.com');
    await elementUpdated(el);
    el.querySelector<HTMLFormElement>('form.authstack-passkey')!.requestSubmit();
    await waitUntil(() => el.querySelector('.authstack-passkey__input--code, .authstack-passkey__error'));
    return el;
}

async function openRegisterPage(): Promise<AuthStackRegister>
{
    sessionStorage.setItem('authstack_reg_info', JSON.stringify({ email: 'new@example.com', name: 'New' }));
    setFragment('state=pending-secret');
    const el = await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);
    await waitUntil(() => el.querySelector('form'));
    return el;
}

// The text of an element with the markup between its words dropped, for comparing a sentence.
function textOf(el: Element | null | undefined): string
{
    return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

beforeEach(() =>
{
    // None of these tests is about the autofill, and its background request could still be settling
    // when the next test starts. passkey-autofill.test.ts covers it.
    PublicKeyCredential.isConditionalMediationAvailable = async () => false;
    sessionStorage.clear();
    stubFetch();
});

afterEach(() =>
{
    window.fetch = realFetch;
    PublicKeyCredential.isConditionalMediationAvailable = realAvailable;
    sessionStorage.clear();
    restoreUrl();
});

// ── Every message is on a screen, and nothing else is in English ──────────────

describe('every message', () =>
{
    // Each state of each component, drawn once with every key replaced by a marker.
    const screens: string[] = [];

    function record(el: Element): void
    {
        screens.push(snapshot(el));
    }

    before(async function (this: Mocha.Context)
    {
        this.timeout(60_000);
        PublicKeyCredential.isConditionalMediationAvailable = async () => false;
        configureApp(MARKED);

        // <authstack-callback>
        for (const code of CALLBACK_CODES)
        {
            record(await renderCallback({ error: code, provider: 'github' }));
            restoreUrl();
        }
        record(await renderCallback({ error: 'a_code_a_newer_backend_added', provider: 'github' }));
        restoreUrl();
        record(await renderCallback());
        stubFetchHanging();
        setFragment('nonce=n');
        record(await renderCallback());
        restoreUrl();
        stubFetchRejecting('not an Error');
        setFragment('nonce=n');
        record(await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`).then(async el => { await waitUntil(() => el.querySelector('.authstack-callback--error')); return el; }));
        restoreUrl();

        // The auth manager's errors, on the callback's error state: a refusal with no message, a magic link
        // refused with none, and an answer that is no sign-in.
        record(await renderCallbackError('nonce=n', { '/exchange': { status: 502 } }));
        record(await renderCallbackError('token=t', { '/magic-link/verify': { status: 500 } }));
        record(await renderCallbackError('nonce=n', { '/exchange': { status: 200, body: { status: 'ok' } } }));

        // <authstack-sign-in>, with the passkey sign-in it draws
        stubFetch();
        const signIn = await renderSignIn();
        record(signIn);
        (signIn as unknown as { _loadingProvider: string })._loadingProvider = 'google';
        await elementUpdated(signIn);
        record(signIn);
        record(await sendMagicLink({ status: 200 }));
        record(await sendMagicLink({ status: 400, body: { error: 'invalid_email', message: 'x' } }));
        record(await sendMagicLink({ status: 429, body: { error: 'rate_limited', message: 'x' } }));
        record(await sendMagicLink({ status: 500, body: { error: 'server_error', message: 'x' } }));

        // <authstack-passkey-sign-in>
        record(await askForPasskeyCode());
        for (const code of PASSKEY_CODES)
        {
            record(await askForPasskeyCode({ status: 400, body: { error: code, message: 'x' } }));
        }
        record(await askForPasskeyCode({ status: 400, body: { error: 'a_code_a_newer_backend_added', message: 'x' } }));

        // <authstack-register>
        record(await openRegisterPage());
        stubFetchRejecting('not an Error');
        const registering = await openRegisterPage();
        registering.querySelector<HTMLFormElement>('form')!.requestSubmit();
        await waitUntil(() => registering.querySelector('.authstack-register__error'));
        record(registering);
        sessionStorage.clear();
        stubFetchHanging();
        setFragment('state=pending-secret');
        record(await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`));
        stubFetchRejecting('not an Error');
        setFragment('state=pending-secret');
        const expired = await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);
        await waitUntil(() => expired.querySelector('.authstack-register--error'));
        record(expired);
        // The auth manager's errors on this page: the state could not be read, and the registration was refused with no message.
        record(await renderRegisterError({ '/exchange': { status: 502 } }));
        stubFetch({ '/register': { status: 502 } });
        const refused = await openRegisterPage();
        refused.querySelector<HTMLFormElement>('form')!.requestSubmit();
        await waitUntil(() => refused.querySelector('.authstack-register__error'));
        record(refused);
        sessionStorage.clear();
        // The two the auth manager words, for a state that is no registration and one whose email is gone.
        stubFetch({ '/exchange': { status: 200, body: { status: 'ok', accessToken: 'at' } } });
        setFragment('state=pending-secret');
        const notFound = await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);
        await waitUntil(() => notFound.querySelector('.authstack-register--error'));
        record(notFound);
        stubFetch({ '/exchange': { status: 200, body: { status: 'registration_required' } } });
        setFragment('state=pending-secret');
        const refreshed = await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);
        await waitUntil(() => refreshed.querySelector('.authstack-register--error'));
        record(refreshed);
        restoreUrl();

        // <authstack-passkey-register>
        stubFetch();
        const adding = await fixture<AuthStackPasskeyRegister>(html`<authstack-passkey-register></authstack-passkey-register>`);
        await elementUpdated(adding);
        record(adding);
        authManager.registerPasskey = async () => ({ credentialId: 'c', name: '', createdAt: '', lastUsedAt: '' }) as never;
        adding.querySelector<HTMLButtonElement>('button')!.click();
        await waitUntil(() => adding.querySelector('.authstack-passkey-register__added'));
        record(adding);
        delete (authManager as unknown as Record<string, unknown>).registerPasskey;

        // <authstack-device-manager>
        await recordDeviceManager(record);

        // <authstack-admin-open>
        const admin = await fixture<AuthStackAdminOpen>(html`<authstack-admin-open></authstack-admin-open>`);
        await elementUpdated(admin);
        record(admin);
    });

    after(() =>
    {
        window.fetch = realFetch;
        PublicKeyCredential.isConditionalMediationAvailable = realAvailable;
        sessionStorage.clear();
        restoreUrl();
    });

    for (const key of KEYS)
    {
        it(`${key} is on a screen`, () =>
        {
            expect(screens.some(screen => screen.includes(`«${key}»`))).to.equal(true);
        });
    }

    it('leaves no English of the library on any screen', () =>
    {
        // A text with a placeholder is skipped: the marker replaced all of it, and a part of it is no sentence.
        const english = KEYS.map(key => DEFAULT_MESSAGES[key]).filter(text => !text.includes('{'));
        const everything = screens.join('\n');

        const left = english.filter(text => everything.includes(text));
        expect(left).to.deep.equal([]);
    });
});

// Draws the device manager in each of its states, with a backend that answers from a list.
async function recordDeviceManager(record: (el: Element) => void): Promise<void>
{
    let devices = [
        { credentialId: 'cred-a', name: 'Work laptop', createdAt: '2026-10-01T00:00:00Z', lastUsedAt: '2026-10-05T00:00:00Z' },
        { credentialId: 'cred-b', name: '', createdAt: '2026-10-02T00:00:00Z', lastUsedAt: '2026-10-02T00:00:00Z' },
    ];
    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    {
        const path = String(input).replace(BASE, '');
        const method = init?.method ?? 'GET';
        if (path === '/refresh') return Response.json({}, { status: 401 });

        const id = decodeURIComponent(path.split('/').pop()!);
        if (method === 'GET') return Response.json({ devices });
        if (method === 'PATCH')
        {
            const device = devices.find(d => d.credentialId === id)!;
            device.name = JSON.parse(init!.body as string).name;
            return Response.json(device);
        }
        devices = devices.filter(d => d.credentialId !== id);
        return new Response(null, { status: 204 });
    }) as typeof window.fetch;
    authManager.setTokens({ accessToken: 'at-1' });

    const el = await fixture<AuthStackDeviceManager>(html`<authstack-device-manager></authstack-device-manager>`);
    record(el);                                                                  // loading
    await waitUntil(() => el.querySelector('.authstack-device-manager__list'));
    record(el);                                                                  // the list

    const press = (action: string): void => el.querySelector<HTMLButtonElement>(`button[data-action="${action}"]`)!.click();

    press('rename');
    await waitUntil(() => el.querySelector('[data-action="draft"]'));
    record(el);                                                                  // renaming
    press('save');
    await waitUntil(() => el.querySelector('.authstack-device-manager__status')?.textContent);
    record(el);                                                                  // renamed

    press('remove');
    await waitUntil(() => el.querySelector('.authstack-device-manager__confirm'));
    record(el);                                                                  // asking to confirm
    press('confirm');
    await waitUntil(() => el.querySelector('.authstack-device-manager__status')?.textContent?.includes('«device_manager.removed»'));
    record(el);                                                                  // removed

    devices = [];
    document.dispatchEvent(new CustomEvent('authstack-passkey-added'));
    await waitUntil(() => el.querySelector('.authstack-device-manager__empty'));
    record(el);                                                                  // no passkeys
}

// ── A key replaces its text ───────────────────────────────────────────────────

describe('a failure code in messages', () =>
{
    afterEach(restoreUrl);

    it('replaces the wording of the callback screen for that code and no other', async () =>
    {
        configureApp({ link_expired: 'Dieser Anmeldelink ist abgelaufen.' });

        const expired = await renderCallback({ error: 'link_expired' });
        expect(textOf(expired.querySelector('.authstack-callback__message'))).to.equal('Dieser Anmeldelink ist abgelaufen.');

        restoreUrl();
        const used = await renderCallback({ error: 'state_replayed' });
        expect(textOf(used.querySelector('.authstack-callback__message'))).to.equal('This sign-in link has already been used. Please start again.');
    });

    for (const code of CALLBACK_CODES)
    {
        it(`replaces the callback's wording for ${code}`, async () =>
        {
            configureApp({ [code]: `Mein Text für ${code}` });

            const el = await renderCallback({ error: code, provider: 'github' });

            expect(textOf(el.querySelector('.authstack-callback__message'))).to.equal(`Mein Text für ${code}`);
        });
    }

    it('replaces the wording for a magic link the backend refused', async () =>
    {
        configureApp({ link_expired: 'Dieser Anmeldelink ist abgelaufen.' });
        stubFetch({ '/magic-link/verify': { status: 404, body: { error: 'link_expired', message: 'x' } } });
        setFragment('token=link-secret');

        const el = await fixture<AuthStackCallback>(html`<authstack-callback></authstack-callback>`);
        await waitUntil(() => el.querySelector('.authstack-callback__message'));

        expect(textOf(el.querySelector('.authstack-callback__message'))).to.equal('Dieser Anmeldelink ist abgelaufen.');
    });

    it('replaces the neutral wording for a code this version does not know', async () =>
    {
        configureApp({ 'callback.failed': 'Etwas ist schiefgelaufen.' });

        const el = await renderCallback({ error: 'a_code_a_newer_backend_added' });

        expect(textOf(el.querySelector('.authstack-callback__message'))).to.equal('Etwas ist schiefgelaufen.');
    });

    for (const code of PASSKEY_CODES)
    {
        it(`replaces the passkey step's wording for ${code}`, async () =>
        {
            configureApp({ [code]: `Mein Text für ${code}` });

            const el = await askForPasskeyCode({ status: 400, body: { error: code, message: 'x' } });

            expect(textOf(el.querySelector('.authstack-passkey__error'))).to.equal(`Mein Text für ${code}`);
        });
    }

    it('replaces the passkey step\'s neutral wording for a code it does not know', async () =>
    {
        configureApp({ 'passkey.failed': 'Etwas ist schiefgelaufen.' });

        const el = await askForPasskeyCode({ status: 400, body: { error: 'a_code_a_newer_backend_added', message: 'x' } });

        expect(textOf(el.querySelector('.authstack-passkey__error'))).to.equal('Etwas ist schiefgelaufen.');
    });

    it('gives user_locked one wording on the callback screen and in the passkey step', async () =>
    {
        configureApp({ user_locked: 'Dieses Konto ist gesperrt.' });

        const callback = await renderCallback({ error: 'user_locked' });
        const passkey = await askForPasskeyCode({ status: 403, body: { error: 'user_locked', message: 'x' } });

        expect(textOf(callback.querySelector('.authstack-callback__message'))).to.equal('Dieses Konto ist gesperrt.');
        expect(textOf(passkey.querySelector('.authstack-passkey__error'))).to.equal('Dieses Konto ist gesperrt.');
    });

    it('gives invalid_email one wording in the magic-link form and in the passkey step', async () =>
    {
        configureApp({ invalid_email: 'Bitte eine gültige E-Mail-Adresse eingeben.' });

        const link = await sendMagicLink({ status: 400, body: { error: 'invalid_email', message: 'x' } });
        const passkey = await askForPasskeyCode({ status: 400, body: { error: 'invalid_email', message: 'x' } });

        expect(textOf(link.querySelector('.authstack-sign-in__ml-error'))).to.equal('Bitte eine gültige E-Mail-Adresse eingeben.');
        expect(textOf(passkey.querySelector('.authstack-passkey__error'))).to.equal('Bitte eine gültige E-Mail-Adresse eingeben.');
    });

    it('words the magic link\'s send limit apart from the passkey\'s, which the same code names', async () =>
    {
        configureApp({ rate_limited: 'Zu viele Codes.' });

        const link = await sendMagicLink({ status: 429, body: { error: 'rate_limited', message: 'x' } });
        expect(textOf(link.querySelector('.authstack-sign-in__ml-error'))).to.equal('Too many sign-in links for this address. Try again later.');

        configureApp({ 'magic_link.rate_limited': 'Zu viele Links.' });
        const again = await sendMagicLink({ status: 429, body: { error: 'rate_limited', message: 'x' } });
        const passkey = await askForPasskeyCode({ status: 429, body: { error: 'rate_limited', message: 'x' } });

        expect(textOf(again.querySelector('.authstack-sign-in__ml-error'))).to.equal('Zu viele Links.');
        expect(textOf(passkey.querySelector('.authstack-passkey__error'))).to.equal('Too many codes for this address. Try again later.');
    });
});

describe('a key of a component\'s own text in messages', () =>
{
    it('replaces the text of <authstack-callback>', async () =>
    {
        configureApp({ 'callback.back': 'Zurück zur Anmeldung', 'callback.pending': 'Anmeldung läuft…', 'callback.no_token': 'Kein Anmeldelink gefunden.' });

        const failed = await renderCallback({ error: 'csrf_invalid' });
        expect(textOf(failed.querySelector('.authstack-callback__back'))).to.equal('Zurück zur Anmeldung');
        restoreUrl();

        const empty = await renderCallback();
        expect(textOf(empty.querySelector('.authstack-callback--error'))).to.equal('Kein Anmeldelink gefunden.');

        stubFetchHanging();
        setFragment('nonce=n');
        const pending = await renderCallback();
        expect(textOf(pending.querySelector('.authstack-callback--pending'))).to.equal('Anmeldung läuft…');
        restoreUrl();
    });

    it('puts the provider\'s name into the retry button where the translation says', async () =>
    {
        configureApp({ 'callback.try_again': 'Noch einmal mit {provider}' });

        const el = await renderCallback({ error: 'email_unverified_action_required', provider: 'github' });

        expect(textOf(el.querySelector('.authstack-callback__provider--retry'))).to.equal('Noch einmal mit Continue with GitHub');
    });

    it('replaces the text of <authstack-sign-in>', async () =>
    {
        configureApp({
            'magic_link.label': 'E-Mail',
            'magic_link.placeholder': 'du@beispiel.de',
            'magic_link.submit': 'Link senden',
            'magic_link.sent_title': 'Posteingang prüfen',
            'magic_link.send_again': 'Erneut senden',
        });

        const el = await sendMagicLink({ status: 200 });
        expect(textOf(el.querySelector('.authstack-sign-in__ml-sent-title'))).to.equal('Posteingang prüfen');
        expect(textOf(el.querySelector('.authstack-sign-in__ml-retry'))).to.equal('Erneut senden');

        el.querySelector<HTMLButtonElement>('.authstack-sign-in__ml-retry')!.click();
        await waitUntil(() => el.querySelector('form.authstack-sign-in__ml'));
        expect(textOf(el.querySelector('.authstack-sign-in__ml-label'))).to.equal('E-Mail');
        expect(el.querySelector('.authstack-sign-in__ml-input')!.getAttribute('placeholder')).to.equal('du@beispiel.de');
        expect(textOf(el.querySelector('.authstack-sign-in__ml-submit'))).to.equal('Link senden');
    });

    it('puts the address into the "link sent" line where the translation says, in bold', async () =>
    {
        configureApp({ 'magic_link.sent_body': 'Wir haben {email} einen Anmeldelink geschickt.' });

        const el = await sendMagicLink({ status: 200 });

        const body = el.querySelector('.authstack-sign-in__ml-sent-body')!;
        expect(textOf(body)).to.equal('Wir haben a@example.com einen Anmeldelink geschickt.');
        expect(body.querySelector('strong')?.textContent).to.equal('a@example.com');
    });

    it('can put the address first, or leave it out', async () =>
    {
        configureApp({ 'magic_link.sent_body': '{email}: Link unterwegs.' });
        const first = await sendMagicLink({ status: 200 });
        expect(textOf(first.querySelector('.authstack-sign-in__ml-sent-body'))).to.equal('a@example.com: Link unterwegs.');

        configureApp({ 'magic_link.sent_body': 'Link unterwegs.' });
        const without = await sendMagicLink({ status: 200 });
        expect(textOf(without.querySelector('.authstack-sign-in__ml-sent-body'))).to.equal('Link unterwegs.');
        expect(without.querySelector('.authstack-sign-in__ml-sent-body strong')).to.not.exist;
    });

    it('reads a text as plain text, never as HTML', async () =>
    {
        configureApp({ 'callback.back': '<b>Zurück</b> <img src=x onerror=alert(1)>' });

        const el = await renderCallback({ error: 'csrf_invalid' });

        const back = el.querySelector('.authstack-callback__back')!;
        expect(back.querySelector('b, img')).to.not.exist;
        expect(back.textContent).to.include('<b>Zurück</b>');
    });

    it('replaces the text of <authstack-passkey-sign-in>', async () =>
    {
        configureApp({
            'passkey.sign_in': 'Mit Passkey anmelden',
            'passkey.email_label': 'E-Mail',
            'passkey.email_placeholder': 'du@beispiel.de',
            'passkey.continue': 'Weiter mit E-Mail',
            'passkey.code_label': 'Code',
            'passkey.create': 'Passkey erstellen',
            'passkey.send_new_code': 'Neuen Code senden',
            'passkey.change_email': 'Andere E-Mail',
        });

        const el = await renderPasskeySignIn();
        expect(textOf(el.querySelector('.authstack-passkey__sign-in'))).to.equal('Mit Passkey anmelden');
        expect(textOf(el.querySelector('.authstack-passkey__label'))).to.equal('E-Mail');
        expect(el.querySelector('input[type="email"]')!.getAttribute('placeholder')).to.equal('du@beispiel.de');
        expect(textOf(el.querySelector('.authstack-passkey__submit'))).to.equal('Weiter mit E-Mail');

        const code = await askForPasskeyCode();
        expect(textOf(code.querySelector('.authstack-passkey__label'))).to.equal('Code');
        expect(textOf(code.querySelector('.authstack-passkey__submit'))).to.equal('Passkey erstellen');
        expect(textOf(code.querySelector('.authstack-passkey__actions'))).to.equal('Neuen Code senden Andere E-Mail');
    });

    it('puts the address into the code step\'s line where the translation says, in bold', async () =>
    {
        configureApp({ 'passkey.code_sent': 'Ein Code ging an {email}.' });

        const el = await askForPasskeyCode();

        const sent = el.querySelector('.authstack-passkey__sent')!;
        expect(textOf(sent)).to.equal('Ein Code ging an a@example.com.');
        expect(sent.querySelector('strong')?.textContent).to.equal('a@example.com');
    });

    it('replaces the text of <authstack-register>', async () =>
    {
        configureApp({ 'register.email_label': 'E-Mail', 'register.name_label': 'Anzeigename', 'register.submit': 'Konto erstellen' });

        const el = await openRegisterPage();

        expect(textOf(el.querySelectorAll('.authstack-register__label')[0])).to.equal('E-Mail');
        expect(textOf(el.querySelectorAll('.authstack-register__label')[1])).to.equal('Anzeigename');
        expect(textOf(el.querySelector('.authstack-register__submit'))).to.equal('Konto erstellen');
    });

    it('replaces the auth manager\'s own words on the register page', async () =>
    {
        configureApp({ 'register.not_found': 'Keine Registrierung gefunden.', 'register.refreshed': 'Seite neu geladen.', 'register.back': 'Zurück' });

        stubFetch({ '/exchange': { status: 200, body: { status: 'ok', accessToken: 'at' } } });
        setFragment('state=pending-secret');
        const notFound = await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);
        await waitUntil(() => notFound.querySelector('.authstack-register--error'));
        expect(textOf(notFound.querySelector('.authstack-register--error span'))).to.equal('Keine Registrierung gefunden.');
        expect(textOf(notFound.querySelector('.authstack-register__back'))).to.equal('Zurück');

        stubFetch({ '/exchange': { status: 200, body: { status: 'registration_required' } } });
        setFragment('state=pending-secret');
        const refreshed = await fixture<AuthStackRegister>(html`<authstack-register no-redirect></authstack-register>`);
        await waitUntil(() => refreshed.querySelector('.authstack-register--error'));
        expect(textOf(refreshed.querySelector('.authstack-register--error span'))).to.equal('Seite neu geladen.');
    });

    it('replaces the text of <authstack-passkey-register>', async () =>
    {
        configureApp({ 'passkey_register.label': 'Passkey hinzufügen', 'passkey_register.added': 'Passkey hinzugefügt.' });
        const el = await fixture<AuthStackPasskeyRegister>(html`<authstack-passkey-register></authstack-passkey-register>`);
        await elementUpdated(el);
        expect(textOf(el.querySelector('.authstack-passkey-register__btn'))).to.equal('Passkey hinzufügen');

        authManager.registerPasskey = async () => ({}) as never;
        try
        {
            el.querySelector<HTMLButtonElement>('button')!.click();
            await waitUntil(() => el.querySelector('.authstack-passkey-register__added'));
        }
        finally
        {
            delete (authManager as unknown as Record<string, unknown>).registerPasskey;
        }
        expect(textOf(el.querySelector('.authstack-passkey-register__added'))).to.equal('Passkey hinzugefügt.');
    });

    it('replaces the text of <authstack-admin-open>', async () =>
    {
        configureApp({ 'admin_open.label': 'Verwaltung' });

        const el = await fixture<AuthStackAdminOpen>(html`<authstack-admin-open></authstack-admin-open>`);
        await elementUpdated(el);

        expect(textOf(el.shadowRoot!.querySelector('.label'))).to.equal('Verwaltung');
    });

    describe('<authstack-device-manager>', () =>
    {
        let devices: { credentialId: string; name: string; createdAt: string; lastUsedAt: string }[];

        async function renderList(messages: Messages): Promise<AuthStackDeviceManager>
        {
            devices = [
                { credentialId: 'cred-a', name: 'Arbeitslaptop', createdAt: '2026-10-01T00:00:00Z', lastUsedAt: '2026-10-05T00:00:00Z' },
                { credentialId: 'cred-b', name: '', createdAt: '2026-10-02T00:00:00Z', lastUsedAt: '2026-10-02T00:00:00Z' },
            ];
            window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
            {
                const path = String(input).replace(BASE, '');
                const method = init?.method ?? 'GET';
                if (path === '/refresh') return Response.json({}, { status: 401 });

                const id = decodeURIComponent(path.split('/').pop()!);
                if (method === 'GET') return Response.json({ devices });
                if (method === 'PATCH')
                {
                    const device = devices.find(d => d.credentialId === id)!;
                    device.name = JSON.parse(init!.body as string).name;
                    return Response.json(device);
                }
                devices = devices.filter(d => d.credentialId !== id);
                return new Response(null, { status: 204 });
            }) as typeof window.fetch;
            configureApp(messages);
            authManager.setTokens({ accessToken: 'at-1' });

            const el = await fixture<AuthStackDeviceManager>(html`<authstack-device-manager></authstack-device-manager>`);
            await waitUntil(() => el.querySelector('.authstack-device-manager__list'));
            return el;
        }

        it('replaces the list, a row and the name of a passkey that has none', async () =>
        {
            const el = await renderList({
                'device_manager.list_label': 'Deine Passkeys',
                'device_manager.default_name': 'Unbenannt',
                'device_manager.rename': 'Umbenennen',
                'device_manager.rename_label': '{name} umbenennen',
                'device_manager.remove': 'Entfernen',
                'device_manager.remove_label': '{name} entfernen',
            });

            expect(el.querySelector('.authstack-device-manager__list')!.getAttribute('aria-label')).to.equal('Deine Passkeys');
            const rows = [...el.querySelectorAll('.authstack-device-manager__item')];
            expect(textOf(rows[1].querySelector('.authstack-device-manager__name'))).to.equal('Unbenannt');
            expect(textOf(rows[0].querySelector('[data-action="rename"]'))).to.equal('Umbenennen');
            expect(rows[0].querySelector('[data-action="rename"]')!.getAttribute('aria-label')).to.equal('Arbeitslaptop umbenennen');
            expect(textOf(rows[0].querySelector('[data-action="remove"]'))).to.equal('Entfernen');
            expect(rows[1].querySelector('[data-action="remove"]')!.getAttribute('aria-label')).to.equal('Unbenannt entfernen');
        });

        it('puts the dates into a row\'s line where the translation says', async () =>
        {
            const el = await renderList({ 'device_manager.meta': 'Zuletzt benutzt {lastUsed}, hinzugefügt {added}' });

            const meta = textOf(el.querySelector('.authstack-device-manager__meta'));
            expect(meta).to.match(/^Zuletzt benutzt .+, hinzugefügt .+$/);
            expect(meta).to.not.include('{');
        });

        it('replaces the text of renaming and the line that says it was done', async () =>
        {
            const el = await renderList({
                'device_manager.name_label': 'Name',
                'device_manager.name_placeholder': 'Zum Beispiel Arbeitslaptop',
                'device_manager.save': 'Speichern',
                'device_manager.cancel': 'Abbrechen',
                'device_manager.renamed': 'Umbenannt in {name}.',
            });

            el.querySelector<HTMLButtonElement>('button[data-action="rename"]')!.click();
            await waitUntil(() => el.querySelector('[data-action="draft"]'));
            const field = el.querySelector('[data-action="draft"]')!;
            expect(field.getAttribute('aria-label')).to.equal('Name');
            expect(field.getAttribute('placeholder')).to.equal('Zum Beispiel Arbeitslaptop');
            expect(textOf(el.querySelector('[data-action="save"]'))).to.equal('Speichern');
            expect(textOf(el.querySelector('[data-action="cancel"]'))).to.equal('Abbrechen');

            el.querySelector<HTMLButtonElement>('button[data-action="save"]')!.click();
            await waitUntil(() => el.querySelector('.authstack-device-manager__status')?.textContent);
            expect(textOf(el.querySelector('.authstack-device-manager__status'))).to.equal('Umbenannt in Arbeitslaptop.');
        });

        it('replaces the text of removing and the line that says it was done', async () =>
        {
            const el = await renderList({
                'device_manager.confirm_label': 'Entfernen bestätigen',
                'device_manager.confirm_warning': 'Wirklich? Jedes Gerät wird abgemeldet.',
                'device_manager.keep': 'Behalten',
                'device_manager.removed': '{name} entfernt.',
            });

            el.querySelector<HTMLButtonElement>('button[data-action="remove"]')!.click();
            await waitUntil(() => el.querySelector('.authstack-device-manager__confirm'));
            const confirm = el.querySelector('.authstack-device-manager__confirm')!;
            expect(confirm.getAttribute('aria-label')).to.equal('Entfernen bestätigen');
            expect(textOf(confirm.querySelector('.authstack-device-manager__warning'))).to.equal('Wirklich? Jedes Gerät wird abgemeldet.');
            expect(textOf(confirm.querySelector('[data-action="keep"]'))).to.equal('Behalten');

            confirm.querySelector<HTMLButtonElement>('[data-action="confirm"]')!.click();
            await waitUntil(() => el.querySelector('.authstack-device-manager__status')?.textContent);
            expect(textOf(el.querySelector('.authstack-device-manager__status'))).to.equal('Arbeitslaptop entfernt.');
        });

        it('replaces the loading line and the line for no passkeys', async () =>
        {
            configureApp({ 'device_manager.loading': 'Lade …', 'device_manager.empty': 'Noch keine Passkeys.' });
            stubFetchHanging();
            const loading = await fixture<AuthStackDeviceManager>(html`<authstack-device-manager></authstack-device-manager>`);
            expect(textOf(loading.querySelector('.authstack-device-manager__loading'))).to.equal('Lade …');

            stubFetch({ '/passkey/devices': { status: 200, body: { devices: [] } } });
            authManager.setTokens({ accessToken: 'at-1' });
            const empty = await fixture<AuthStackDeviceManager>(html`<authstack-device-manager></authstack-device-manager>`);
            await waitUntil(() => empty.querySelector('.authstack-device-manager__empty'));
            expect(textOf(empty.querySelector('.authstack-device-manager__empty'))).to.equal('Noch keine Passkeys.');
        });
    });
});

// ── The auth manager's errors ─────────────────────────────────────────────────

describe('the errors of the auth manager', () =>
{
    afterEach(restoreUrl);

    const ENGLISH = {
        'server.exchange_failed': 'Exchange failed (502)',
        'server.link_failed': 'Sign-in failed (500)',
        'server.registration_failed': 'Registration failed (502)',
        'server.incomplete': 'The server did not complete the sign-in.',
    } as const;

    it('keep their English, with the status in it, on the callback screen', async () =>
    {
        configureApp();

        const exchange = await renderCallbackError('nonce=n', { '/exchange': { status: 502 } });
        const link = await renderCallbackError('token=t', { '/magic-link/verify': { status: 500 } });
        const incomplete = await renderCallbackError('nonce=n', { '/exchange': { status: 200, body: { status: 'ok' } } });

        expect(textOf(exchange.querySelector('.authstack-callback--error'))).to.equal(ENGLISH['server.exchange_failed']);
        expect(textOf(link.querySelector('.authstack-callback--error'))).to.equal(ENGLISH['server.link_failed']);
        expect(textOf(incomplete.querySelector('.authstack-callback--error'))).to.equal(ENGLISH['server.incomplete']);
    });

    it('keep their English, with the status in it, on the register page', async () =>
    {
        configureApp();

        const state = await renderRegisterError({ '/exchange': { status: 502 } });
        expect(textOf(state.querySelector('.authstack-register--error span'))).to.equal(ENGLISH['server.exchange_failed']);

        stubFetch({ '/register': { status: 502 } });
        const el = await openRegisterPage();
        el.querySelector<HTMLFormElement>('form')!.requestSubmit();
        await waitUntil(() => el.querySelector('.authstack-register__error'));
        expect(textOf(el.querySelector('.authstack-register__error'))).to.equal(ENGLISH['server.registration_failed']);
    });

    it('take the translation, with the status where it puts it', async () =>
    {
        configureApp({
            'server.exchange_failed': 'Status {status}: Austausch fehlgeschlagen',
            'server.link_failed': 'Anmeldung fehlgeschlagen ({status})',
            'server.incomplete': 'Der Server hat die Anmeldung nicht abgeschlossen.',
        });

        const exchange = await renderCallbackError('nonce=n', { '/exchange': { status: 502 } });
        const link = await renderCallbackError('token=t', { '/magic-link/verify': { status: 500 } });
        const incomplete = await renderCallbackError('nonce=n', { '/exchange': { status: 200, body: { status: 'ok' } } });
        const state = await renderRegisterError({ '/exchange': { status: 503 } });

        expect(textOf(exchange.querySelector('.authstack-callback--error'))).to.equal('Status 502: Austausch fehlgeschlagen');
        expect(textOf(link.querySelector('.authstack-callback--error'))).to.equal('Anmeldung fehlgeschlagen (500)');
        expect(textOf(incomplete.querySelector('.authstack-callback--error'))).to.equal('Der Server hat die Anmeldung nicht abgeschlossen.');
        expect(textOf(state.querySelector('.authstack-register--error span'))).to.equal('Status 503: Austausch fehlgeschlagen');
    });

    it('take the translation of a registration the backend refused with no message', async () =>
    {
        configureApp({ 'server.registration_failed': 'Registrierung fehlgeschlagen ({status})' });
        stubFetch({ '/register': { status: 502 } });

        const el = await openRegisterPage();
        el.querySelector<HTMLFormElement>('form')!.requestSubmit();
        await waitUntil(() => el.querySelector('.authstack-register__error'));

        expect(textOf(el.querySelector('.authstack-register__error'))).to.equal('Registrierung fehlgeschlagen (502)');
    });

    it('give way to a message the backend sends, which is shown as the backend worded it', async () =>
    {
        configureApp({ 'server.exchange_failed': 'Austausch fehlgeschlagen ({status})' });

        const el = await renderCallbackError('nonce=n', { '/exchange': { status: 400, body: { error: 'validation_error', message: 'The state is missing.' } } });

        expect(textOf(el.querySelector('.authstack-callback--error'))).to.equal('The state is missing.');
    });
});

// ── What a key does not replace, and what replaces a key ──────────────────────

describe('messages left out', () =>
{
    afterEach(restoreUrl);

    it('keep their English, whichever other keys are given', async () =>
    {
        configureApp({ link_expired: 'Dieser Anmeldelink ist abgelaufen.', 'magic_link.label': 'E-Mail' });

        const callback = await renderCallback({ error: 'token_invalid' });
        expect(textOf(callback.querySelector('.authstack-callback__message'))).to.equal('This sign-in link has expired. Please start again.');
        expect(textOf(callback.querySelector('.authstack-callback__back'))).to.equal('Back to sign in');

        const passkey = await renderPasskeySignIn();
        expect(textOf(passkey.querySelector('.authstack-passkey__sign-in'))).to.equal('Sign in with a passkey');
    });

    it('are the English when configure() gets no messages at all', async () =>
    {
        configureApp();

        const callback = await renderCallback({ error: 'link_expired' });

        expect(textOf(callback.querySelector('.authstack-callback__message'))).to.equal('This sign-in link has expired or was already used. Please request a new one.');
    });

    it('are the English again when configure() runs again without them', async () =>
    {
        configureApp({ link_expired: 'Dieser Anmeldelink ist abgelaufen.' });
        configureApp();

        const callback = await renderCallback({ error: 'link_expired' });

        expect(textOf(callback.querySelector('.authstack-callback__message'))).to.equal('This sign-in link has expired or was already used. Please request a new one.');
    });

    it('fall back for a key given as undefined, as a wording file with a gap gives', async () =>
    {
        configureApp({ link_expired: undefined });

        const callback = await renderCallback({ error: 'link_expired' });

        expect(textOf(callback.querySelector('.authstack-callback__message'))).to.equal('This sign-in link has expired or was already used. Please request a new one.');
    });
});

describe('a label set on an item', () =>
{
    it('wins over its key in messages', async () =>
    {
        configureApp(
            { 'magic_link.label': 'E-Mail', 'magic_link.submit': 'Link senden', 'passkey.sign_in': 'Mit Passkey anmelden', 'passkey.continue': 'Weiter' },
            { signInItems: [{ id: 'magic-link', label: 'Mail address', submitLabel: 'Mail me' }, { id: 'passkey', label: 'Use a passkey' }] },
        );

        const el = await renderSignIn();

        expect(textOf(el.querySelector('.authstack-sign-in__ml-label'))).to.equal('Mail address');
        expect(textOf(el.querySelector('.authstack-sign-in__ml-submit'))).to.equal('Mail me');
        expect(textOf(el.querySelector('.authstack-passkey__sign-in'))).to.equal('Use a passkey');
        // The label this item does not set reads from its key.
        expect(textOf(el.querySelector('.authstack-passkey__submit'))).to.equal('Weiter');
    });

    it('wins over its key on the register page', async () =>
    {
        configureApp(
            { 'register.name_label': 'Anzeigename', 'register.submit': 'Konto erstellen' },
            { registerItems: [{ id: 'name', label: 'Your name' }] },
        );

        const el = await openRegisterPage();

        expect(textOf(el.querySelectorAll('.authstack-register__label')[1])).to.equal('Your name');
        expect(textOf(el.querySelector('.authstack-register__submit'))).to.equal('Konto erstellen');
    });

    it('is the label attribute of a button, which wins over its key too', async () =>
    {
        configureApp({ 'passkey_register.label': 'Passkey hinzufügen', 'admin_open.label': 'Verwaltung' });

        const add = await fixture<AuthStackPasskeyRegister>(html`<authstack-passkey-register label="Add one"></authstack-passkey-register>`);
        const admin = await fixture<AuthStackAdminOpen>(html`<authstack-admin-open label="Admin area"></authstack-admin-open>`);
        await elementUpdated(add);
        await elementUpdated(admin);

        expect(textOf(add.querySelector('.authstack-passkey-register__btn'))).to.equal('Add one');
        expect(textOf(admin.shadowRoot!.querySelector('.label'))).to.equal('Admin area');
    });
});
