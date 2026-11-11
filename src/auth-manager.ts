import { PasskeyError, runCeremony } from './ceremony.js';
import type {
    AccessTokenDelivery,
    ErrorCode,
    ErrorResponse,
    ExchangeResponse,
    PasskeyDevice,
    PasskeyDeviceList,
    PasskeyOptionsResponse,
    RefreshResponse,
    TokenResponse,
} from './contract.js';
import { getPrfOutput, prfOutputOf, type PrfOutputHandler } from './prf.js';
import {
    assertionToJson,
    base64UrlToBytes,
    bytesToBase64Url,
    passkeysSupported,
    prfSaltOf,
    registrationToJson,
    toCreationOptions,
    toRequestOptions,
    type CreationOptionsJson,
    type RequestOptionsJson,
} from './webauthn.js';

// ── Types ────────────────────────────────────────────────────────────────────

export interface AuthUser {
    sub:    string;
    email?: string;
    name?:  string;
    [claim: string]: unknown;
}

export interface AuthState {
    status: 'idle' | 'pending' | 'authenticated' | 'error';
    accessToken: string | null;
    accessTokenInCookie: boolean;
    error: string | null;
}

export interface TokenPair {
    accessToken: string;
}

export interface RegistrationInfo {
    email: string;
    name?: string;
}

export type ExchangeResult =
    | { status: 'ok' }
    | { status: 'registration_required'; info: RegistrationInfo; state: string };

/**
 * License state the backend reports in the `X-AuthStack` response header.
 * `unregistered` means no valid key is configured; `expired` means a key whose grace period has
 * run out. Both require attribution in the sign-in view.
 */
export type LicenseStatus = 'ok' | 'unregistered' | 'expired';

/**
 * A session refresh the backend refused. `status` is the HTTP status: 401 means the session is
 * gone (it expired, was revoked, or its passkey was removed), anything else is a fault that says
 * nothing about the session. A refresh that never reached the backend throws the browser's own
 * error instead.
 */
export class RefreshError extends Error
{
    constructor(readonly status: number, message: string)
    {
        super(message);
        this.name = 'RefreshError';
    }
}

/**
 * A magic link the backend refused. `code` is the backend's error code (`link_expired` for a link
 * that is expired, used or unknown, `user_locked`), which the callback turns into its wording. A
 * link that never reached the backend throws the browser's own error instead.
 */
export class MagicLinkError extends Error
{
    constructor(readonly code: ErrorCode | undefined, message: string)
    {
        super(message);
        this.name = 'MagicLinkError';
    }
}

// PasskeyError lives with the prompt it describes; it is exported from here too, where it always was.
export { PasskeyError };

/** What a passkey registration did: signed a new or returning user in, or added to the signed-in account. */
export type PasskeyRegistration = 'signed-in' | 'added';

// The device type is the contract's; it is exported from here too, where it always was.
export type { PasskeyDevice };

type RegistrationBegin = PasskeyOptionsResponse<CreationOptionsJson>;

interface AuthManagerConfig {
    baseUrl: string;
}

// Every AuthStack endpoint sets this header, and the backend exposes it through CORS so
// cross-origin apps can read it.
const LICENSE_HEADER = 'X-AuthStack';

// Holds the id of the passkey the last sign-in in this browser was made with, while it was by passkey.
// The session's method isn't visible to the page, and an expired session is gone from the backend, so
// this is what tells the resume check to open the passkey prompt rather than the sign-in screen, and
// which passkey to ask for: the prompt offers that one only, so another person's passkey on a shared
// device cannot unlock the page. It only picks the prompt: it never grants access.
const PASSKEY_SIGN_IN_KEY = 'authstack_passkey_sign_in';

// What an answer that is 2xx and still no sign-in reads as. The first is a body that is not AuthStack's
// JSON, such as a dev server's HTML page for an unknown route, which almost always means `baseUrl`
// does not point at AuthStack. The second is AuthStack's JSON without the access token, or with a status
// other than a completed one.
const UNREADABLE_ANSWER = 'The server sent an answer this page could not read. Check that baseUrl points at AuthStack.';
const INCOMPLETE_SIGN_IN = 'The server did not complete the sign-in.';

// How long logout() waits for a refresh already in flight before it aborts it, so a request that
// hangs cannot keep a person from signing out.
const LOGOUT_REFRESH_WAIT_MS = 5000;

// ── AuthManager ───────────────────────────────────────────────────────────────

export class AuthManager extends EventTarget
{
    private _state: AuthState = {
        status: 'idle',
        accessToken: null,
        accessTokenInCookie: false,
        error: null,
    };
    private _baseUrl = '';
    // Resolves when the most recent refreshTokens() call settles (success or failure).
    // Never rejects — consumers use .then(checkAuth) without needing .catch().
    // Initialized to a resolved promise so pages that never call refresh don't hang.
    private _ready: Promise<void> = Promise.resolve();
    // Undefined until a response reports it. Unknown is deliberately not treated as unregistered,
    // so a licensed site never shows attribution for the moment before the first response arrives.
    private _licenseStatus: LicenseStatus | undefined = undefined;
    // Shared by concurrent callers so several components mounting together cost one request.
    private _licenseProbe: Promise<LicenseStatus | undefined> | undefined = undefined;
    // A registration by email code whose prompt was dismissed — see registerPasskey.
    private _pendingRegistration: { key: string; expiresAt: number; begin: RegistrationBegin } | null = null;
    // Counts the changes made to _state. A refresh remembers the count it began under, and its answer
    // is applied only if the count is unchanged when it arrives: a sign-out, a sign-in or a newer
    // token has moved the state past the session that refresh was about.
    private _generation = 0;
    // The refresh in flight, shared by every caller that asks meanwhile, with the generation it began
    // under. The controller is what logout() uses to abort one that hangs.
    private _refreshing: { promise: Promise<void>; generation: number; abort: AbortController } | undefined = undefined;
    // The destination the backend chose for the sign-in that just completed (a hook's redirectUrl),
    // until a component takes it to navigate there.
    private _redirectUrl: string | undefined = undefined;

    // display only — server is the source of truth for authorization;
    // never gate access decisions on the client-side JWT payload.
    get user(): AuthUser | null
    {
        const token = this._state.accessToken;
        if (!token) return null;
        try
        {
            const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
            const user = JSON.parse(decodeURIComponent(
                atob(payload).split('').map(c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
            )) as AuthUser;
            if (typeof user.exp === 'number' && user.exp * 1000 < Date.now()) return null;
            return user;
        }
        catch { return null; }
    }

    get accessToken(): string | null { return this._state.accessToken; }
    get accessTokenInCookie(): boolean { return this._state.accessTokenInCookie; }
    get status(): AuthState['status'] { return this._state.status; }
    get isAuthenticated(): boolean { return this._state.status === 'authenticated'; }
    get error(): string | null { return this._state.error; }
    get state(): Readonly<AuthState> { return { ...this._state }; }
    /** True when the last sign-in in this browser was by passkey. A hint kept in localStorage, so false when storage is blocked. */
    get lastSignInWasPasskey(): boolean
    {
        return this.lastPasskeyCredentialId !== null;
    }
    /** The id of the passkey the last sign-in in this browser was made with, or null when it was by something else. */
    get lastPasskeyCredentialId(): string | null
    {
        try
        {
            // 'true' is what an earlier version kept here, when it remembered only that there was a
            // passkey. It names none, so it is no more use than nothing.
            const stored = localStorage.getItem(PASSKEY_SIGN_IN_KEY);
            return stored && stored !== 'true' ? stored : null;
        }
        catch { return null; }
    }
    /** License state last reported by the backend, or undefined until a response has reported it. */
    get licenseStatus(): LicenseStatus | undefined { return this._licenseStatus; }

    /**
     * Resolves when the most recent refreshTokens() call settles.
     * Use this on MPA pages to wait for session hydration before reading auth state —
     * calling getUser() synchronously races the async refresh and always sees no token.
     *
     * @example
     *   authManager.ready.then(() => { if (!getUser()) navigate('/'); });
     */
    get ready(): Promise<void> { return this._ready; }

    configure(config: string | AuthManagerConfig): void
    {
        this._baseUrl = (typeof config === 'string' ? config : config.baseUrl).replace(/\/$/, '');
    }

    /** Clears auth state without a network call. */
    clearAuth(): void
    {
        this._redirectUrl = undefined;
        this._update({ status: 'idle', accessToken: null, accessTokenInCookie: false, error: null });
    }

    /**
     * The destination the backend chose for the sign-in that just completed, such as the
     * `redirectUrl` a sign-in hook returns, or undefined when it chose none. Read once: the components
     * take it to navigate after a sign-in, and a later call gets nothing. It is the backend's word and
     * not yet checked, so a page that navigates to it passes it through `followableRedirect` first.
     */
    takeRedirectUrl(): string | undefined
    {
        const url = this._redirectUrl;
        this._redirectUrl = undefined;
        return url;
    }

    /**
     * Puts an access token the app already holds back into the state, such as one that another part of
     * the same page passed on. Do not keep the token in `sessionStorage` or `localStorage` to call this
     * on the next page: any script on the page can read both. A page that loads fresh gets its token
     * from `refreshTokens()`, which needs only the HttpOnly session cookie.
     */
    restoreSession(tokens: { accessToken?: string | null }): void
    {
        const at = tokens.accessToken ?? this._state.accessToken;
        if (!at) return;
        this._update({ status: 'authenticated', accessToken: at, accessTokenInCookie: false, error: null });
    }

    /** Updates the access token directly (e.g. after re-auth in base query). */
    setTokens(tokens: TokenPair): void
    {
        this._update({ status: 'authenticated', accessToken: tokens.accessToken, accessTokenInCookie: false, error: null });
    }

    /**
     * Exchanges a one-time nonce (from the /auth/callback URL fragment) for tokens or registration
     * info. Calls POST {baseUrl}/exchange with { state: <nonce> }: a nonce in a query string would be
     * in every request log.
     * Returns { status: 'ok' } on successful sign-in, or { status: 'registration_required', ... }
     * when the user has not yet registered. Throws on network/server failure, and on an answer that is
     * not a completed sign-in (not JSON, no access token, another status): `status` is `error` then,
     * never left at `pending`.
     */
    async exchangeNonce(nonce: string): Promise<ExchangeResult>
    {
        this._update({ ...this._state, status: 'pending', error: null });

        try
        {
            const res = await this._postExchange(nonce);

            if (!res.ok)
            {
                const body = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
                throw new Error(body.message ?? `Exchange failed (${res.status})`);
            }

            const data = await this._readAnswer<ExchangeResponse>(res);

            if (data.status === 'registration_required')
            {
                this._update({ ...this._state, status: 'idle', error: null });
                return { status: 'registration_required', info: { email: data.email!, name: data.name }, state: nonce };
            }

            AuthManager._requireCompleted(data);
            this._deliver(data);
        }
        catch (err)
        {
            this._failSignIn(err);
            throw err;
        }

        AuthManager._rememberPasskeySignIn(null);
        return { status: 'ok' };
    }

    /**
     * Signs in with a magic link's token, read from the callback URL's fragment. Calls
     * POST {baseUrl}/magic-link/verify with { token }, which answers as a completed /exchange does:
     * the session cookie is set and the access token comes back. Throws a MagicLinkError carrying the
     * backend's error code when the link is refused.
     */
    async verifyMagicLink(token: string): Promise<void>
    {
        this._update({ ...this._state, status: 'pending', error: null });

        try
        {
            const res = await fetch(`${this._baseUrl}/magic-link/verify`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ token }),
            });

            if (!res.ok)
            {
                this._recordLicense(res);
                const body = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
                throw new MagicLinkError(body.error, body.message ?? `Sign-in failed (${res.status})`);
            }

            const data = await this._readAnswer<TokenResponse>(res);
            AuthManager._requireCompleted(data);
            this._deliver(data);
        }
        catch (err)
        {
            this._failSignIn(err);
            throw err;
        }

        AuthManager._rememberPasskeySignIn(null);
    }

    /**
     * Fetches registration info for a pending state nonce.
     * Calls POST {baseUrl}/exchange with { state } and expects registration_required status.
     * Throws if the state has expired or is not in a registration_required state.
     */
    async getRegistrationInfo(state: string): Promise<RegistrationInfo>
    {
        const res = await this._postExchange(state);

        if (!res.ok)
        {
            const body = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
            throw new Error(body.message ?? `Exchange failed (${res.status})`);
        }

        const data = await this._readAnswer<ExchangeResponse>(res);
        if (data.status !== 'registration_required')
            throw new Error('Registration state not found or expired.');
        // email is absent when the page was refreshed — the server only reveals it once.
        if (!data.email)
            throw new Error('Registration page was refreshed. Please sign in again to continue.');

        return { email: data.email, name: data.name };
    }

    /** POST /exchange. The nonce is in the body, never the URL, so no request log holds it. */
    private async _postExchange(nonce: string): Promise<Response>
    {
        const res = await fetch(`${this._baseUrl}/exchange`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ state: nonce }),
        });
        // A 2xx is recorded once its body has read (_readAnswer). An error answer has no body worth
        // reading for this, and the license header on it is all it can say.
        if (!res.ok) this._recordLicense(res);
        return res;
    }

    /**
     * Submits the registration form. Calls POST {baseUrl}/register with { state, name }.
     * Sets auth tokens on success. Throws on failure.
     */
    async register(state: string, name: string): Promise<void>
    {
        const res = await fetch(`${this._baseUrl}/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ state, name }),
        });

        if (!res.ok)
        {
            this._recordLicense(res);
            const body = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
            throw new Error(body.message ?? `Registration failed (${res.status})`);
        }

        const data = await this._readAnswer<TokenResponse>(res);
        AuthManager._requireCompleted(data);
        this._deliver(data);
        AuthManager._rememberPasskeySignIn(null);
    }

    /**
     * The JSON body of a 2xx answer, or an Error when it is not an object. The license is recorded
     * only once the body has read: a 2xx that is not JSON, such as a dev server's HTML page, did not
     * come from AuthStack, and the license header missing from it says nothing about the license.
     */
    private async _readAnswer<T extends object>(res: Response): Promise<T>
    {
        let data: unknown;
        try
        {
            data = await res.json();
        }
        catch
        {
            throw new Error(UNREADABLE_ANSWER);
        }
        if (typeof data !== 'object' || data === null) throw new Error(UNREADABLE_ANSWER);

        this._recordLicense(res);
        return data as T;
    }

    // A sign-in or a refresh is complete when the answer holds the access token or says it is in the
    // cookie, and its status, when it has one, is `ok`. A `pending` or `failed` in a 200 is not a session.
    private static _requireCompleted(data: object): void
    {
        const { status, accessToken, accessTokenInCookie } = data as { status?: unknown; accessToken?: unknown; accessTokenInCookie?: unknown };
        const delivered = accessTokenInCookie === true || (typeof accessToken === 'string' && accessToken !== '');
        if (!delivered || (status !== undefined && status !== 'ok')) throw new Error(INCOMPLETE_SIGN_IN);
    }

    // A sign-in that failed on the way, for a reason of this page's own (no network, an unreadable
    // answer) as well as a refusal: it ends in `error`, never stays at `pending`.
    private _failSignIn(err: unknown): void
    {
        this._update({ ...this._state, status: 'error', error: err instanceof Error ? err.message : String(err) });
    }

    /**
     * Rotates the session. Calls POST {baseUrl}/refresh — the HttpOnly session cookie
     * is sent automatically by the browser.
     *
     * Throws a RefreshError when the backend refuses, and `status` is `error` with the token cleared
     * then. Throws the browser's own error when the backend can't be reached, and an Error when its
     * answer isn't a session (not JSON, no access token): neither says the session is gone, so the
     * state stays as it was.
     *
     * One refresh runs at a time: a call made while another is in flight gets that one's result
     * instead of a request of its own, so four requests that all get a 401 cost one refresh, not
     * four. A refresh whose answer arrives after the state has moved on (a sign-out, a sign-in, a
     * newer token) is dropped and resolves without changing anything.
     *
     * Also updates `ready` so MPA pages can await session hydration without coordinating
     * their own promise — just call refreshTokens() on page load and check authManager.ready.
     */
    refreshTokens(): Promise<void>
    {
        // A refresh that began before the state last changed is not joined: its answer will be
        // dropped, and a caller that asked for a fresh token after the change must not get that.
        let refreshing = this._refreshing;
        if (!refreshing || refreshing.generation !== this._generation)
        {
            const generation = this._generation;
            const abort = new AbortController();
            // The slot is cleared when this refresh settles, unless a newer one has taken it.
            const promise = this._doRefresh(generation, abort.signal)
                .finally(() => { if (this._refreshing === refreshing) this._refreshing = undefined; });
            refreshing = this._refreshing = { promise, generation, abort };
        }

        const op = refreshing.promise;
        // Store a non-rejecting mirror so .ready consumers never need .catch().
        // _ready is set synchronously before the first await, so callers that check
        // .ready immediately after calling refreshTokens() see the pending operation.
        this._ready = op.then(() => {}, () => {});
        return op;
    }

    private async _doRefresh(generation: number, signal: AbortSignal): Promise<void>
    {
        // A request that never reaches the backend rejects here, and the state stays as it was: nothing
        // said the session is gone, and an offline phone must not lose it.
        const res = await fetch(`${this._baseUrl}/refresh`, {
            method: 'POST',
            credentials: 'include',
            signal,
        });

        if (!res.ok)
        {
            this._recordLicense(res);
            const body = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
            // The answer is about a session the state has left behind: not an error of the one it is in now.
            if (generation !== this._generation) return;

            const message = body.message ?? `Refresh failed (${res.status})`;
            this._update({ status: 'error', accessToken: null, accessTokenInCookie: false, error: message });
            throw new RefreshError(res.status, message);
        }

        // An answer that is not AuthStack's, or has no token, throws and leaves the state as it was, for
        // the same reason.
        const data = await this._readAnswer<RefreshResponse>(res);
        if (generation !== this._generation) return;

        AuthManager._requireCompleted(data);
        this._deliver(data);
    }

    /**
     * Revokes the current session. Calls POST {baseUrl}/logout — the HttpOnly session
     * cookie is sent automatically and cleared by the server response.
     * Always clears local state regardless of server response.
     *
     * A refresh already in flight settles first, so the sign-out carries the cookie that refresh
     * set and ends the session it made; one that hangs for more than a few seconds is aborted.
     * Whatever it answers is dropped, so it cannot sign anyone in again.
     */
    async logout(): Promise<void>
    {
        // From here a refresh already in flight no longer counts: it began for a session being ended.
        this._generation++;
        await this._settleRefresh();

        try
        {
            const res = await fetch(`${this._baseUrl}/logout`, {
                method: 'POST',
                credentials: 'include',
            });
            this._recordLicense(res);
        }
        catch { /* best-effort — clear state regardless */ }

        this.clearAuth();
    }

    // Waits for the refresh in flight, up to LOGOUT_REFRESH_WAIT_MS, then aborts it. Never rejects:
    // how the refresh ended is its callers' business, not the sign-out's.
    private async _settleRefresh(): Promise<void>
    {
        const refreshing = this._refreshing;
        if (!refreshing) return;

        let timer: ReturnType<typeof setTimeout> | undefined;
        const timedOut = new Promise<boolean>(resolve =>
        {
            timer = setTimeout(() => resolve(true), LOGOUT_REFRESH_WAIT_MS);
        });
        const settled = refreshing.promise.then(() => false, () => false);

        if (await Promise.race([settled, timedOut]))
        {
            refreshing.abort.abort();
            await settled;
        }
        clearTimeout(timer);
    }

    /**
     * Emails a 6-digit code that proves the address, for passkey sign-up.
     * Calls POST {baseUrl}/passkey/register/code. The backend answers the same for every address.
     * Throws PasskeyError (`rate_limited`, `invalid_email`) on failure.
     */
    async requestPasskeyCode(email: string): Promise<void>
    {
        await this._postPasskey('/passkey/register/code', { email });
    }

    /**
     * Registers a passkey on this device. With an email and its code it signs the user in — a new
     * account, or a returning user getting back in on a new device. With neither it adds the
     * passkey to the signed-in user's account. Shows the browser's passkey prompt in between.
     *
     * When the backend asks for PRF (`EnablePrf`) and an `onPrfOutput` is given, the handler gets the
     * passkey's output once the passkey is registered. An authenticator that returns only "PRF is
     * on" at creation costs one more prompt, for the output; if the person dismisses it the
     * registration still stands and the handler isn't called.
     *
     * Throws PasskeyError on failure.
     */
    async registerPasskey(
        proof?: { email: string; code: string },
        options: { onPrfOutput?: PrfOutputHandler } = {},
    ): Promise<PasskeyRegistration>
    {
        AuthManager._requirePasskeys();

        // register/begin spends the code, so a dismissed prompt would otherwise need a new one. Its
        // challenge stays valid until the options time out, so the same code re-opens the prompt.
        const key = proof ? `${proof.email.trim().toLowerCase()}:${proof.code.replace(/\s/g, '')}` : null;
        const pending = this._pendingRegistration;
        this._pendingRegistration = null;
        const reused = key && pending?.key === key && pending.expiresAt > Date.now() ? pending : null;

        const begin = reused?.begin
            ?? await this._postPasskey('/passkey/register/begin', proof ?? {}, { authenticated: !proof }) as RegistrationBegin;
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

        const result = await this._postPasskey('/passkey/register/complete', {
            challengeId: begin.challengeId,
            credential:  registrationToJson(credential),
        }, { authenticated: !proof });

        if (result) this._signedIn(result, bytesToBase64Url(credential.rawId));

        if (options.onPrfOutput)
        {
            const output = await AuthManager._prfOutputAtRegistration(credential, begin.options);
            if (output) await options.onPrfOutput(output, bytesToBase64Url(credential.rawId));
        }
        return result ? 'signed-in' : 'added';
    }

    /**
     * Signs in with a passkey. No identifier: the browser offers whichever passkeys it holds for
     * the site. With `conditional`, the request waits in the background and the passkeys appear in
     * the autofill of a field marked `autocomplete="… webauthn"`; abort it through `signal` before
     * starting another.
     *
     * With `credentialId`, only that passkey is offered, and a different one is refused before the
     * sign-in is completed: for a page that is signed in already and must not end up signed in as
     * someone else, such as one unlocking after its session expired on a shared device.
     *
     * When the backend asks for PRF (`EnablePrf`) and an `onPrfOutput` is given, the handler gets the
     * passkey's output once the user is signed in, and the returned promise waits for it.
     *
     * Throws PasskeyError on failure (`wrong_passkey` when `credentialId` is given and another passkey answered).
     */
    async signInWithPasskey(
        options: { conditional?: boolean; signal?: AbortSignal; onPrfOutput?: PrfOutputHandler; credentialId?: string } = {},
    ): Promise<void>
    {
        AuthManager._requirePasskeys();

        const begin = await this._postPasskey('/passkey/login/begin') as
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

        const result = await this._postPasskey('/passkey/login/complete', {
            challengeId: begin.challengeId,
            credential:  assertionToJson(credential),
        });
        this._signedIn(result!, credentialId);

        // Only when the backend asked for PRF, as at registration: with EnablePrf off nothing changes.
        if (options.onPrfOutput && prfSaltOf(begin.options))
        {
            const output = prfOutputOf(credential);
            if (output) await options.onPrfOutput(output, bytesToBase64Url(credential.rawId));
        }
    }

    /**
     * The signed-in user's passkeys, oldest first.
     * Calls GET {baseUrl}/passkey/devices. Throws PasskeyError on failure (`sign_in_required`
     * when there is no session).
     */
    async listPasskeys(): Promise<PasskeyDevice[]>
    {
        const data = await this._deviceRequest('GET', '/passkey/devices') as PasskeyDeviceList;
        return data.devices;
    }

    /**
     * Gives one of the signed-in user's passkeys a name, so they can tell them apart. 1 to 64
     * characters. Calls PATCH {baseUrl}/passkey/devices/{credentialId}. Throws PasskeyError on
     * failure (`invalid_name`, `passkey_not_found`).
     */
    async renamePasskey(credentialId: string, name: string): Promise<PasskeyDevice>
    {
        return await this._deviceRequest('PATCH', `/passkey/devices/${encodeURIComponent(credentialId)}`, { name }) as PasskeyDevice;
    }

    /**
     * Removes one of the signed-in user's passkeys. It can no longer sign in, and the sessions it
     * signed in are ended — a device that is still signed in with it is signed out at its next
     * refresh. Calls DELETE {baseUrl}/passkey/devices/{credentialId}. Throws PasskeyError on
     * failure (`passkey_not_found`).
     */
    async removePasskey(credentialId: string): Promise<void>
    {
        await this._deviceRequest('DELETE', `/passkey/devices/${encodeURIComponent(credentialId)}`);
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
    private async _postPasskey(path: string, body?: unknown, options: { authenticated?: boolean } = {}): Promise<unknown>
    {
        const headers = new Headers({ 'Content-Type': 'application/json' });

        // Adding a passkey to the signed-in account: the backend reads the user from the access
        // token, or from its cookie in cookie mode, which credentials: 'include' sends. Through the
        // authenticated fetch, so an access token that expired while the page sat open, or during the
        // prompt, is renewed and the request replayed rather than read as "Sign in first." A sign-in
        // or sign-up has no session to renew and uses a plain fetch.
        const send = options.authenticated ? createAuthenticatedFetch(this) : fetch;
        const res = await send(`${this._baseUrl}${path}`, {
            method:      'POST',
            headers,
            credentials: 'include',
            body:        JSON.stringify(body ?? {}),
        });
        return this._passkeyResult(res);
    }

    /** A request to the signed-in user's passkey list. Through the authenticated fetch, so an
     *  access token that expired while the page sat open is renewed and the request replayed. */
    private async _deviceRequest(method: 'GET' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<unknown>
    {
        const res = await createAuthenticatedFetch(this)(`${this._baseUrl}${path}`, {
            method,
            headers:     body === undefined ? undefined : { 'Content-Type': 'application/json' },
            credentials: 'include',
            body:        body === undefined ? undefined : JSON.stringify(body),
        });
        return this._passkeyResult(res);
    }

    /** The parsed body of a passkey response, null for 204. Throws PasskeyError for a failure. */
    private async _passkeyResult(res: Response): Promise<unknown>
    {
        this._recordLicense(res);

        if (!res.ok)
        {
            const data = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
            throw new PasskeyError(data.error ?? 'passkey_failed', data.message ?? `Passkey request failed (${res.status})`);
        }
        return res.status === 204 ? null : await res.json();
    }

    private _signedIn(data: unknown, credentialId: string): void
    {
        this._deliver(data as TokenResponse);
        AuthManager._rememberPasskeySignIn(credentialId);
    }

    /**
     * Signs in with the access token as the backend delivered it: in the body, or in its cookie. A
     * `redirectUrl` with it is kept for the component that navigates next (takeRedirectUrl), and an
     * answer without one, a refresh among them, leaves none.
     */
    private _deliver(tokens: AccessTokenDelivery & { redirectUrl?: string }): void
    {
        this._redirectUrl = tokens.redirectUrl || undefined;
        if (tokens.accessTokenInCookie)
            this._update({ status: 'authenticated', accessToken: null, accessTokenInCookie: true, error: null });
        else
            this.setTokens({ accessToken: tokens.accessToken });
    }

    /** Remembers the passkey a sign-in was made with, or with null that it was made some other way. */
    private static _rememberPasskeySignIn(credentialId: string | null): void
    {
        try
        {
            if (credentialId) localStorage.setItem(PASSKEY_SIGN_IN_KEY, credentialId);
            else localStorage.removeItem(PASSKEY_SIGN_IN_KEY);
        }
        catch { /* storage blocked: an expired session then falls back to the sign-in screen */ }
    }

    /**
     * Resolves the backend's license state. When no earlier response has reported it, probes
     * GET {baseUrl}/providers, which is public and carries the same header as every endpoint.
     * Concurrent callers share one request. Never rejects: an unreachable backend resolves
     * undefined, and the next call probes again.
     */
    resolveLicenseStatus(): Promise<LicenseStatus | undefined>
    {
        if (this._licenseStatus) return Promise.resolve(this._licenseStatus);
        if (!this._licenseProbe)
        {
            // Cleared in finally (which runs after this assignment) so a failed probe is retried
            // rather than cached as a permanent unknown.
            this._licenseProbe = this._probeLicense().finally(() => { this._licenseProbe = undefined; });
        }
        return this._licenseProbe;
    }

    private async _probeLicense(): Promise<LicenseStatus | undefined>
    {
        try
        {
            const res = await fetch(`${this._baseUrl}/providers`);
            this._recordLicense(res);
        }
        catch
        {
            // An unreachable backend says nothing about the license. Leave the status unknown so
            // no attribution is shown for a failure that is not a licensing problem.
        }
        return this._licenseStatus;
    }

    /**
     * Records the license state carried on an AuthStack response.
     * A missing or unrecognised header counts as unregistered only on a successful response. The
     * backend sets the header itself, so a 2xx without it was either never licensed or had the
     * header stripped on the way, while an error page from a proxy or load balancer says nothing
     * about the license and must not put attribution on a licensed site during an outage.
     */
    private _recordLicense(res: Response): void
    {
        const reported = res.headers?.get(LICENSE_HEADER)?.trim().toLowerCase();
        let next: LicenseStatus | undefined;
        if (reported === 'ok' || reported === 'unregistered' || reported === 'expired')
            next = reported;
        else if (res.ok)
            next = 'unregistered';

        if (!next || next === this._licenseStatus) return;
        this._licenseStatus = next;
        // A separate event from 'change' so auth-state listeners are not woken by license updates.
        this.dispatchEvent(new Event('license'));
    }

    private _update(next: AuthState): void
    {
        this._state = next;
        this._generation++;
        this.dispatchEvent(new Event('change'));
    }
}

/** Singleton instance. Configure once via authManager.configure(...) during app init. */
export const authManager = new AuthManager();

/**
 * Returns a `fetch`-compatible function that attaches the current access token as a
 * Bearer header and automatically retries once after a silent /refresh when the server
 * responds with 401. Use this instead of bare `fetch` for authenticated API calls so
 * short-lived access tokens are renewed transparently.
 *
 * Takes a `Request` as well as a URL: its headers are kept, and its body is sent again on the retry.
 * When the access token is in a cookie, the cookie is what authenticates the call, so the request
 * is made with `credentials: 'include'` unless the caller chose otherwise; a cross-origin API never
 * gets the cookie without it.
 */
export function createAuthenticatedFetch(
    manager: AuthManager = authManager,
): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
{
    return async (input, init) =>
    {
        // A Request's body can be read once, so the retry sends a copy made before the first send.
        const retryInput = isRequest(input) ? input.clone() : input;

        const res = await fetch(input, authorized(input, init, manager));

        if (res.status !== 401) return res;

        // 401: attempt a silent token refresh, then replay the request once.
        // If refresh fails (session expired, network error) we propagate the original 401
        // rather than throwing, so callers can handle redirect-to-login consistently.
        try
        {
            await manager.refreshTokens();
        }
        catch
        {
            return res;
        }

        return fetch(retryInput, authorized(retryInput, init, manager));
    };
}

function isRequest(input: RequestInfo | URL): input is Request
{
    return typeof Request !== 'undefined' && input instanceof Request;
}

// The init for one send. `fetch` replaces a Request's headers when the init has any, so the headers to
// add the token to are the init's, or else the Request's own. Read from the manager each time, so the
// retry carries the renewed token.
function authorized(input: RequestInfo | URL, init: RequestInit | undefined, manager: AuthManager): RequestInit
{
    const headers = new Headers(init?.headers ?? (isRequest(input) ? input.headers : undefined));
    const token = manager.accessToken;
    // Cookie mode has no token for the page to send.
    if (token) headers.set('Authorization', `Bearer ${token}`);

    return { ...init, headers, ...cookieCredentials(input, init, manager) };
}

// In cookie mode the cookie is the only credential, so the call sends it. The caller's own choice
// stands, and so does a Request's: 'same-origin' is only the default it has when nobody chose.
function cookieCredentials(
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    manager: AuthManager,
): { credentials: RequestCredentials } | undefined
{
    if (init?.credentials || !manager.accessTokenInCookie) return undefined;
    if (isRequest(input) && input.credentials !== 'same-origin') return undefined;
    return { credentials: 'include' };
}
