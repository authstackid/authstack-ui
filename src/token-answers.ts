import type { ErrorCode, ErrorResponse, ExchangeResponse, TokenResponse } from './contract.js';
import type { LicenseTracker } from './license.js';
import { message } from './messages.js';
import type { AuthSession, AuthState } from './session.js';

export interface RegistrationInfo {
    email: string;
    name?: string;
}

export type ExchangeResult =
    | { status: 'ok' }
    | { status: 'registration_required'; info: RegistrationInfo; state: string };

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

// What a body that is not AuthStack's JSON reads as, such as a dev server's HTML page for an unknown
// route, which almost always means `baseUrl` does not point at AuthStack. It is a note for the developer,
// so it stays English and is no message key. An answer that is AuthStack's JSON and still no sign-in, and
// a refusal with no message of its own, are worded by `messages.ts` (`server.*`), since a person reads them.
const UNREADABLE_ANSWER = 'The server sent an answer this page could not read. Check that baseUrl points at AuthStack.';

// Holds the id of the passkey the last sign-in in this browser was made with, while it was by passkey.
// The session's method isn't visible to the page, and an expired session is gone from the backend, so
// this is what tells the resume check to open the passkey prompt rather than the sign-in screen, and
// which passkey to ask for: the prompt offers that one only, so another person's passkey on a shared
// device cannot unlock the page. It only picks the prompt: it never grants access.
const PASSKEY_SIGN_IN_KEY = 'authstack_passkey_sign_in';

/**
 * The JSON body of a 2xx answer, or an Error when it is not an object. The license is recorded
 * only once the body has read: a 2xx that is not JSON, such as a dev server's HTML page, did not
 * come from AuthStack, and the license header missing from it says nothing about the license.
 *
 * @param unreadable makes the error for a body that is not an object from the note for the
 *   developer: a plain Error, unless the caller's calls all reject with one kind, as the passkey
 *   calls do with PasskeyError
 */
export async function readAnswer<T extends object>(
    res: Response,
    license: LicenseTracker,
    unreadable: (note: string) => Error = note => new Error(note),
): Promise<T>
{
    let data: unknown;
    try
    {
        data = await res.json();
    }
    catch
    {
        throw unreadable(UNREADABLE_ANSWER);
    }
    if (typeof data !== 'object' || data === null) throw unreadable(UNREADABLE_ANSWER);

    license.record(res);
    return data as T;
}

// A sign-in or a refresh is complete when the answer holds the access token or says it is in the
// cookie, and its status, when it has one, is `ok`. A `pending` or `failed` in a 200 is not a session.
// `incomplete` makes the error from the `server.incomplete` text: a plain Error, unless the caller's
// calls all reject with one kind, as the passkey calls do with PasskeyError.
export function requireCompleted(data: object, incomplete: (text: string) => Error = text => new Error(text)): void
{
    const { status, accessToken, accessTokenInCookie } = data as { status?: unknown; accessToken?: unknown; accessTokenInCookie?: unknown };
    const delivered = accessTokenInCookie === true || (typeof accessToken === 'string' && accessToken !== '');
    if (!delivered || (status !== undefined && status !== 'ok')) throw incomplete(message('server.incomplete'));
}

/**
 * Signs in with the access token as the backend delivered it: in the body, or in its cookie. This is
 * the one place that tells the two apart. A `redirectUrl` with it is kept for the component that
 * navigates next (`takeRedirectUrl`), and an answer without one, a refresh among them, leaves none.
 */
export function deliver(session: AuthSession, answer: TokenResponse): void
{
    const next: AuthState = answer.accessTokenInCookie
        ? { status: 'authenticated', accessToken: null, accessTokenInCookie: true, error: null }
        : { status: 'authenticated', accessToken: answer.accessToken, accessTokenInCookie: false, error: null };
    session.signedIn(next, answer.redirectUrl || undefined);
}

/**
 * Signs in with a sign-in's answer, as `deliver` does, and remembers the passkey the sign-in was made
 * with, or with null that it was made some other way.
 */
export function completeSignIn(session: AuthSession, answer: TokenResponse, passkeyId: string | null): void
{
    deliver(session, answer);
    try
    {
        if (passkeyId) localStorage.setItem(PASSKEY_SIGN_IN_KEY, passkeyId);
        else localStorage.removeItem(PASSKEY_SIGN_IN_KEY);
    }
    catch { /* storage blocked: an expired session then falls back to the sign-in screen */ }
}

/** The id of the passkey the last sign-in in this browser was made with, or null when it was by something else. */
export function lastPasskeyCredentialId(): string | null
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

/** The sign-ins that end in a token answer: a nonce exchange, a magic link and a registration. See AuthManager for each. */
export class TokenAnswers
{
    /** @param _baseUrl the backend's base URL, read for each request */
    constructor(
        private readonly _session: AuthSession,
        private readonly _license: LicenseTracker,
        private readonly _baseUrl: () => string,
    )
    {
    }

    async exchangeNonce(nonce: string): Promise<ExchangeResult>
    {
        this._session.update({ ...this._session.state, status: 'pending', error: null });

        try
        {
            const res = await this._postExchange(nonce);

            if (!res.ok)
            {
                const body = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
                throw new Error(body.message ?? message('server.exchange_failed', { status: String(res.status) }));
            }

            const data = await readAnswer<ExchangeResponse>(res, this._license);

            if (data.status === 'registration_required')
            {
                this._session.update({ ...this._session.state, status: 'idle', error: null });
                return { status: 'registration_required', info: { email: data.email!, name: data.name }, state: nonce };
            }

            requireCompleted(data);
            completeSignIn(this._session, data, null);
        }
        catch (err)
        {
            this._failSignIn(err);
            throw err;
        }

        return { status: 'ok' };
    }

    async verifyMagicLink(token: string): Promise<void>
    {
        this._session.update({ ...this._session.state, status: 'pending', error: null });

        try
        {
            const res = await fetch(`${this._baseUrl()}/magic-link/verify`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ token }),
            });

            if (!res.ok)
            {
                this._license.record(res);
                const body = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
                throw new MagicLinkError(body.error, body.message ?? message('server.link_failed', { status: String(res.status) }));
            }

            const data = await readAnswer<TokenResponse>(res, this._license);
            requireCompleted(data);
            completeSignIn(this._session, data, null);
        }
        catch (err)
        {
            this._failSignIn(err);
            throw err;
        }
    }

    async getRegistrationInfo(state: string): Promise<RegistrationInfo>
    {
        const res = await this._postExchange(state);

        if (!res.ok)
        {
            const body = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
            throw new Error(body.message ?? message('server.exchange_failed', { status: String(res.status) }));
        }

        const data = await readAnswer<ExchangeResponse>(res, this._license);
        if (data.status !== 'registration_required')
            throw new Error(message('register.not_found'));
        // email is absent when the page was refreshed — the server only reveals it once.
        if (!data.email)
            throw new Error(message('register.refreshed'));

        return { email: data.email, name: data.name };
    }

    async register(state: string, name: string): Promise<void>
    {
        const res = await fetch(`${this._baseUrl()}/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ state, name }),
        });

        if (!res.ok)
        {
            this._license.record(res);
            const body = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
            throw new Error(body.message ?? message('server.registration_failed', { status: String(res.status) }));
        }

        const data = await readAnswer<TokenResponse>(res, this._license);
        requireCompleted(data);
        completeSignIn(this._session, data, null);
    }

    /** POST /exchange. The nonce is in the body, never the URL, so no request log holds it. */
    private async _postExchange(nonce: string): Promise<Response>
    {
        const res = await fetch(`${this._baseUrl()}/exchange`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ state: nonce }),
        });
        // A 2xx is recorded once its body has read (readAnswer). An error answer has no body worth
        // reading for this, and the license header on it is all it can say.
        if (!res.ok) this._license.record(res);
        return res;
    }

    // A sign-in that failed on the way, for a reason of this page's own (no network, an unreadable
    // answer) as well as a refusal: it ends in `error`, never stays at `pending`.
    private _failSignIn(err: unknown): void
    {
        this._session.update({ ...this._session.state, status: 'error', error: err instanceof Error ? err.message : String(err) });
    }
}
