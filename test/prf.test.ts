import { describe, it, expect, afterEach, vi } from 'vitest';
import { PasskeyError } from '../src/auth-manager.js';
import { createPrfCredential, getPrfOutput, prfSupported } from '../src/prf.js';
import { bytesToBase64Url } from '../src/webauthn.js';

const SALT = new Uint8Array([1, 2, 3, 4]);
const OTHER_SALT = new Uint8Array([9, 9, 9, 9]);
const USER = { id: 'user-1', name: 'a@example.com (unlock)', displayName: 'A (unlock)' };
const CREDENTIAL_ID = bytesToBase64Url(new Uint8Array([1, 2, 3]));

function bytes(...values: number[]): ArrayBuffer
{
    return new Uint8Array(values).buffer;
}

function credential(prf: unknown)
{
    return {
        id: CREDENTIAL_ID,
        rawId: bytes(1, 2, 3),
        type: 'public-key',
        response: {},
        getClientExtensionResults: () => prf === undefined ? {} : { prf },
    };
}

type CreateOptions = { publicKey: PublicKeyCredentialCreationOptions };
type GetOptions = { publicKey: PublicKeyCredentialRequestOptions };

function stubBrowser(
    credentials: { create?: (o: CreateOptions) => Promise<unknown>; get?: (o: GetOptions) => Promise<unknown> } = {},
    statics: Record<string, unknown> = {},
)
{
    vi.stubGlobal('PublicKeyCredential', Object.assign(function PublicKeyCredential() {}, statics));
    Object.defineProperty(navigator, 'credentials', {
        configurable: true,
        value: {
            create: vi.fn(credentials.create ?? (async () => credential({ enabled: true, results: { first: bytes(7, 7) } }))),
            get: vi.fn(credentials.get ?? (async () => credential({ results: { first: bytes(8, 8) } }))),
        },
    });
    return navigator.credentials as unknown as { create: ReturnType<typeof vi.fn>; get: ReturnType<typeof vi.fn> };
}

async function failureOf(call: Promise<unknown>): Promise<PasskeyError>
{
    try
    {
        await call;
    }
    catch (err)
    {
        return err as PasskeyError;
    }
    throw new Error('The call did not throw.');
}

afterEach(() =>
{
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

// ── prfSupported ──────────────────────────────────────────────────────────────

describe('prfSupported', () =>
{
    it('is false in a browser without passkeys', async () =>
    {
        vi.stubGlobal('PublicKeyCredential', undefined);

        expect(await prfSupported()).toBe(false);
    });

    it('follows the browser\'s own report of the PRF extension', async () =>
    {
        const platform = vi.fn(async () => true);
        stubBrowser({}, { getClientCapabilities: async () => ({ 'extension:prf': true }), isUserVerifyingPlatformAuthenticatorAvailable: platform });
        expect(await prfSupported()).toBe(true);

        stubBrowser({}, { getClientCapabilities: async () => ({ 'extension:prf': false }), isUserVerifyingPlatformAuthenticatorAvailable: platform });
        expect(await prfSupported()).toBe(false);
        expect(platform).not.toHaveBeenCalled();
    });

    it('falls back to a platform authenticator when the browser does not report PRF', async () =>
    {
        stubBrowser({}, { getClientCapabilities: async () => ({}), isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
        expect(await prfSupported()).toBe(true);

        stubBrowser({}, { isUserVerifyingPlatformAuthenticatorAvailable: async () => false });
        expect(await prfSupported()).toBe(false);
    });

    it('is false when the browser cannot answer', async () =>
    {
        stubBrowser({}, { getClientCapabilities: async () => { throw new Error('blocked'); } });

        expect(await prfSupported()).toBe(false);
    });

    it('prompts for nothing', async () =>
    {
        const credentials = stubBrowser({}, { getClientCapabilities: async () => ({ 'extension:prf': true }) });

        await prfSupported();

        expect(credentials.create).not.toHaveBeenCalled();
        expect(credentials.get).not.toHaveBeenCalled();
    });
});

// ── createPrfCredential ───────────────────────────────────────────────────────

describe('createPrfCredential', () =>
{
    it('asks for a user-verified platform passkey with PRF on the salt, and returns its ID and output', async () =>
    {
        const credentials = stubBrowser();

        const created = await createPrfCredential(SALT, USER);

        const { publicKey } = credentials.create.mock.calls[0][0] as CreateOptions;
        expect(publicKey.authenticatorSelection).toMatchObject({ authenticatorAttachment: 'platform', userVerification: 'required' });
        expect(publicKey.extensions?.prf?.eval?.first).toBe(SALT);
        expect(new TextDecoder().decode(publicKey.user.id as ArrayBuffer)).toBe('user-1');
        expect(publicKey.user.name).toBe('a@example.com (unlock)');
        expect(created.credentialId).toBe(CREDENTIAL_ID);
        expect([...created.output]).toEqual([7, 7]);
        expect(credentials.get).not.toHaveBeenCalled();
    });

    it('leaves the RP ID to the page unless one is given', async () =>
    {
        const credentials = stubBrowser();

        await createPrfCredential(SALT, USER);
        await createPrfCredential(SALT, USER, { rpId: 'example.com' });

        expect((credentials.create.mock.calls[0][0] as CreateOptions).publicKey.rp.id).toBeUndefined();
        expect((credentials.create.mock.calls[1][0] as CreateOptions).publicKey.rp.id).toBe('example.com');
    });

    it('runs one follow-up get when the authenticator only says PRF is enabled', async () =>
    {
        const credentials = stubBrowser({ create: async () => credential({ enabled: true }) });

        const created = await createPrfCredential(SALT, USER, { rpId: 'example.com' });

        expect(credentials.get).toHaveBeenCalledTimes(1);
        const { publicKey } = credentials.get.mock.calls[0][0] as GetOptions;
        expect(publicKey.allowCredentials).toHaveLength(1);
        expect([...new Uint8Array(publicKey.allowCredentials![0].id as ArrayBuffer)]).toEqual([1, 2, 3]);
        expect(publicKey.extensions?.prf?.eval?.first).toBe(SALT);
        expect(publicKey.rpId).toBe('example.com');
        expect(created.credentialId).toBe(CREDENTIAL_ID);
        expect([...created.output]).toEqual([8, 8]);
    });

    it('throws prf_unavailable when PRF is not enabled, without a second prompt', async () =>
    {
        const credentials = stubBrowser({ create: async () => credential({ enabled: false }) });

        const failure = await failureOf(createPrfCredential(SALT, USER));

        expect(failure).toBeInstanceOf(PasskeyError);
        expect(failure.code).toBe('prf_unavailable');
        expect(credentials.get).not.toHaveBeenCalled();
    });

    it('throws prf_unavailable when the browser returns no PRF result at all', async () =>
    {
        stubBrowser({ create: async () => credential(undefined) });

        expect((await failureOf(createPrfCredential(SALT, USER))).code).toBe('prf_unavailable');
    });

    it('throws prf_unavailable when the follow-up get gives no output', async () =>
    {
        stubBrowser({ create: async () => credential({ enabled: true }), get: async () => credential({}) });

        expect((await failureOf(createPrfCredential(SALT, USER))).code).toBe('prf_unavailable');
    });

    it('throws cancelled when the person dismisses the prompt', async () =>
    {
        stubBrowser({ create: async () => { throw new DOMException('dismissed', 'NotAllowedError'); } });

        expect((await failureOf(createPrfCredential(SALT, USER))).code).toBe('cancelled');
    });

    it('throws not_supported before any prompt in a browser without passkeys', async () =>
    {
        const credentials = stubBrowser();
        vi.stubGlobal('PublicKeyCredential', undefined);

        expect((await failureOf(createPrfCredential(SALT, USER))).code).toBe('not_supported');
        expect(credentials.create).not.toHaveBeenCalled();
    });

    it('returns an output the app can change without touching the browser\'s buffer', async () =>
    {
        const buffer = bytes(5, 5);
        stubBrowser({ create: async () => credential({ enabled: true, results: { first: buffer } }) });

        const created = await createPrfCredential(SALT, USER);
        created.output[0] = 0;

        expect([...new Uint8Array(buffer)]).toEqual([5, 5]);
    });
});

// ── getPrfOutput ──────────────────────────────────────────────────────────────

describe('getPrfOutput', () =>
{
    it('asks only for the given passkey, user-verified, with PRF on the salt', async () =>
    {
        const credentials = stubBrowser();

        const output = await getPrfOutput(CREDENTIAL_ID, OTHER_SALT);

        const { publicKey } = credentials.get.mock.calls[0][0] as GetOptions;
        expect(publicKey.allowCredentials).toHaveLength(1);
        expect([...new Uint8Array(publicKey.allowCredentials![0].id as ArrayBuffer)]).toEqual([1, 2, 3]);
        expect(publicKey.userVerification).toBe('required');
        expect(publicKey.extensions?.prf?.eval?.first).toBe(OTHER_SALT);
        expect(publicKey.rpId).toBeUndefined();
        expect([...output]).toEqual([8, 8]);
    });

    it('passes the RP ID it is given', async () =>
    {
        const credentials = stubBrowser();

        await getPrfOutput(CREDENTIAL_ID, SALT, { rpId: 'example.com' });

        expect((credentials.get.mock.calls[0][0] as GetOptions).publicKey.rpId).toBe('example.com');
    });

    it('throws prf_unavailable when the authenticator gives no output', async () =>
    {
        stubBrowser({ get: async () => credential({}) });

        expect((await failureOf(getPrfOutput(CREDENTIAL_ID, SALT))).code).toBe('prf_unavailable');
    });

    it('throws cancelled when the passkey is gone or the prompt is dismissed', async () =>
    {
        stubBrowser({ get: async () => { throw new DOMException('no such passkey', 'NotAllowedError'); } });

        expect((await failureOf(getPrfOutput(CREDENTIAL_ID, SALT))).code).toBe('cancelled');
    });

    it('throws not_supported before any prompt in a browser without passkeys', async () =>
    {
        const credentials = stubBrowser();
        vi.stubGlobal('PublicKeyCredential', undefined);

        expect((await failureOf(getPrfOutput(CREDENTIAL_ID, SALT))).code).toBe('not_supported');
        expect(credentials.get).not.toHaveBeenCalled();
    });
});

// ── What stays with the app ───────────────────────────────────────────────────

describe('the PRF helper', () =>
{
    it('sends nothing to a server and stores nothing in the browser', async () =>
    {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        stubBrowser();
        localStorage.clear();
        sessionStorage.clear();

        const created = await createPrfCredential(SALT, USER);
        await getPrfOutput(created.credentialId, SALT);

        expect(fetchMock).not.toHaveBeenCalled();
        expect(localStorage.length).toBe(0);
        expect(sessionStorage.length).toBe(0);
    });
});
