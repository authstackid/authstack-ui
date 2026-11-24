import { PasskeyError, runCeremony } from './ceremony.js';
import type {
    ErrorResponse,
    PasskeyDevice,
    PasskeyDeviceList,
    PasskeyOptionsResponse,
    TokenResponse,
} from './contract.js';
import type { LicenseTracker } from './license.js';
import { getPrfOutput, prfOutputOf, type PrfOutputHandler } from './prf.js';
import type { AuthSession } from './session.js';
import { completeSignIn } from './token-answers.js';
import {
    assertionToJson,
    base64UrlToBytes,
    bytesToBase64Url,
    passkeysSupported,
    prfSaltOf,
    registrationToJson,
    signalAcceptedCredentials,
    signalUnknownCredential,
    toCreationOptions,
    toRequestOptions,
    type CreationOptionsJson,
    type RequestOptionsJson,
} from './webauthn.js';

/** What a passkey registration did: signed a new or returning user in, or added to the signed-in account. */
export type PasskeyRegistration = 'signed-in' | 'added';

type RegistrationBegin = PasskeyOptionsResponse<CreationOptionsJson>;

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** AuthStack's passkey endpoints, and the browser's passkey prompt between them. See AuthManager for each. */
export class PasskeyClient
{
    // A registration by email code whose prompt was dismissed — see register.
    private _pendingRegistration: { key: string; expiresAt: number; begin: RegistrationBegin } | null = null;

    // Whether the last list told the browser which passkeys the backend holds, which a removal then does again.
    private _listSignalled = false;

    // How many list reads have started. Only the newest tells the browser, so reads that finish out of
    // order, as two removals close together make them, leave it with the newest list and not an older one.
    private _listReads = 0;

    /**
     * @param _baseUrl the backend's base URL, read for each request
     * @param _authenticatedFetch sends the requests made as the signed-in user, renewing an access
     *   token that expired and replaying the request
     */
    constructor(
        private readonly _session: AuthSession,
        private readonly _license: LicenseTracker,
        private readonly _baseUrl: () => string,
        private readonly _authenticatedFetch: Fetch,
    )
    {
    }

    async requestCode(email: string): Promise<void>
    {
        await this._post('/passkey/register/code', { email });
    }

    async register(
        proof?: { email: string; code: string },
        options: { prfOutputHandler?: PrfOutputHandler } = {},
    ): Promise<PasskeyRegistration>
    {
        PasskeyClient._requirePasskeys();

        // register/begin spends the code, so a dismissed prompt would otherwise need a new one. Its
        // challenge stays valid until the options time out, so the same code re-opens the prompt.
        const key = proof ? `${proof.email.trim().toLowerCase()}:${proof.code.replace(/\s/g, '')}` : null;
        const pending = this._pendingRegistration;
        this._pendingRegistration = null;
        const reused = key && pending?.key === key && pending.expiresAt > Date.now() ? pending : null;

        const begin = reused?.begin
            ?? await this._post('/passkey/register/begin', proof ?? {}, { authenticated: !proof }) as RegistrationBegin;
        const expiresAt = reused?.expiresAt ?? Date.now() + (begin.options.timeout ?? 0);

        let credential: PublicKeyCredential;
        try
        {
            credential = await runCeremony(() =>
                navigator.credentials.create({ publicKey: toCreationOptions(begin.options) }));
        }
        catch (err)
        {
            if (key && err instanceof PasskeyError && err.code === 'cancelled')
                this._pendingRegistration = { key, begin, expiresAt };
            throw err;
        }

        const result = await this._post('/passkey/register/complete', {
            challengeId: begin.challengeId,
            credential:  registrationToJson(credential),
        }, { authenticated: !proof });

        if (result) completeSignIn(this._session, result as TokenResponse, bytesToBase64Url(credential.rawId));

        if (options.prfOutputHandler)
        {
            const output = await PasskeyClient._prfOutputAtRegistration(credential, begin.options);
            if (output) await options.prfOutputHandler(output, bytesToBase64Url(credential.rawId));
        }
        return result ? 'signed-in' : 'added';
    }

    async signIn(
        options: { conditional?: boolean; signal?: AbortSignal; prfOutputHandler?: PrfOutputHandler; credentialId?: string } = {},
    ): Promise<void>
    {
        PasskeyClient._requirePasskeys();

        const begin = await this._post('/passkey/login/begin') as
            PasskeyOptionsResponse<RequestOptionsJson>;

        const publicKey = toRequestOptions(begin.options);
        if (options.credentialId)
            publicKey.allowCredentials = [{ type: 'public-key', id: base64UrlToBytes(options.credentialId) }];

        const credential = await runCeremony(() => navigator.credentials.get({
            publicKey,
            mediation: options.conditional ? 'conditional' : 'optional',
            signal:    options.signal,
        }));

        // The browser only offers what allowCredentials lists, but the page doesn't rely on that: the
        // sign-in is completed only for the passkey it asked for.
        const credentialId = bytesToBase64Url(credential.rawId);
        if (options.credentialId && credentialId !== options.credentialId)
            throw new PasskeyError('wrong_passkey', 'That passkey is not the one this page was signed in with.');

        let result: unknown;
        try
        {
            result = await this._post('/passkey/login/complete', {
                challengeId: begin.challengeId,
                credential:  assertionToJson(credential),
            });
        }
        catch (err)
        {
            // The backend no longer has this passkey, as after it was removed, so the browser is told and
            // stops offering it: in its prompt, in the autofill, and in an unlock. Any other failure says
            // nothing about the passkey.
            if (err instanceof PasskeyError && err.code === 'passkey_unknown')
                signalUnknownCredential(begin.options.rpId ?? location.hostname, credentialId);
            throw err;
        }
        completeSignIn(this._session, result as TokenResponse, credentialId);

        // Only when the backend asked for PRF, as at registration: with EnablePrf off nothing changes.
        if (options.prfOutputHandler && prfSaltOf(begin.options))
        {
            const output = prfOutputOf(credential);
            if (output) await options.prfOutputHandler(output, bytesToBase64Url(credential.rawId));
        }
    }

    async list(): Promise<PasskeyDevice[]>
    {
        const read = ++this._listReads;
        const data = await this._deviceRequest('GET', '/passkey/devices') as PasskeyDeviceList;
        if (read === this._listReads)
            this._listSignalled = signalAcceptedCredentials(data.rpId, data.userId, data.devices.map(d => d.credentialId));
        return data.devices;
    }

    async rename(credentialId: string, name: string): Promise<PasskeyDevice>
    {
        return await this._deviceRequest('PATCH', `/passkey/devices/${encodeURIComponent(credentialId)}`, { name }) as PasskeyDevice;
    }

    async remove(credentialId: string): Promise<void>
    {
        await this._deviceRequest('DELETE', `/passkey/devices/${encodeURIComponent(credentialId)}`);

        // The browser is told the list as the backend holds it now, read again, and not the one this
        // page loaded minus this passkey: a passkey added from another tab or device since would be
        // missing from that one, and the browser would drop it. Only once the list has told the browser
        // anything, so a backend or browser without the signal costs no request.
        if (this._listSignalled)
        {
            // A failed read changes nothing: the signal is a hint, and the removal itself is done.
            this.list().catch(() => undefined);
        }
    }

    // Checked before begin, which would otherwise spend an email code on a browser that can't finish.
    private static _requirePasskeys(): void
    {
        if (!passkeysSupported())
            throw new PasskeyError('not_supported', 'This browser cannot use passkeys.');
    }

    // The output a new passkey gives, or undefined when the backend didn't ask for PRF or the
    // authenticator has none. Some authenticators can't evaluate PRF at creation and return only
    // `enabled`: the output then takes one `get` for the new passkey.
    private static async _prfOutputAtRegistration(
        credential: PublicKeyCredential,
        options: CreationOptionsJson,
    ): Promise<Uint8Array<ArrayBuffer> | undefined>
    {
        const salt = prfSaltOf(options);
        if (!salt) return undefined;

        const output = prfOutputOf(credential);
        if (output || !credential.getClientExtensionResults().prf?.enabled) return output;

        try
        {
            return await getPrfOutput(bytesToBase64Url(credential.rawId), salt, { rpId: options.rp.id });
        }
        catch (err)
        {
            // The passkey is registered and the user is signed in; a dismissed second prompt only
            // means no output this time. The next sign-in with the passkey gives it.
            if (err instanceof PasskeyError) return undefined;
            throw err;
        }
    }

    /** POSTs to a passkey endpoint. Returns the parsed body, or null for 204. */
    private async _post(path: string, body?: unknown, options: { authenticated?: boolean } = {}): Promise<unknown>
    {
        const headers = new Headers({ 'Content-Type': 'application/json' });

        // Adding a passkey to the signed-in account: the backend reads the user from the access
        // token, or from its cookie in cookie mode, which credentials: 'include' sends. Through the
        // authenticated fetch, so an access token that expired while the page sat open, or during the
        // prompt, is renewed and the request replayed rather than read as "Sign in first." A sign-in
        // or sign-up has no session to renew and uses a plain fetch.
        const send = options.authenticated ? this._authenticatedFetch : fetch;
        const res = await send(`${this._baseUrl()}${path}`, {
            method:      'POST',
            headers,
            credentials: 'include',
            body:        JSON.stringify(body ?? {}),
        });
        return this._result(res);
    }

    /** A request to the signed-in user's passkey list. Through the authenticated fetch, so an
     *  access token that expired while the page sat open is renewed and the request replayed. */
    private async _deviceRequest(method: 'GET' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<unknown>
    {
        const res = await this._authenticatedFetch(`${this._baseUrl()}${path}`, {
            method,
            headers:     body === undefined ? undefined : { 'Content-Type': 'application/json' },
            credentials: 'include',
            body:        body === undefined ? undefined : JSON.stringify(body),
        });
        return this._result(res);
    }

    /** The parsed body of a passkey response, null for 204. Throws PasskeyError for a failure. */
    private async _result(res: Response): Promise<unknown>
    {
        this._license.record(res);

        if (!res.ok)
        {
            const data = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
            throw new PasskeyError(data.error ?? 'passkey_failed', data.message ?? `Passkey request failed (${res.status})`);
        }
        return res.status === 204 ? null : await res.json();
    }
}
