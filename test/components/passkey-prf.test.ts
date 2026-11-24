import { fixture, expect, html, waitUntil } from '@open-wc/testing';
import '../../src/components/authstack-sign-in.js';
import '../../src/components/authstack-passkey-sign-in.js';
import '../../src/components/authstack-passkey-register.js';
import type { AuthStackSignIn } from '../../src/components/authstack-sign-in.js';
import type { AuthStackPasskeySignIn } from '../../src/components/authstack-passkey-sign-in.js';
import type { AuthStackPasskeyRegister } from '../../src/components/authstack-passkey-register.js';
import { configure } from '../../src/config.js';
import { authManager } from '../../src/auth-manager.js';
import type { PrfOutputHandler } from '../../src/prf.js';

// The passkey elements' prfOutputHandler, from the click to the call. navigator.credentials is replaced
// whole, so no real WebAuthn prompt opens, and the backend is answered by a stubbed fetch.

const OUTPUT = [9, 8, 7, 6];
const PRF_EXTENSIONS = { prf: { eval: { first: 'AQIDBA' } } };

const CREATION_OPTIONS = {
    rp: { id: 'localhost', name: 'Example' },
    user: { id: 'dXNlci0x', name: 'a@example.com', displayName: 'A' },
    challenge: 'CQkJ',
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    extensions: PRF_EXTENSIONS,
};

const REQUEST_OPTIONS = {
    challenge: 'BQUF',
    rpId: 'localhost',
    allowCredentials: [],
    userVerification: 'required',
    extensions: PRF_EXTENSIONS,
};

function bytes(...values: number[]): ArrayBuffer
{
    return new Uint8Array(values).buffer;
}

function credentialWithOutput(): unknown
{
    return {
        id: 'AQID',
        type: 'public-key',
        rawId: bytes(1, 2, 3),
        response: {
            attestationObject: bytes(4),
            clientDataJSON: bytes(5),
            authenticatorData: bytes(6),
            signature: bytes(7),
            userHandle: null,
            getTransports: () => ['internal'],
        },
        getClientExtensionResults: () => ({ prf: { enabled: true, results: { first: bytes(...OUTPUT) } } }),
    };
}

describe('passkey PRF output', () =>
{
    const realFetch = window.fetch;
    const realAvailable = PublicKeyCredential.isConditionalMediationAvailable;
    let received: { output: number[]; credentialId: string } | undefined;

    const prfOutputHandler: PrfOutputHandler = (output, credentialId) =>
    {
        received = { output: [...output], credentialId };
    };

    function stubBackend(answers: Record<string, { status: number; body?: unknown }>): void
    {
        window.fetch = (async (input: RequestInfo | URL) =>
        {
            const path = String(input).replace('https://api.example.com/authstack', '');
            const answer = answers[path] ?? { status: 200, body: {} };
            return new Response(answer.status === 204 ? null : JSON.stringify(answer.body ?? {}), {
                status: answer.status,
                headers: { 'Content-Type': 'application/json' },
            });
        }) as typeof window.fetch;
    }

    function stubCredentials(): void
    {
        Object.defineProperty(navigator, 'credentials', {
            configurable: true,
            value: {
                create: async () => credentialWithOutput(),
                get: async () => credentialWithOutput(),
            },
        });
    }

    function configureApp(passkey: { id: 'passkey'; prfOutputHandler?: PrfOutputHandler }): void
    {
        configure({
            baseUrl: 'https://api.example.com/authstack',
            mode: 'spa',
            redirects: { signedIn: '/dashboard', register: '/register', registered: '/dashboard' },
            signInItems: [passkey],
        });
        authManager.clearAuth();
    }

    beforeEach(() =>
    {
        received = undefined;
        // None of these tests is about the autofill, and its background request could still be
        // settling when the next test starts. passkey-autofill.test.ts covers it.
        PublicKeyCredential.isConditionalMediationAvailable = async () => false;
        stubCredentials();
    });

    afterEach(() =>
    {
        window.fetch = realFetch;
        PublicKeyCredential.isConditionalMediationAvailable = realAvailable;
        Reflect.deleteProperty(navigator, 'credentials');
    });

    it('gives the output to the property set on <authstack-passkey-sign-in>', async () =>
    {
        configureApp({ id: 'passkey' });
        stubBackend({
            '/passkey/login/begin': { status: 200, body: { challengeId: 'ch', options: REQUEST_OPTIONS } },
            '/passkey/login/complete': { status: 200, body: { accessToken: 'at' } },
        });
        const el = await fixture<AuthStackPasskeySignIn>(
            html`<authstack-passkey-sign-in no-redirect .prfOutputHandler=${prfOutputHandler}></authstack-passkey-sign-in>`);

        el.querySelector<HTMLButtonElement>('.authstack-passkey__sign-in')!.click();
        await waitUntil(() => received);

        expect(received).to.deep.equal({ output: OUTPUT, credentialId: 'AQID' });
        expect(authManager.isAuthenticated).to.equal(true);
    });

    it('gives the output to the handler on the passkey item in signInItems', async () =>
    {
        configureApp({ id: 'passkey', prfOutputHandler });
        stubBackend({
            '/passkey/login/begin': { status: 200, body: { challengeId: 'ch', options: REQUEST_OPTIONS } },
            '/passkey/login/complete': { status: 200, body: { accessToken: 'at' } },
        });
        const el = await fixture<AuthStackSignIn>(html`<authstack-sign-in no-redirect></authstack-sign-in>`);
        await waitUntil(() => el.querySelector('authstack-passkey-sign-in .authstack-passkey__sign-in'));

        el.querySelector<HTMLButtonElement>('authstack-passkey-sign-in .authstack-passkey__sign-in')!.click();
        await waitUntil(() => received);

        expect(received).to.deep.equal({ output: OUTPUT, credentialId: 'AQID' });
    });

    it('gives the output of a passkey added to the signed-in account to <authstack-passkey-register>', async () =>
    {
        configureApp({ id: 'passkey' });
        stubBackend({
            '/passkey/register/begin': { status: 200, body: { challengeId: 'ch', options: CREATION_OPTIONS } },
            '/passkey/register/complete': { status: 204 },
        });
        const el = await fixture<AuthStackPasskeyRegister>(
            html`<authstack-passkey-register .prfOutputHandler=${prfOutputHandler}></authstack-passkey-register>`);

        el.querySelector<HTMLButtonElement>('.authstack-passkey-register__btn')!.click();
        await waitUntil(() => received);

        expect(received).to.deep.equal({ output: OUTPUT, credentialId: 'AQID' });
    });

    it('signs in without a call when the backend did not ask for PRF', async () =>
    {
        configureApp({ id: 'passkey' });
        stubBackend({
            '/passkey/login/begin': { status: 200, body: { challengeId: 'ch', options: { ...REQUEST_OPTIONS, extensions: undefined } } },
            '/passkey/login/complete': { status: 200, body: { accessToken: 'at' } },
        });
        const el = await fixture<AuthStackPasskeySignIn>(
            html`<authstack-passkey-sign-in no-redirect .prfOutputHandler=${prfOutputHandler}></authstack-passkey-sign-in>`);

        el.querySelector<HTMLButtonElement>('.authstack-passkey__sign-in')!.click();
        await waitUntil(() => authManager.isAuthenticated);

        expect(received).to.equal(undefined);
    });
});
