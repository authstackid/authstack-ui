import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AuthManager, PasskeyError } from '../src/auth-manager.js';
import { BrowserPasskeyError } from '../src/ceremony.js';
import { base64UrlToBytes, bytesToBase64Url, toCreationOptions, toRequestOptions } from '../src/webauthn.js';

const BASE = 'https://api.example.com/authstack';

function bytes(...values: number[]): ArrayBuffer
{
    return new Uint8Array(values).buffer;
}

function jsonResponse(body: unknown, status = 200): Response
{
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: new Headers(),
        json: async () => body,
    } as Response;
}

const CREATION_OPTIONS = {
    rp: { id: 'example.com', name: 'Example' },
    user: { id: bytesToBase64Url(new TextEncoder().encode('user-1')), name: 'a@example.com', displayName: 'A' },
    challenge: bytesToBase64Url(new Uint8Array([9, 9, 9])),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    timeout: 300000,
    attestation: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    excludeCredentials: [{ type: 'public-key', id: bytesToBase64Url(new Uint8Array([7, 7])) }],
};

const REQUEST_OPTIONS = {
    challenge: bytesToBase64Url(new Uint8Array([5, 5, 5])),
    timeout: 300000,
    rpId: 'example.com',
    allowCredentials: [],
    userVerification: 'required',
};

const CREATED = {
    id: 'AQID',
    rawId: bytes(1, 2, 3),
    type: 'public-key',
    response: { attestationObject: bytes(4), clientDataJSON: bytes(5), getTransports: () => ['internal'] },
    getClientExtensionResults: () => ({}),
};

const ASSERTED = {
    id: 'AQID',
    rawId: bytes(1, 2, 3),
    type: 'public-key',
    response: { authenticatorData: bytes(6), clientDataJSON: bytes(7), signature: bytes(8), userHandle: bytes(9) },
    getClientExtensionResults: () => ({}),
};

// What a backend with EnablePrf adds to both options: the app's salt, base64url.
const SALT = new Uint8Array([1, 2, 3, 4]);
const PRF_EXTENSIONS = { prf: { eval: { first: bytesToBase64Url(SALT) } } };
const PRF_CREATION_OPTIONS = { ...CREATION_OPTIONS, extensions: PRF_EXTENSIONS };
const PRF_REQUEST_OPTIONS = { ...REQUEST_OPTIONS, extensions: PRF_EXTENSIONS };

function withPrf<T extends object>(credential: T, prf: { enabled?: boolean; results?: { first: ArrayBuffer } }): T
{
    return { ...credential, getClientExtensionResults: () => ({ prf }) };
}

// `signals` are the WebAuthn signal API's functions on PublicKeyCredential; a browser without them has none.
function stubBrowser(
    credentials: { create?: () => Promise<unknown>; get?: (o: unknown) => Promise<unknown> },
    signals: Record<string, unknown> = {},
)
{
    vi.stubGlobal('PublicKeyCredential', Object.assign(function PublicKeyCredential() {}, signals));
    Object.defineProperty(navigator, 'credentials', {
        configurable: true,
        value: { create: vi.fn(credentials.create ?? (async () => CREATED)), get: vi.fn(credentials.get ?? (async () => ASSERTED)) },
    });
    return navigator.credentials as unknown as { create: ReturnType<typeof vi.fn>; get: ReturnType<typeof vi.fn> };
}

function makeManager(): AuthManager
{
    const manager = new AuthManager();
    manager.configure(BASE);
    return manager;
}

function bodyOf(fetchMock: ReturnType<typeof vi.fn>, call: number): Record<string, unknown>
{
    return JSON.parse((fetchMock.mock.calls[call][1] as RequestInit).body as string);
}

afterEach(() =>
{
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

// ── Encoding ──────────────────────────────────────────────────────────────────

describe('base64url', () =>
{
    it('round-trips bytes that need padding and the URL-safe characters', () =>
    {
        const original = new Uint8Array([0xfb, 0xff, 0xbf, 0x00, 0x01]);

        const encoded = bytesToBase64Url(original);

        expect(encoded).not.toMatch(/[+/=]/);
        expect([...base64UrlToBytes(encoded)]).toEqual([...original]);
    });
});

describe('toCreationOptions', () =>
{
    it('decodes the challenge, the user id and the excluded credential ids', () =>
    {
        const options = toCreationOptions(CREATION_OPTIONS as never);

        expect([...new Uint8Array(options.challenge as ArrayBuffer)]).toEqual([9, 9, 9]);
        expect(new TextDecoder().decode(options.user.id as ArrayBuffer)).toBe('user-1');
        expect([...new Uint8Array(options.excludeCredentials![0].id as ArrayBuffer)]).toEqual([7, 7]);
        expect(options.authenticatorSelection?.residentKey).toBe('required');
    });

    it('decodes the PRF salt, and asks for no extension when the backend did not', () =>
    {
        const withPrf = toCreationOptions(PRF_CREATION_OPTIONS as never);
        const without = toCreationOptions(CREATION_OPTIONS as never);

        expect([...new Uint8Array(withPrf.extensions!.prf!.eval!.first as ArrayBuffer)]).toEqual([...SALT]);
        expect(without.extensions).toBeUndefined();
    });
});

describe('toRequestOptions', () =>
{
    it('decodes the challenge and keeps the RP ID and user verification', () =>
    {
        const options = toRequestOptions(REQUEST_OPTIONS as never);

        expect([...new Uint8Array(options.challenge as ArrayBuffer)]).toEqual([5, 5, 5]);
        expect(options.rpId).toBe('example.com');
        expect(options.userVerification).toBe('required');
        expect(options.allowCredentials).toEqual([]);
    });

    it('decodes the PRF salt, and asks for no extension when the backend did not', () =>
    {
        const withPrf = toRequestOptions(PRF_REQUEST_OPTIONS as never);
        const without = toRequestOptions(REQUEST_OPTIONS as never);

        expect([...new Uint8Array(withPrf.extensions!.prf!.eval!.first as ArrayBuffer)]).toEqual([...SALT]);
        expect(without.extensions).toBeUndefined();
    });
});

// ── registerPasskey ───────────────────────────────────────────────────────────

describe('registerPasskey', () =>
{
    let fetchMock: ReturnType<typeof vi.fn>;
    const noContent = () => ({ ok: true, status: 204, headers: new Headers(), json: async () => ({}) } as Response);

    beforeEach(() =>
    {
        fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-1', options: CREATION_OPTIONS }))
            .mockResolvedValueOnce(noContent());
        vi.stubGlobal('fetch', fetchMock);
    });

    function signedInManager(accessToken = 'existing'): AuthManager
    {
        const manager = makeManager();
        manager.setTokens({ accessToken });
        return manager;
    }

    it('begins as the signed-in user, completes with the credential and leaves the session as it is', async () =>
    {
        const browser = stubBrowser({});
        const manager = signedInManager();

        await manager.registerPasskey();

        expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/passkey/register/begin`);
        expect(bodyOf(fetchMock, 0)).toEqual({});
        expect(new Headers((fetchMock.mock.calls[0][1] as RequestInit).headers).get('Authorization')).toBe('Bearer existing');
        expect(browser.create).toHaveBeenCalledOnce();
        expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/passkey/register/complete`);
        expect(bodyOf(fetchMock, 1)).toMatchObject({
            challengeId: 'ch-1',
            credential: { id: 'AQID', rawId: 'AQID', type: 'public-key', response: { attestationObject: 'BA', clientDataJSON: 'BQ', transports: ['internal'] } },
        });
        expect(new Headers((fetchMock.mock.calls[1][1] as RequestInit).headers).get('Authorization')).toBe('Bearer existing');
        expect(manager.accessToken).toBe('existing');
    });

    it('renews an expired access token and replays the begin', async () =>
    {
        fetchMock.mockReset()
            .mockResolvedValueOnce(jsonResponse({ error: 'sign_in_required', message: 'Sign in first.' }, 401))
            .mockResolvedValueOnce(jsonResponse({ accessToken: 'renewed' }))
            .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-1', options: CREATION_OPTIONS }))
            .mockResolvedValueOnce(noContent());
        stubBrowser({});

        await signedInManager('expired').registerPasskey();

        expect(fetchMock.mock.calls.map(c => c[0])).toEqual([
            `${BASE}/passkey/register/begin`,
            `${BASE}/refresh`,
            `${BASE}/passkey/register/begin`,
            `${BASE}/passkey/register/complete`,
        ]);
        const bearer = (call: number) => new Headers((fetchMock.mock.calls[call][1] as RequestInit).headers).get('Authorization');
        expect([bearer(0), bearer(2), bearer(3)]).toEqual(['Bearer expired', 'Bearer renewed', 'Bearer renewed']);
    });

    it('still says to sign in when the session cannot be renewed', async () =>
    {
        fetchMock.mockReset()
            .mockResolvedValueOnce(jsonResponse({ error: 'sign_in_required', message: 'Sign in first.' }, 401))
            .mockResolvedValueOnce(jsonResponse({}, 401));
        stubBrowser({});

        const error = await signedInManager('expired').registerPasskey().catch(e => e);

        expect(error).toBeInstanceOf(PasskeyError);
        expect(error.code).toBe('sign_in_required');
    });

    it('reports a dismissed prompt as cancelled, and the next try begins again', async () =>
    {
        fetchMock.mockReset()
            .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-1', options: CREATION_OPTIONS }))
            .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-2', options: CREATION_OPTIONS }))
            .mockResolvedValueOnce(noContent());
        let attempts = 0;
        const browser = stubBrowser({
            create: async () =>
            {
                if (attempts++ === 0) throw new DOMException('dismissed', 'NotAllowedError');
                return CREATED;
            },
        });
        const manager = signedInManager();

        await expect(manager.registerPasskey()).rejects.toMatchObject({ code: 'cancelled' });
        await manager.registerPasskey();

        expect(browser.create).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls.map(c => c[0])).toEqual([
            `${BASE}/passkey/register/begin`,
            `${BASE}/passkey/register/begin`,
            `${BASE}/passkey/register/complete`,
        ]);
        expect(bodyOf(fetchMock, 2)).toMatchObject({ challengeId: 'ch-2' });
    });

    it('names an authenticator that already holds a passkey for the account', async () =>
    {
        stubBrowser({ create: async () => { throw new DOMException('excluded', 'InvalidStateError'); } });

        await expect(signedInManager().registerPasskey()).rejects.toMatchObject({ code: 'already_registered' });
    });

    it('carries the backend error code', async () =>
    {
        fetchMock.mockReset().mockResolvedValueOnce(jsonResponse({ error: 'user_locked', message: 'Locked.' }, 403));
        stubBrowser({});

        const error = await signedInManager().registerPasskey().catch(e => e);

        expect(error).toBeInstanceOf(PasskeyError);
        expect(error.code).toBe('user_locked');
    });

    it('refuses in a browser without passkeys before it begins', async () =>
    {
        await expect(signedInManager().registerPasskey()).rejects.toMatchObject({ code: 'not_supported' });
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

// ── signInWithPasskey ─────────────────────────────────────────────────────────

describe('signInWithPasskey', () =>
{
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() =>
    {
        fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-2', options: REQUEST_OPTIONS }))
            .mockResolvedValueOnce(jsonResponse({ accessToken: 'at-2' }));
        vi.stubGlobal('fetch', fetchMock);
    });

    it('as autofill, asks for conditional mediation with the caller\'s signal', async () =>
    {
        const browser = stubBrowser({});
        const controller = new AbortController();

        await makeManager().signInWithPasskey({ conditional: true, signal: controller.signal });

        const request = browser.get.mock.calls[0][0] as CredentialRequestOptions;
        expect(request.mediation).toBe('conditional');
        expect(request.signal).toBe(controller.signal);
        expect([...new Uint8Array(request.publicKey!.challenge as ArrayBuffer)]).toEqual([5, 5, 5]);
    });

    it('completes with the signature and the user handle, and signs in', async () =>
    {
        stubBrowser({});
        const manager = makeManager();

        await manager.signInWithPasskey();

        expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/passkey/login/begin`);
        expect(bodyOf(fetchMock, 1)).toMatchObject({
            challengeId: 'ch-2',
            credential: { rawId: 'AQID', response: { authenticatorData: 'Bg', clientDataJSON: 'Bw', signature: 'CA', userHandle: 'CQ' } },
        });
        expect(manager.accessToken).toBe('at-2');
    });

    it('carries passkey_unknown from the backend', async () =>
    {
        fetchMock.mockReset()
            .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-2', options: REQUEST_OPTIONS }))
            .mockResolvedValueOnce(jsonResponse({ error: 'passkey_unknown', message: 'unknown' }, 401));
        stubBrowser({});

        await expect(makeManager().signInWithPasskey()).rejects.toMatchObject({ code: 'passkey_unknown' });
    });

    it('names a request that another prompt on the page holds up, apart from a failed passkey', async () =>
    {
        stubBrowser({ get: async () => { throw new DOMException('A request is already pending.', 'OperationError'); } });

        const error = await makeManager().signInWithPasskey({ conditional: true }).catch(e => e);

        expect(error).toBeInstanceOf(PasskeyError);
        expect(error.code).toBe('request_pending');
    });

    it('reports a browser failure it cannot name as passkey_invalid, marked as the browser\'s', async () =>
    {
        stubBrowser({ get: async () => { throw new DOMException('broke', 'UnknownError'); } });

        const error = await makeManager().signInWithPasskey().catch(e => e);

        expect(error.code).toBe('passkey_invalid');
        expect(error).toBeInstanceOf(BrowserPasskeyError);
    });

    it('does not mark a backend answer as the browser\'s', async () =>
    {
        fetchMock.mockReset()
            .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-2', options: REQUEST_OPTIONS }))
            .mockResolvedValueOnce(jsonResponse({ error: 'passkey_invalid', message: 'did not verify' }, 401));
        stubBrowser({});

        const error = await makeManager().signInWithPasskey().catch(e => e);

        expect(error.code).toBe('passkey_invalid');
        expect(error).not.toBeInstanceOf(BrowserPasskeyError);
    });

    it.each([
        ['an empty object', () => jsonResponse({})],
        ['an empty token', () => jsonResponse({ accessToken: '' })],
        ['pending', () => jsonResponse({ status: 'pending', accessToken: 'at-2' })],
        ['a 204', () => ({ ok: true, status: 204, headers: new Headers(), json: async () => ({}) } as Response)],
    ])('does not sign in when the complete answers a 2xx that is %s', async (_name, complete) =>
    {
        fetchMock.mockReset()
            .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-2', options: REQUEST_OPTIONS }))
            .mockResolvedValueOnce(complete());
        stubBrowser({});
        // Earlier sign-ins in this file left their passkey's id behind.
        localStorage.clear();
        const manager = makeManager();

        const error = await manager.signInWithPasskey().catch(e => e);

        expect(error).toBeInstanceOf(PasskeyError);
        expect(error).toMatchObject({ code: 'passkey_failed', message: 'The server did not complete the sign-in.' });
        expect(manager.isAuthenticated).toBe(false);
        expect(manager.accessToken).toBeNull();
        expect(manager.lastPasskeyCredentialId).toBeNull();
    });
});

// ── PRF at registration and sign-in ───────────────────────────────────────────

describe('passkey PRF output', () =>
{
    const OUTPUT = [9, 8, 7, 6];
    const NO_CONTENT = { ok: true, status: 204, headers: new Headers(), json: async () => ({}) } as Response;
    let fetchMock: ReturnType<typeof vi.fn>;

    function mockBackend(options: unknown, complete: Response, challengeId = 'ch-1'): void
    {
        fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ challengeId, options }))
            .mockResolvedValueOnce(complete);
        vi.stubGlobal('fetch', fetchMock);
    }

    function outputOf(call: unknown): number[]
    {
        return [...(call as Uint8Array)];
    }

    describe('registerPasskey', () =>
    {
        function signedIn(): AuthManager
        {
            const manager = makeManager();
            manager.setTokens({ accessToken: 'existing' });
            return manager;
        }

        it('asks the authenticator for the salt', async () =>
        {
            mockBackend(PRF_CREATION_OPTIONS, NO_CONTENT);
            const browser = stubBrowser({});

            await signedIn().registerPasskey({ prfOutputHandler: vi.fn() });

            const created = browser.create.mock.calls[0] as unknown as [CredentialCreationOptions];
            expect([...new Uint8Array(created[0].publicKey!.extensions!.prf!.eval!.first as ArrayBuffer)]).toEqual([...SALT]);
        });

        it('hands over the output the authenticator gave at creation, once the passkey is registered', async () =>
        {
            mockBackend(PRF_CREATION_OPTIONS, NO_CONTENT);
            const browser = stubBrowser({ create: async () => withPrf(CREATED, { enabled: true, results: { first: bytes(...OUTPUT) } }) });
            const manager = signedIn();
            const seen: unknown[] = [];

            await manager.registerPasskey({
                prfOutputHandler: (output, credentialId) =>
                {
                    seen.push({ output: outputOf(output), credentialId, requests: fetchMock.mock.calls.length });
                },
            });

            expect(seen).toEqual([{ output: OUTPUT, credentialId: 'AQID', requests: 2 }]);
            expect(browser.get).not.toHaveBeenCalled();
        });

        it('sends the backend prf.enabled and never the output', async () =>
        {
            mockBackend(PRF_CREATION_OPTIONS, NO_CONTENT);
            stubBrowser({ create: async () => withPrf(CREATED, { enabled: true, results: { first: bytes(...OUTPUT) } }) });

            await signedIn().registerPasskey({ prfOutputHandler: vi.fn() });

            const sent = (fetchMock.mock.calls[1][1] as RequestInit).body as string;
            expect(bodyOf(fetchMock, 1)).toMatchObject({ credential: { clientExtensionResults: { prf: { enabled: true } } } });
            expect(sent).not.toContain('results');
        });

        it('runs one follow-up get for the new passkey when the authenticator returned only prf.enabled', async () =>
        {
            mockBackend(PRF_CREATION_OPTIONS, NO_CONTENT);
            const browser = stubBrowser({
                create: async () => withPrf(CREATED, { enabled: true }),
                get:    async () => withPrf(ASSERTED, { results: { first: bytes(...OUTPUT) } }),
            });
            const handler = vi.fn();

            await signedIn().registerPasskey({ prfOutputHandler: handler });

            expect(browser.get).toHaveBeenCalledOnce();
            const request = (browser.get.mock.calls[0] as unknown as [CredentialRequestOptions])[0].publicKey!;
            expect(request.rpId).toBe('example.com');
            expect(request.userVerification).toBe('required');
            expect(request.allowCredentials).toHaveLength(1);
            expect([...new Uint8Array(request.allowCredentials![0].id as ArrayBuffer)]).toEqual([1, 2, 3]);
            expect([...new Uint8Array(request.extensions!.prf!.eval!.first as ArrayBuffer)]).toEqual([...SALT]);
            expect(handler).toHaveBeenCalledOnce();
            expect(outputOf(handler.mock.calls[0][0])).toEqual(OUTPUT);
            expect(handler.mock.calls[0][1]).toBe('AQID');
        });

        it('keeps the registration when the follow-up prompt is dismissed, and gives no output', async () =>
        {
            mockBackend(PRF_CREATION_OPTIONS, NO_CONTENT);
            stubBrowser({
                create: async () => withPrf(CREATED, { enabled: true }),
                get:    async () => { throw new DOMException('dismissed', 'NotAllowedError'); },
            });
            const handler = vi.fn();

            await signedIn().registerPasskey({ prfOutputHandler: handler });

            expect(fetchMock.mock.calls.map(c => c[0])).toEqual([
                `${BASE}/passkey/register/begin`,
                `${BASE}/passkey/register/complete`,
            ]);
            expect(handler).not.toHaveBeenCalled();
        });

        it('asks for nothing and gives nothing when the backend did not ask for PRF', async () =>
        {
            mockBackend(CREATION_OPTIONS, NO_CONTENT);
            const browser = stubBrowser({ create: async () => withPrf(CREATED, { enabled: true, results: { first: bytes(...OUTPUT) } }) });
            const handler = vi.fn();

            await signedIn().registerPasskey({ prfOutputHandler: handler });

            const created = browser.create.mock.calls[0] as unknown as [CredentialCreationOptions];
            expect(created[0].publicKey!.extensions).toBeUndefined();
            expect(handler).not.toHaveBeenCalled();
        });

        it('gives nothing, and prompts no second time, when the browser has no PRF', async () =>
        {
            mockBackend(PRF_CREATION_OPTIONS, NO_CONTENT);
            const browser = stubBrowser({});
            const handler = vi.fn();

            await signedIn().registerPasskey({ prfOutputHandler: handler });

            expect(browser.get).not.toHaveBeenCalled();
            expect(handler).not.toHaveBeenCalled();
        });

        it('does not prompt a second time for an app that takes no output', async () =>
        {
            mockBackend(PRF_CREATION_OPTIONS, NO_CONTENT);
            const browser = stubBrowser({ create: async () => withPrf(CREATED, { enabled: true }) });

            await signedIn().registerPasskey();

            expect(browser.get).not.toHaveBeenCalled();
        });
    });

    describe('signInWithPasskey', () =>
    {
        it('asks the authenticator for the salt', async () =>
        {
            mockBackend(PRF_REQUEST_OPTIONS, jsonResponse({ accessToken: 'at-2' }), 'ch-2');
            const browser = stubBrowser({});

            await makeManager().signInWithPasskey({ prfOutputHandler: vi.fn() });

            const request = (browser.get.mock.calls[0] as unknown as [CredentialRequestOptions])[0].publicKey!;
            expect([...new Uint8Array(request.extensions!.prf!.eval!.first as ArrayBuffer)]).toEqual([...SALT]);
        });

        it('hands over the output once the user is signed in, and waits for the handler', async () =>
        {
            mockBackend(PRF_REQUEST_OPTIONS, jsonResponse({ accessToken: 'at-2' }), 'ch-2');
            stubBrowser({ get: async () => withPrf(ASSERTED, { results: { first: bytes(...OUTPUT) } }) });
            const manager = makeManager();
            const seen: unknown[] = [];
            let finished = false;

            await manager.signInWithPasskey({
                prfOutputHandler: async (output, credentialId) =>
                {
                    seen.push({ output: outputOf(output), credentialId, signedIn: manager.isAuthenticated, requests: fetchMock.mock.calls.length });
                    await new Promise(resolve => setTimeout(resolve, 5));
                    finished = true;
                },
            });

            expect(seen).toEqual([{ output: OUTPUT, credentialId: 'AQID', signedIn: true, requests: 2 }]);
            expect(finished).toBe(true);
        });

        it('hands over the output of the autofill request too', async () =>
        {
            mockBackend(PRF_REQUEST_OPTIONS, jsonResponse({ accessToken: 'at-2' }), 'ch-2');
            stubBrowser({ get: async () => withPrf(ASSERTED, { results: { first: bytes(...OUTPUT) } }) });
            const handler = vi.fn();

            await makeManager().signInWithPasskey({ conditional: true, prfOutputHandler: handler });

            expect(outputOf(handler.mock.calls[0][0])).toEqual(OUTPUT);
        });

        it('sends the backend no output', async () =>
        {
            mockBackend(PRF_REQUEST_OPTIONS, jsonResponse({ accessToken: 'at-2' }), 'ch-2');
            stubBrowser({ get: async () => withPrf(ASSERTED, { results: { first: bytes(...OUTPUT) } }) });

            await makeManager().signInWithPasskey({ prfOutputHandler: vi.fn() });

            const sent = (fetchMock.mock.calls[1][1] as RequestInit).body as string;
            expect(bodyOf(fetchMock, 1)).toMatchObject({ credential: { clientExtensionResults: { prf: {} } } });
            expect(sent).not.toContain('results');
        });

        it('signs in without a call when the browser gave no output', async () =>
        {
            mockBackend(PRF_REQUEST_OPTIONS, jsonResponse({ accessToken: 'at-2' }), 'ch-2');
            stubBrowser({});
            const handler = vi.fn();
            const manager = makeManager();

            await manager.signInWithPasskey({ prfOutputHandler: handler });

            expect(manager.isAuthenticated).toBe(true);
            expect(handler).not.toHaveBeenCalled();
        });

        it('asks for nothing and gives nothing when the backend did not ask for PRF', async () =>
        {
            mockBackend(REQUEST_OPTIONS, jsonResponse({ accessToken: 'at-2' }), 'ch-2');
            const browser = stubBrowser({ get: async () => withPrf(ASSERTED, { results: { first: bytes(...OUTPUT) } }) });
            const handler = vi.fn();

            await makeManager().signInWithPasskey({ prfOutputHandler: handler });

            const request = (browser.get.mock.calls[0] as unknown as [CredentialRequestOptions])[0].publicKey!;
            expect(request.extensions).toBeUndefined();
            expect(handler).not.toHaveBeenCalled();
        });

        it('lets the handler\'s error through, with the user signed in', async () =>
        {
            mockBackend(PRF_REQUEST_OPTIONS, jsonResponse({ accessToken: 'at-2' }), 'ch-2');
            stubBrowser({ get: async () => withPrf(ASSERTED, { results: { first: bytes(...OUTPUT) } }) });
            const manager = makeManager();

            await expect(manager.signInWithPasskey({ prfOutputHandler: () => { throw new Error('vault is locked'); } }))
                .rejects.toThrow('vault is locked');

            expect(manager.isAuthenticated).toBe(true);
        });
    });
});

// ── Managing passkeys ─────────────────────────────────────────────────────────

describe('managing passkeys', () =>
{
    const DEVICE = { credentialId: 'AQID', name: 'Work laptop', createdAt: '2026-10-01T00:00:00Z', lastUsedAt: '2026-10-02T00:00:00Z' };
    const noContent = { ok: true, status: 204, headers: new Headers(), json: async () => ({}) } as Response;

    function headerOf(fetchMock: ReturnType<typeof vi.fn>, call: number, name: string): string | null
    {
        return new Headers((fetchMock.mock.calls[call][1] as RequestInit).headers).get(name);
    }

    it('lists the passkeys with the access token', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ devices: [DEVICE] }));
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at-1' });

        const devices = await manager.listPasskeys();

        expect(devices).toEqual([DEVICE]);
        expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/passkey/devices`);
        expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('GET');
        expect((fetchMock.mock.calls[0][1] as RequestInit).body).toBeUndefined();
        expect(headerOf(fetchMock, 0, 'Authorization')).toBe('Bearer at-1');
    });

    it('renames one by its credential ID, URL-encoded, and returns it', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ ...DEVICE, name: 'Phone' }));
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at-1' });

        const renamed = await manager.renamePasskey('a/b+c', 'Phone');

        expect(renamed.name).toBe('Phone');
        expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/passkey/devices/a%2Fb%2Bc`);
        expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('PATCH');
        expect(bodyOf(fetchMock, 0)).toEqual({ name: 'Phone' });
        expect(headerOf(fetchMock, 0, 'Content-Type')).toBe('application/json');
    });

    it('removes one with a DELETE and no body', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValueOnce(noContent);
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at-1' });

        await manager.removePasskey('AQID');

        expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/passkey/devices/AQID`);
        expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('DELETE');
        expect((fetchMock.mock.calls[0][1] as RequestInit).body).toBeUndefined();
    });

    it('renews an expired access token and replays the request once', async () =>
    {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ error: 'sign_in_required', message: 'Sign in first.' }, 401))
            .mockResolvedValueOnce(jsonResponse({ accessToken: 'at-2' }))
            .mockResolvedValueOnce(jsonResponse({ devices: [DEVICE] }));
        vi.stubGlobal('fetch', fetchMock);
        const manager = makeManager();
        manager.setTokens({ accessToken: 'expired' });

        const devices = await manager.listPasskeys();

        expect(devices).toEqual([DEVICE]);
        expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/refresh`);
        expect(headerOf(fetchMock, 2, 'Authorization')).toBe('Bearer at-2');
    });

    it('carries the backend error code', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(
            jsonResponse({ error: 'passkey_not_found', message: 'gone' }, 404)));
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at-1' });

        const error = await manager.removePasskey('AQID').catch(e => e);

        expect(error).toBeInstanceOf(PasskeyError);
        expect(error.code).toBe('passkey_not_found');
    });

    it('works in cookie mode, where there is no token to send', async () =>
    {
        const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ devices: [] }));
        vi.stubGlobal('fetch', fetchMock);

        await makeManager().listPasskeys();

        expect(headerOf(fetchMock, 0, 'Authorization')).toBeNull();
        expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBe('include');
    });
});

// ── An answer that is not AuthStack's ────────────────────────────────────────

describe('a passkey answer that is not AuthStack\'s JSON', () =>
{
    // What a dev server sends for a route it doesn't know: a 200 with a page, not JSON.
    const htmlPage = (): Response => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': 'text/html' }),
        json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0'); },
    } as unknown as Response);

    const signInBegin = (): Response => jsonResponse({ challengeId: 'ch-2', options: REQUEST_OPTIONS });

    function signedInManager(): AuthManager
    {
        const manager = makeManager();
        manager.setTokens({ accessToken: 'at-1' });
        return manager;
    }

    it.each([
        ['the sign-in\'s begin', () => [htmlPage()], (m: AuthManager) => m.signInWithPasskey()],
        ['the sign-in\'s complete', () => [signInBegin(), htmlPage()], (m: AuthManager) => m.signInWithPasskey()],
        ['the registration\'s begin', () => [htmlPage()], (m: AuthManager) => m.registerPasskey()],
        ['the list of passkeys', () => [htmlPage()], (m: AuthManager) => m.listPasskeys()],
    ])('rejects with passkey_failed and the note about baseUrl when a page answers %s', async (_name, responses, call) =>
    {
        const fetchMock = vi.fn();
        for (const response of responses()) fetchMock.mockResolvedValueOnce(response);
        vi.stubGlobal('fetch', fetchMock);
        stubBrowser({});

        const error = await call(signedInManager()).then(() => undefined, (e: unknown) => e);

        expect(error).toBeInstanceOf(PasskeyError);
        expect(error).toMatchObject({ code: 'passkey_failed', message: expect.stringContaining('Check that baseUrl points at AuthStack') });
    });

    it('rejects with passkey_failed for JSON that is not an object', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse(null)));
        stubBrowser({});

        await expect(makeManager().signInWithPasskey()).rejects.toMatchObject({ code: 'passkey_failed' });
    });

    it('does not take the page for an unlicensed AuthStack', async () =>
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(htmlPage()));
        stubBrowser({});
        const manager = makeManager();

        await manager.signInWithPasskey().catch(() => undefined);

        expect(manager.licenseStatus).toBeUndefined();
    });
});

// ── Telling the browser what the backend knows ───────────────────────────────

describe('telling the browser what the backend knows', () =>
{
    const DEVICE_A = { credentialId: 'AQID', name: 'Work laptop', createdAt: '2026-10-01T00:00:00Z', lastUsedAt: '2026-10-02T00:00:00Z' };
    const DEVICE_B = { credentialId: 'BAUG', name: 'Phone', createdAt: '2026-10-03T00:00:00Z', lastUsedAt: '2026-10-04T00:00:00Z' };
    const LIST_FIELDS = { rpId: 'example.com', userId: 'dXNlci0x' };
    const noContent = { ok: true, status: 204, headers: new Headers(), json: async () => ({}) } as Response;

    function signalSpies()
    {
        return {
            signalUnknownCredential:      vi.fn(async () => undefined),
            signalAllAcceptedCredentials: vi.fn(async () => undefined),
        };
    }

    // Lets a request the page doesn't wait for finish, before a test says it never happened.
    async function settle(): Promise<void>
    {
        for (let i = 0; i < 5; i++) await Promise.resolve();
    }

    describe('at sign-in', () =>
    {
        function failCompleteWith(code: string, status = 401): ReturnType<typeof vi.fn>
        {
            const fetchMock = vi.fn()
                .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-2', options: REQUEST_OPTIONS }))
                .mockResolvedValueOnce(jsonResponse({ error: code, message: 'no' }, status));
            vi.stubGlobal('fetch', fetchMock);
            return fetchMock;
        }

        it('tells the browser about a passkey the backend does not know, once, with the RP ID and the credential ID', async () =>
        {
            failCompleteWith('passkey_unknown');
            const signals = signalSpies();
            stubBrowser({}, signals);

            await expect(makeManager().signInWithPasskey()).rejects.toMatchObject({ code: 'passkey_unknown' });

            expect(signals.signalUnknownCredential).toHaveBeenCalledTimes(1);
            expect(signals.signalUnknownCredential).toHaveBeenCalledWith({ rpId: 'example.com', credentialId: 'AQID' });
            expect(signals.signalAllAcceptedCredentials).not.toHaveBeenCalled();
        });

        it.each([
            ['passkey_invalid', 401],
            ['challenge_invalid', 400],
            ['user_locked', 403],
            ['rate_limited', 429],
        ])('says nothing for %s, which is not about the passkey', async (code, status) =>
        {
            failCompleteWith(code, status);
            const signals = signalSpies();
            stubBrowser({}, signals);

            await expect(makeManager().signInWithPasskey()).rejects.toMatchObject({ code });

            expect(signals.signalUnknownCredential).not.toHaveBeenCalled();
        });

        it('says nothing when the sign-in works', async () =>
        {
            vi.stubGlobal('fetch', vi.fn()
                .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-2', options: REQUEST_OPTIONS }))
                .mockResolvedValueOnce(jsonResponse({ accessToken: 'at-2' })));
            const signals = signalSpies();
            stubBrowser({}, signals);

            await makeManager().signInWithPasskey();

            expect(signals.signalUnknownCredential).not.toHaveBeenCalled();
        });

        it('says it for the autofill request, and for an unlock that names the passkey', async () =>
        {
            const signals = signalSpies();
            stubBrowser({}, signals);

            failCompleteWith('passkey_unknown');
            await expect(makeManager().signInWithPasskey({ conditional: true })).rejects.toMatchObject({ code: 'passkey_unknown' });
            failCompleteWith('passkey_unknown');
            await expect(makeManager().signInWithPasskey({ credentialId: 'AQID' })).rejects.toMatchObject({ code: 'passkey_unknown' });

            expect(signals.signalUnknownCredential).toHaveBeenCalledTimes(2);
        });

        it('takes the RP ID from the page when the options name none', async () =>
        {
            const { rpId: _rpId, ...withoutRpId } = REQUEST_OPTIONS;
            vi.stubGlobal('fetch', vi.fn()
                .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-2', options: withoutRpId }))
                .mockResolvedValueOnce(jsonResponse({ error: 'passkey_unknown', message: 'no' }, 401)));
            const signals = signalSpies();
            stubBrowser({}, signals);

            await expect(makeManager().signInWithPasskey()).rejects.toMatchObject({ code: 'passkey_unknown' });

            expect(signals.signalUnknownCredential).toHaveBeenCalledWith({ rpId: location.hostname, credentialId: 'AQID' });
        });

        it('fails as before in a browser without the signal API', async () =>
        {
            failCompleteWith('passkey_unknown');
            stubBrowser({});

            await expect(makeManager().signInWithPasskey()).rejects.toMatchObject({ code: 'passkey_unknown' });
        });

        it.each([
            ['rejects', () => Promise.reject(new Error('refused'))],
            ['throws', () => { throw new Error('refused'); }],
        ])('fails as before when the signal %s', async (_how, signal) =>
        {
            failCompleteWith('passkey_unknown');
            stubBrowser({}, { signalUnknownCredential: vi.fn(signal) });

            await expect(makeManager().signInWithPasskey()).rejects.toMatchObject({ code: 'passkey_unknown' });
            await settle();
        });
    });

    describe('in the list of passkeys', () =>
    {
        function signedInManager(): AuthManager
        {
            const manager = makeManager();
            manager.setTokens({ accessToken: 'at-1' });
            return manager;
        }

        it('tells the browser which passkeys the backend holds when the list loads', async () =>
        {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ devices: [DEVICE_A, DEVICE_B], ...LIST_FIELDS })));
            const signals = signalSpies();
            stubBrowser({}, signals);

            const devices = await signedInManager().listPasskeys();

            expect(devices).toEqual([DEVICE_A, DEVICE_B]);
            expect(signals.signalAllAcceptedCredentials).toHaveBeenCalledTimes(1);
            expect(signals.signalAllAcceptedCredentials).toHaveBeenCalledWith({ ...LIST_FIELDS, allAcceptedCredentialIds: ['AQID', 'BAUG'] });
            expect(signals.signalUnknownCredential).not.toHaveBeenCalled();
        });

        it('tells it an empty list too, which is how the browser forgets the last passkey', async () =>
        {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ devices: [], ...LIST_FIELDS })));
            const signals = signalSpies();
            stubBrowser({}, signals);

            await signedInManager().listPasskeys();

            expect(signals.signalAllAcceptedCredentials).toHaveBeenCalledWith({ ...LIST_FIELDS, allAcceptedCredentialIds: [] });
        });

        it.each([
            ['no rpId', { userId: 'dXNlci0x' }],
            ['no userId', { rpId: 'example.com' }],
            ['neither, as an older backend sends', {}],
        ])('tells the browser nothing when the backend sent %s', async (_what, fields) =>
        {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ devices: [DEVICE_A], ...fields })));
            const signals = signalSpies();
            stubBrowser({}, signals);

            const devices = await signedInManager().listPasskeys();

            expect(devices).toEqual([DEVICE_A]);
            expect(signals.signalAllAcceptedCredentials).not.toHaveBeenCalled();
        });

        it('lists as before in a browser without the signal API', async () =>
        {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ devices: [DEVICE_A], ...LIST_FIELDS })));
            stubBrowser({});

            expect(await signedInManager().listPasskeys()).toEqual([DEVICE_A]);
        });

        it.each([
            ['rejects', () => Promise.reject(new Error('refused'))],
            ['throws', () => { throw new Error('refused'); }],
        ])('lists as before when the signal %s', async (_how, signal) =>
        {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ devices: [DEVICE_A], ...LIST_FIELDS })));
            stubBrowser({}, { signalAllAcceptedCredentials: vi.fn(signal) });

            expect(await signedInManager().listPasskeys()).toEqual([DEVICE_A]);
            await settle();
        });

        it('tells the browser again after a removal, from a fresh read of the list', async () =>
        {
            // Another tab added a passkey since the list loaded: the fresh read has it, and a list worked out
            // from the first read would not, so the browser would drop it.
            const fetchMock = vi.fn()
                .mockResolvedValueOnce(jsonResponse({ devices: [DEVICE_A, DEVICE_B], ...LIST_FIELDS }))
                .mockResolvedValueOnce(noContent)
                .mockResolvedValueOnce(jsonResponse({ devices: [DEVICE_B, { ...DEVICE_A, credentialId: 'CAkK' }], ...LIST_FIELDS }));
            vi.stubGlobal('fetch', fetchMock);
            const signals = signalSpies();
            stubBrowser({}, signals);
            const manager = signedInManager();

            await manager.listPasskeys();
            await manager.removePasskey('AQID');
            await vi.waitFor(() => expect(signals.signalAllAcceptedCredentials).toHaveBeenCalledTimes(2));

            expect((fetchMock.mock.calls[1][1] as RequestInit).method).toBe('DELETE');
            expect(fetchMock.mock.calls[2][0]).toBe(`${BASE}/passkey/devices`);
            expect((fetchMock.mock.calls[2][1] as RequestInit).method).toBe('GET');
            expect(signals.signalAllAcceptedCredentials).toHaveBeenLastCalledWith({ ...LIST_FIELDS, allAcceptedCredentialIds: ['BAUG', 'CAkK'] });
        });

        it('tells it the list is empty after the last passkey is removed', async () =>
        {
            vi.stubGlobal('fetch', vi.fn()
                .mockResolvedValueOnce(jsonResponse({ devices: [DEVICE_A], ...LIST_FIELDS }))
                .mockResolvedValueOnce(noContent)
                .mockResolvedValueOnce(jsonResponse({ devices: [], ...LIST_FIELDS })));
            const signals = signalSpies();
            stubBrowser({}, signals);
            const manager = signedInManager();

            await manager.listPasskeys();
            await manager.removePasskey('AQID');

            await vi.waitFor(() => expect(signals.signalAllAcceptedCredentials).toHaveBeenLastCalledWith({ ...LIST_FIELDS, allAcceptedCredentialIds: [] }));
        });

        it.each([
            ['the backend sent no RP ID or user ID', { devices: [DEVICE_A] }, true],
            ['the browser has no signal API', { devices: [DEVICE_A], ...LIST_FIELDS }, false],
        ])('reads the list no second time after a removal when %s', async (_why, list, hasApi) =>
        {
            const fetchMock = vi.fn()
                .mockResolvedValueOnce(jsonResponse(list))
                .mockResolvedValueOnce(noContent);
            vi.stubGlobal('fetch', fetchMock);
            stubBrowser({}, hasApi ? signalSpies() : {});
            const manager = signedInManager();

            await manager.listPasskeys();
            await manager.removePasskey('AQID');
            await settle();

            expect(fetchMock).toHaveBeenCalledTimes(2);
        });

        it('still removes the passkey when the read after it fails', async () =>
        {
            vi.stubGlobal('fetch', vi.fn()
                .mockResolvedValueOnce(jsonResponse({ devices: [DEVICE_A], ...LIST_FIELDS }))
                .mockResolvedValueOnce(noContent)
                .mockRejectedValueOnce(new TypeError('Failed to fetch')));
            const signals = signalSpies();
            stubBrowser({}, signals);
            const manager = signedInManager();

            await manager.listPasskeys();
            await expect(manager.removePasskey('AQID')).resolves.toBeUndefined();
            await settle();

            expect(signals.signalAllAcceptedCredentials).toHaveBeenCalledTimes(1);
        });

        it.each([
            ['the older read answers last', ['newer', 'older']],
            ['the older read answers first', ['older', 'newer']],
        ])('tells the browser only the newest list when %s', async (_order, answers) =>
        {
            // Two removals close together each start a read. Whichever answers last, the browser must end up
            // told the list of the newest read, and an older one must not tell it a passkey is still held.
            const held: Record<string, { promise: Promise<Response>; resolve: (response: Response) => void }> = {};
            for (const name of ['older', 'newer'])
            {
                let resolve!: (response: Response) => void;
                held[name] = { promise: new Promise<Response>(r => { resolve = r; }), resolve };
            }
            vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(held.older.promise).mockReturnValueOnce(held.newer.promise));
            const signals = signalSpies();
            stubBrowser({}, signals);
            const manager = signedInManager();

            const reads = [manager.listPasskeys(), manager.listPasskeys()];
            const lists: Record<string, Response> = {
                older: jsonResponse({ devices: [DEVICE_A, DEVICE_B], ...LIST_FIELDS }),
                newer: jsonResponse({ devices: [DEVICE_B], ...LIST_FIELDS }),
            };
            for (const name of answers)
            {
                held[name].resolve(lists[name]);
                await settle();
            }
            await Promise.all(reads);

            expect(signals.signalAllAcceptedCredentials).toHaveBeenCalledTimes(1);
            expect(signals.signalAllAcceptedCredentials).toHaveBeenCalledWith({ ...LIST_FIELDS, allAcceptedCredentialIds: ['BAUG'] });
        });
    });
});
