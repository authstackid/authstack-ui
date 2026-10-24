import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AuthManager, PasskeyError } from '../src/auth-manager.js';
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

function stubBrowser(credentials: { create?: () => Promise<unknown>; get?: (o: unknown) => Promise<unknown> })
{
    vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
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
});

// ── registerPasskey ───────────────────────────────────────────────────────────

describe('registerPasskey', () =>
{
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() =>
    {
        fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-1', options: CREATION_OPTIONS }))
            .mockResolvedValueOnce(jsonResponse({ accessToken: 'at-1' }));
        vi.stubGlobal('fetch', fetchMock);
    });

    it('with an email code, begins with the proof, completes with the credential and signs in', async () =>
    {
        const browser = stubBrowser({});
        const manager = makeManager();

        const result = await manager.registerPasskey({ email: 'a@example.com', code: '123456' });

        expect(result).toBe('signed-in');
        expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/passkey/register/begin`);
        expect(bodyOf(fetchMock, 0)).toEqual({ email: 'a@example.com', code: '123456' });
        expect(browser.create).toHaveBeenCalledOnce();
        expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/passkey/register/complete`);
        expect(bodyOf(fetchMock, 1)).toMatchObject({
            challengeId: 'ch-1',
            credential: { id: 'AQID', rawId: 'AQID', type: 'public-key', response: { attestationObject: 'BA', clientDataJSON: 'BQ', transports: ['internal'] } },
        });
        expect(manager.accessToken).toBe('at-1');
        expect(manager.isAuthenticated).toBe(true);
    });

    it('for the signed-in user, sends the access token and leaves the session as it is', async () =>
    {
        fetchMock.mockReset()
            .mockResolvedValueOnce(jsonResponse({ challengeId: 'ch-1', options: CREATION_OPTIONS }))
            .mockResolvedValueOnce({ ok: true, status: 204, headers: new Headers(), json: async () => ({}) } as Response);
        stubBrowser({});
        const manager = makeManager();
        manager.setTokens({ accessToken: 'existing' });

        const result = await manager.registerPasskey();

        expect(result).toBe('added');
        expect(bodyOf(fetchMock, 0)).toEqual({});
        expect(new Headers((fetchMock.mock.calls[0][1] as RequestInit).headers).get('Authorization')).toBe('Bearer existing');
        expect(manager.accessToken).toBe('existing');
    });

    it('reports a dismissed prompt as cancelled and re-opens it for the same code without a new begin', async () =>
    {
        let attempts = 0;
        const browser = stubBrowser({
            create: async () =>
            {
                if (attempts++ === 0) throw new DOMException('dismissed', 'NotAllowedError');
                return CREATED;
            },
        });
        const manager = makeManager();

        await expect(manager.registerPasskey({ email: 'a@example.com', code: '123456' }))
            .rejects.toMatchObject({ code: 'cancelled' });
        await manager.registerPasskey({ email: 'a@example.com', code: '123456' });

        expect(browser.create).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls.map(c => c[0])).toEqual([
            `${BASE}/passkey/register/begin`,
            `${BASE}/passkey/register/complete`,
        ]);
    });

    it('names an authenticator that already holds a passkey for the account', async () =>
    {
        stubBrowser({ create: async () => { throw new DOMException('excluded', 'InvalidStateError'); } });

        await expect(makeManager().registerPasskey({ email: 'a@example.com', code: '123456' }))
            .rejects.toMatchObject({ code: 'already_registered' });
    });

    it('carries the backend error code', async () =>
    {
        fetchMock.mockReset().mockResolvedValueOnce(jsonResponse({ error: 'code_invalid', message: 'nope' }, 400));
        stubBrowser({});

        const error = await makeManager().registerPasskey({ email: 'a@example.com', code: '000000' }).catch(e => e);

        expect(error).toBeInstanceOf(PasskeyError);
        expect(error.code).toBe('code_invalid');
    });

    it('refuses in a browser without passkeys before spending the code', async () =>
    {
        await expect(makeManager().registerPasskey({ email: 'a@example.com', code: '123456' }))
            .rejects.toMatchObject({ code: 'not_supported' });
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
