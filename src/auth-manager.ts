import { authenticatedFetch } from './authenticated-fetch.js';
import { PasskeyError } from './ceremony.js';
import type { PasskeyDevice } from './contract.js';
import { LicenseTracker, type LicenseStatus } from './license.js';
import { PasskeyClient, type PasskeyRegistration } from './passkey-client.js';
import type { PrfOutputHandler } from './prf.js';
import { AuthSession, RefreshError, type AuthState } from './session.js';
import { lastPasskeyCredentialId, MagicLinkError, TokenAnswers, type ExchangeResult, type RegistrationInfo } from './token-answers.js';

// The parts of AuthManager hold these errors and types, and each is exported from here too, where it
// always was. PasskeyError lives with the prompt it describes, and PasskeyDevice is the contract's.
export { MagicLinkError, PasskeyError, RefreshError };
export type { AuthState, ExchangeResult, LicenseStatus, PasskeyDevice, PasskeyRegistration, RegistrationInfo };

export interface AuthUser {
    sub:    string;
    email?: string;
    name?:  string;
    [claim: string]: unknown;
}

export interface TokenPair {
    accessToken: string;
}

interface AuthManagerConfig {
    baseUrl: string;
}

// ── AuthManager ───────────────────────────────────────────────────────────────

// The public face of four parts, each in a file of its own: the session and its refresh (session.ts),
// the sign-ins that answer with a token (token-answers.ts), the passkey client (passkey-client.ts) and
// the license (license.ts).
export class AuthManager extends EventTarget
{
    private _baseUrl = '';
    // A separate event from 'change' so auth-state listeners are not woken by license updates.
    private readonly _license = new LicenseTracker(() => this._baseUrl, () => this.dispatchEvent(new Event('license')));
    private readonly _session = new AuthSession(this._license, () => this._baseUrl, () => this.dispatchEvent(new Event('change')));
    private readonly _answers = new TokenAnswers(this._session, this._license, () => this._baseUrl);
    private readonly _passkeys = new PasskeyClient(this._session, this._license, () => this._baseUrl, authenticatedFetch(this));

    // display only — server is the source of truth for authorization;
    // never gate access decisions on the client-side JWT payload.
    get user(): AuthUser | null
    {
        const token = this._session.state.accessToken;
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

    get accessToken(): string | null { return this._session.state.accessToken; }
    get accessTokenInCookie(): boolean { return this._session.state.accessTokenInCookie; }
    get status(): AuthState['status'] { return this._session.state.status; }
    get isAuthenticated(): boolean { return this._session.state.status === 'authenticated'; }
    get error(): string | null { return this._session.state.error; }
    get state(): Readonly<AuthState> { return { ...this._session.state }; }
    /** True when the last sign-in in this browser was by passkey. A hint kept in localStorage, so false when storage is blocked. */
    get lastSignInWasPasskey(): boolean
    {
        return this.lastPasskeyCredentialId !== null;
    }
    /** The id of the passkey the last sign-in in this browser was made with, or null when it was by something else. */
    get lastPasskeyCredentialId(): string | null { return lastPasskeyCredentialId(); }
    /** License state last reported by the backend, or undefined until a response has reported it. */
    get licenseStatus(): LicenseStatus | undefined { return this._license.status; }

    /**
     * Resolves when the most recent refreshTokens() call settles.
     * Use this on MPA pages to wait for session hydration before reading auth state —
     * calling getUser() synchronously races the async refresh and always sees no token.
     *
     * @example
     *   authManager.ready.then(() => { if (!getUser()) navigate('/'); });
     */
    get ready(): Promise<void> { return this._session.ready; }

    configure(config: string | AuthManagerConfig): void
    {
        this._baseUrl = (typeof config === 'string' ? config : config.baseUrl).replace(/\/$/, '');
    }

    /** Clears auth state without a network call. */
    clearAuth(): void
    {
        this._session.clear();
    }

    /**
     * The destination the backend chose for the sign-in that just completed, such as the
     * `redirectUrl` a sign-in hook returns, or undefined when it chose none. Read once: the components
     * take it to navigate after a sign-in, and a later call gets nothing. It is the backend's word and
     * not yet checked, so a page that navigates to it passes it through `followableRedirect` first.
     */
    takeRedirectUrl(): string | undefined
    {
        return this._session.takeRedirectUrl();
    }

    /**
     * Puts an access token the app already holds back into the state, such as one that another part of
     * the same page passed on. Do not keep the token in `sessionStorage` or `localStorage` to call this
     * on the next page: any script on the page can read both. A page that loads fresh gets its token
     * from `refreshTokens()`, which needs only the HttpOnly session cookie.
     */
    restoreSession(tokens: { accessToken?: string | null }): void
    {
        const at = tokens.accessToken ?? this._session.state.accessToken;
        if (!at) return;
        this._session.update({ status: 'authenticated', accessToken: at, accessTokenInCookie: false, error: null });
    }

    /** Updates the access token directly (e.g. after re-auth in base query). */
    setTokens(tokens: TokenPair): void
    {
        this._session.update({ status: 'authenticated', accessToken: tokens.accessToken, accessTokenInCookie: false, error: null });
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
    exchangeNonce(nonce: string): Promise<ExchangeResult>
    {
        return this._answers.exchangeNonce(nonce);
    }

    /**
     * Signs in with a magic link's token, read from the callback URL's fragment. Calls
     * POST {baseUrl}/magic-link/verify with { token }, which answers as a completed /exchange does:
     * the session cookie is set and the access token comes back. Throws a MagicLinkError carrying the
     * backend's error code when the link is refused.
     */
    verifyMagicLink(token: string): Promise<void>
    {
        return this._answers.verifyMagicLink(token);
    }

    /**
     * Fetches registration info for a pending state nonce.
     * Calls POST {baseUrl}/exchange with { state } and expects registration_required status.
     * Throws if the state has expired or is not in a registration_required state.
     */
    getRegistrationInfo(state: string): Promise<RegistrationInfo>
    {
        return this._answers.getRegistrationInfo(state);
    }

    /**
     * Submits the registration form. Calls POST {baseUrl}/register with { state, name }.
     * Sets auth tokens on success. Throws on failure.
     */
    register(state: string, name: string): Promise<void>
    {
        return this._answers.register(state, name);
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
        return this._session.refresh();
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
        await this._session.end();
        this.clearAuth();
    }

    /**
     * Emails a 6-digit code that proves the address, for passkey sign-up.
     * Calls POST {baseUrl}/passkey/register/code. The backend answers the same for every address.
     * Throws PasskeyError (`rate_limited`, `invalid_email`) on failure.
     */
    requestPasskeyCode(email: string): Promise<void>
    {
        return this._passkeys.requestCode(email);
    }

    /**
     * Registers a passkey on this device. With an email and its code it signs the user in — a new
     * account, or a returning user getting back in on a new device. With neither it adds the
     * passkey to the signed-in user's account. Shows the browser's passkey prompt in between.
     *
     * When the backend asks for PRF (`EnablePrf`) and a `prfOutputHandler` is given, the handler gets the
     * passkey's output once the passkey is registered. An authenticator that returns only "PRF is
     * on" at creation costs one more prompt, for the output; if the person dismisses it the
     * registration still stands and the handler isn't called.
     *
     * Throws PasskeyError on failure.
     */
    registerPasskey(
        proof?: { email: string; code: string },
        options: { prfOutputHandler?: PrfOutputHandler } = {},
    ): Promise<PasskeyRegistration>
    {
        return this._passkeys.register(proof, options);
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
     * When the backend asks for PRF (`EnablePrf`) and a `prfOutputHandler` is given, the handler gets the
     * passkey's output once the user is signed in, and the returned promise waits for it.
     *
     * When the backend answers `passkey_unknown`, the browser is told that passkey is unknown, where
     * it has the WebAuthn signal API, so it stops offering it.
     *
     * Throws PasskeyError on failure (`wrong_passkey` when `credentialId` is given and another passkey answered).
     */
    signInWithPasskey(
        options: { conditional?: boolean; signal?: AbortSignal; prfOutputHandler?: PrfOutputHandler; credentialId?: string } = {},
    ): Promise<void>
    {
        return this._passkeys.signIn(options);
    }

    /**
     * The signed-in user's passkeys, oldest first.
     * Calls GET {baseUrl}/passkey/devices. Throws PasskeyError on failure (`sign_in_required`
     * when there is no session).
     *
     * Where the browser has the WebAuthn signal API and the backend sends its `rpId` and `userId`,
     * the browser is told which passkeys the backend holds, so it stops offering one that was removed.
     */
    listPasskeys(): Promise<PasskeyDevice[]>
    {
        return this._passkeys.list();
    }

    /**
     * Gives one of the signed-in user's passkeys a name, so they can tell them apart. 1 to 64
     * characters. Calls PATCH {baseUrl}/passkey/devices/{credentialId}. Throws PasskeyError on
     * failure (`invalid_name`, `passkey_not_found`).
     */
    renamePasskey(credentialId: string, name: string): Promise<PasskeyDevice>
    {
        return this._passkeys.rename(credentialId, name);
    }

    /**
     * Removes one of the signed-in user's passkeys. It can no longer sign in, and the sessions it
     * signed in are ended — a device that is still signed in with it is signed out at its next
     * refresh. Calls DELETE {baseUrl}/passkey/devices/{credentialId}. Throws PasskeyError on
     * failure (`passkey_not_found`). Where `listPasskeys` told the browser which passkeys the
     * backend holds, the browser is told again, from a fresh read of the list.
     */
    removePasskey(credentialId: string): Promise<void>
    {
        return this._passkeys.remove(credentialId);
    }

    /**
     * Resolves the backend's license state. When no earlier response has reported it, probes
     * GET {baseUrl}/providers, which is public and carries the same header as every endpoint.
     * Concurrent callers share one request. Never rejects: an unreachable backend resolves
     * undefined, and the next call probes again.
     */
    resolveLicenseStatus(): Promise<LicenseStatus | undefined>
    {
        return this._license.resolve();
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
    return authenticatedFetch(manager);
}
