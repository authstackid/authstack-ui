import type { ErrorResponse, RefreshResponse } from './contract.js';
import type { LicenseTracker } from './license.js';
import { deliver, readAnswer, requireCompleted } from './token-answers.js';

export interface AuthState {
    status: 'idle' | 'pending' | 'authenticated' | 'error';
    accessToken: string | null;
    accessTokenInCookie: boolean;
    error: string | null;
}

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

// How long logout() waits for a refresh already in flight before it aborts it, so a request that
// hangs cannot keep a person from signing out.
const LOGOUT_REFRESH_WAIT_MS = 5000;

/**
 * The auth state, and the one refresh at a time that renews it, for AuthManager. Every change to the
 * state starts a new generation, and a refresh's answer counts only in the generation it began in.
 */
export class AuthSession
{
    private _state: AuthState = {
        status: 'idle',
        accessToken: null,
        accessTokenInCookie: false,
        error: null,
    };
    // Counts the changes made to _state. A refresh remembers the count it began under, and its answer
    // is applied only if the count is unchanged when it arrives: a sign-out, a sign-in or a newer
    // token has moved the state past the session that refresh was about.
    private _generation = 0;
    // Resolves when the most recent refresh() call settles (success or failure).
    // Never rejects — consumers use .then(checkAuth) without needing .catch().
    // Initialized to a resolved promise so pages that never call refresh don't hang.
    private _ready: Promise<void> = Promise.resolve();
    // The refresh in flight, shared by every caller that asks meanwhile, with the generation it began
    // under. The controller is what end() uses to abort one that hangs.
    private _refreshing: { promise: Promise<void>; generation: number; abort: AbortController } | undefined = undefined;
    // The destination the backend chose for the sign-in that just completed (a hook's redirectUrl),
    // until a component takes it to navigate there.
    private _redirectUrl: string | undefined = undefined;

    /**
     * @param _license records the license on the answers to the refresh and the sign-out
     * @param _baseUrl the backend's base URL, read for each request
     * @param _onChange called after each change to the state
     */
    constructor(
        private readonly _license: LicenseTracker,
        private readonly _baseUrl: () => string,
        private readonly _onChange: () => void,
    )
    {
    }

    get state(): Readonly<AuthState> { return this._state; }

    /** Resolves when the most recent refresh() call settles. Never rejects. */
    get ready(): Promise<void> { return this._ready; }

    /** Moves to `next`. A refresh that began before no longer counts. */
    update(next: AuthState): void
    {
        this._state = next;
        this._generation++;
        this._onChange();
    }

    /** Moves to `next`, a completed sign-in, and keeps the destination the backend chose for it, or none. */
    signedIn(next: AuthState, redirectUrl: string | undefined): void
    {
        this._redirectUrl = redirectUrl;
        this.update(next);
    }

    /** The destination of the sign-in that just completed, once. See AuthManager.takeRedirectUrl. */
    takeRedirectUrl(): string | undefined
    {
        const url = this._redirectUrl;
        this._redirectUrl = undefined;
        return url;
    }

    /** Signed out, without a network call: no token and no destination. */
    clear(): void
    {
        this._redirectUrl = undefined;
        this.update({ status: 'idle', accessToken: null, accessTokenInCookie: false, error: null });
    }

    /** Rotates the session with POST {baseUrl}/refresh, one refresh at a time. See AuthManager.refreshTokens. */
    refresh(): Promise<void>
    {
        // A refresh that began before the state last changed is not joined: its answer will be
        // dropped, and a caller that asked for a fresh token after the change must not get that.
        let refreshing = this._refreshing;
        if (!refreshing || refreshing.generation !== this._generation)
        {
            const generation = this._generation;
            const abort = new AbortController();
            // The slot is cleared when this refresh settles, unless a newer one has taken it.
            const promise = this._refresh(generation, abort.signal)
                .finally(() => { if (this._refreshing === refreshing) this._refreshing = undefined; });
            refreshing = this._refreshing = { promise, generation, abort };
        }

        const op = refreshing.promise;
        // Store a non-rejecting mirror so .ready consumers never need .catch().
        // _ready is set synchronously before the first await, so callers that check
        // .ready immediately after calling refresh() see the pending operation.
        this._ready = op.then(() => {}, () => {});
        return op;
    }

    private async _refresh(generation: number, signal: AbortSignal): Promise<void>
    {
        // A request that never reaches the backend rejects here, and the state stays as it was: nothing
        // said the session is gone, and an offline phone must not lose it.
        const res = await fetch(`${this._baseUrl()}/refresh`, {
            method: 'POST',
            credentials: 'include',
            signal,
        });

        if (!res.ok)
        {
            this._license.record(res);
            const body = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
            // The answer is about a session the state has left behind: not an error of the one it is in now.
            if (generation !== this._generation) return;

            const message = body.message ?? `Refresh failed (${res.status})`;
            this.update({ status: 'error', accessToken: null, accessTokenInCookie: false, error: message });
            throw new RefreshError(res.status, message);
        }

        // An answer that is not AuthStack's, or has no token, throws and leaves the state as it was, for
        // the same reason.
        const data = await readAnswer<RefreshResponse>(res, this._license);
        if (generation !== this._generation) return;

        requireCompleted(data);
        deliver(this, data);
    }

    /**
     * Ends the session on the backend with POST {baseUrl}/logout, best-effort, and leaves the local
     * state to the caller. A refresh already in flight settles first, so the sign-out carries the
     * cookie that refresh set and ends the session it made; one that hangs for more than a few
     * seconds is aborted. Whatever it answers is dropped, so it cannot sign anyone in again.
     */
    async end(): Promise<void>
    {
        // From here a refresh already in flight no longer counts: it began for a session being ended.
        this._generation++;
        await this._settleRefresh();

        try
        {
            const res = await fetch(`${this._baseUrl()}/logout`, {
                method: 'POST',
                credentials: 'include',
            });
            this._license.record(res);
        }
        catch { /* best-effort — the caller clears the state regardless */ }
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
}
