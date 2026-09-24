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

interface AuthManagerConfig {
    baseUrl: string;
}

// Every AuthStack endpoint sets this header, and the backend exposes it through CORS so
// cross-origin apps can read it.
const LICENSE_HEADER = 'X-AuthStack';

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
        this._update({ status: 'idle', accessToken: null, accessTokenInCookie: false, error: null });
    }

    /** Restores the access token from persistent storage (e.g. sessionStorage in MPA mode). */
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
     * Exchanges a one-time nonce (from the /auth/callback URL) for tokens or registration info.
     * Calls GET {baseUrl}/exchange?state=<nonce>.
     * Returns { status: 'ok' } on successful sign-in, or { status: 'registration_required', ... }
     * when the user has not yet registered. Throws on network/server failure.
     */
    async exchangeNonce(nonce: string): Promise<ExchangeResult>
    {
        this._update({ ...this._state, status: 'pending', error: null });

        const url = `${this._baseUrl}/exchange?state=${encodeURIComponent(nonce)}`;
        const res = await fetch(url, { credentials: 'include' });
        this._recordLicense(res);

        if (!res.ok)
        {
            const body = await res.json().catch(() => ({})) as { message?: string };
            const message = body.message ?? `Exchange failed (${res.status})`;
            this._update({ ...this._state, status: 'error', error: message });
            throw new Error(message);
        }

        const data = await res.json() as { status: string; accessToken?: string; accessTokenInCookie?: boolean; email?: string; name?: string };

        if (data.status === 'registration_required')
        {
            this._update({ ...this._state, status: 'idle', error: null });
            return { status: 'registration_required', info: { email: data.email!, name: data.name }, state: nonce };
        }

        if (data.accessTokenInCookie)
            this._update({ status: 'authenticated', accessToken: null, accessTokenInCookie: true, error: null });
        else
            this.setTokens({ accessToken: data.accessToken! });
        return { status: 'ok' };
    }

    /**
     * Fetches registration info for a pending state nonce.
     * Calls GET {baseUrl}/exchange?state=<nonce> and expects registration_required status.
     * Throws if the state has expired or is not in a registration_required state.
     */
    async getRegistrationInfo(state: string): Promise<RegistrationInfo>
    {
        const url = `${this._baseUrl}/exchange?state=${encodeURIComponent(state)}`;
        const res = await fetch(url, { credentials: 'include' });
        this._recordLicense(res);

        if (!res.ok)
        {
            const body = await res.json().catch(() => ({})) as { message?: string };
            throw new Error(body.message ?? `Exchange failed (${res.status})`);
        }

        const data = await res.json() as { status: string; email?: string; name?: string };
        if (data.status !== 'registration_required')
            throw new Error('Registration state not found or expired.');
        // email is absent when the page was refreshed — the server only reveals it once.
        if (!data.email)
            throw new Error('Registration page was refreshed. Please sign in again to continue.');

        return { email: data.email, name: data.name };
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
        this._recordLicense(res);

        if (!res.ok)
        {
            const body = await res.json().catch(() => ({})) as { message?: string };
            throw new Error(body.message ?? `Registration failed (${res.status})`);
        }

        const regData = await res.json() as { accessToken?: string; accessTokenInCookie?: boolean };
        if (regData.accessTokenInCookie)
            this._update({ status: 'authenticated', accessToken: null, accessTokenInCookie: true, error: null });
        else
            this.setTokens(regData as TokenPair);
    }

    /**
     * Rotates the session. Calls POST {baseUrl}/refresh — the HttpOnly session cookie
     * is sent automatically by the browser. Throws on failure.
     *
     * Also updates `ready` so MPA pages can await session hydration without coordinating
     * their own promise — just call refreshTokens() on page load and check authManager.ready.
     */
    refreshTokens(): Promise<void>
    {
        const op = this._doRefresh();
        // Store a non-rejecting mirror so .ready consumers never need .catch().
        // _ready is set synchronously before the first await, so callers that check
        // .ready immediately after calling refreshTokens() see the pending operation.
        this._ready = op.then(() => {}, () => {});
        return op;
    }

    private async _doRefresh(): Promise<void>
    {
        const res = await fetch(`${this._baseUrl}/refresh`, {
            method: 'POST',
            credentials: 'include',
        });
        this._recordLicense(res);

        if (!res.ok)
        {
            const body = await res.json().catch(() => ({})) as { message?: string };
            const message = body.message ?? `Refresh failed (${res.status})`;
            this._update({ status: 'error', accessToken: null, accessTokenInCookie: false, error: message });
            throw new Error(message);
        }

        const refreshData = await res.json() as { accessToken?: string; accessTokenInCookie?: boolean };
        if (refreshData.accessTokenInCookie)
            this._update({ status: 'authenticated', accessToken: null, accessTokenInCookie: true, error: null });
        else
            this.setTokens(refreshData as TokenPair);
    }

    /**
     * Revokes the current session. Calls POST {baseUrl}/logout — the HttpOnly session
     * cookie is sent automatically and cleared by the server response.
     * Always clears local state regardless of server response.
     */
    async logout(): Promise<void>
    {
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
 */
export function createAuthenticatedFetch(
    manager: AuthManager = authManager,
): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
{
    return async (input, init) =>
    {
        const token = manager.accessToken;

        // Build headers with Bearer token when present (cookie-mode has no JS token)
        const headers = new Headers(init?.headers);
        if (token) headers.set('Authorization', `Bearer ${token}`);

        const res = await fetch(input, { ...init, headers });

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

        const newToken = manager.accessToken;
        const retryHeaders = new Headers(init?.headers);
        if (newToken) retryHeaders.set('Authorization', `Bearer ${newToken}`);

        return fetch(input, { ...init, headers: retryHeaders });
    };
}
