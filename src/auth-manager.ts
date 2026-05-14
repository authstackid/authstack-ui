// ── Types ────────────────────────────────────────────────────────────────────

export interface AuthState {
    status: 'idle' | 'pending' | 'authenticated' | 'error';
    accessToken: string | null;
    refreshToken: string | null;
    error: string | null;
}

export interface TokenPair {
    accessToken: string;
    /** Absent when the server is configured to use HttpOnly cookie refresh tokens. */
    refreshToken?: string;
}

export interface AuthStackConfig {
    apiBase: string;
    /** Set to true when the backend uses HttpOnly cookie refresh tokens. Default: false. */
    cookieRefresh?: boolean;
}

// ── AuthManager ───────────────────────────────────────────────────────────────

export class AuthManager extends EventTarget
{
    private _state: AuthState = {
        status: 'idle',
        accessToken: null,
        refreshToken: null,
        error: null,
    };
    private _apiBase = '';
    private _cookieRefresh = false;

    get accessToken(): string | null { return this._state.accessToken; }
    get refreshToken(): string | null { return this._state.refreshToken; }
    get status(): AuthState['status'] { return this._state.status; }
    get isAuthenticated(): boolean { return this._state.status === 'authenticated'; }
    get error(): string | null { return this._state.error; }
    get state(): Readonly<AuthState> { return { ...this._state }; }

    /**
     * Configures the auth manager. Call once during app initialisation.
     * Accepts either a plain API base URL string or an AuthStackConfig object.
     */
    configure(config: string | AuthStackConfig): void
    {
        if (typeof config === 'string')
        {
            this._apiBase = config.replace(/\/$/, '');
        }
        else
        {
            this._apiBase = config.apiBase.replace(/\/$/, '');
            this._cookieRefresh = config.cookieRefresh ?? false;
        }
    }

    /** Clears auth state without a network call. */
    clearAuth(): void
    {
        this._update({ status: 'idle', accessToken: null, refreshToken: null, error: null });
    }

    /** Updates tokens directly (e.g. after re-auth in base query). */
    setTokens(tokens: TokenPair): void
    {
        this._update({
            status: 'authenticated',
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken !== undefined
                ? tokens.refreshToken
                : this._state.refreshToken,
            error: null,
        });
    }

    /**
     * Exchanges a one-time nonce (from the /auth/callback URL) for tokens.
     * Calls GET {apiBase}/exchange?state=<nonce>.
     * Throws on failure — the error message is also stored in state.
     */
    async exchangeNonce(nonce: string): Promise<void>
    {
        this._update({ ...this._state, status: 'pending', error: null });

        const url = `${this._apiBase}/exchange?state=${encodeURIComponent(nonce)}`;
        const res = await fetch(url, { credentials: 'include' });

        if (!res.ok)
        {
            const body = await res.json().catch(() => ({})) as { message?: string };
            const message = body.message ?? `Exchange failed (${res.status})`;
            this._update({ ...this._state, status: 'error', error: message });
            throw new Error(message);
        }

        this.setTokens(await res.json() as TokenPair);
    }

    /**
     * Rotates the refresh token. Calls POST {apiBase}/refresh.
     * In cookie mode the refresh token is sent automatically as an HttpOnly cookie.
     * Throws on failure — tokens are cleared and status set to error.
     */
    async refreshTokens(): Promise<void>
    {
        if (!this._cookieRefresh && !this._state.refreshToken)
        {
            throw new Error('No refresh token available.');
        }

        const res = await fetch(`${this._apiBase}/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: this._cookieRefresh
                ? '{}'
                : JSON.stringify({ refreshToken: this._state.refreshToken }),
        });

        if (!res.ok)
        {
            const body = await res.json().catch(() => ({})) as { message?: string };
            const message = body.message ?? `Refresh failed (${res.status})`;
            this._update({ status: 'error', accessToken: null, refreshToken: null, error: message });
            throw new Error(message);
        }

        this.setTokens(await res.json() as TokenPair);
    }

    /**
     * Revokes the current session. Calls POST {apiBase}/logout.
     * In cookie mode the refresh token is sent automatically as an HttpOnly cookie.
     * Always clears local state regardless of server response.
     */
    async logout(): Promise<void>
    {
        if (!this._cookieRefresh && !this._state.refreshToken)
        {
            this.clearAuth();
            return;
        }

        // Best-effort — we clear state regardless of outcome
        await fetch(`${this._apiBase}/logout`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: this._cookieRefresh
                ? '{}'
                : JSON.stringify({ refreshToken: this._state.refreshToken }),
        }).catch(() => undefined);

        this.clearAuth();
    }

    private _update(next: AuthState): void
    {
        this._state = next;
        this.dispatchEvent(new Event('change'));
    }
}

/** Singleton instance. Configure once via authManager.configure(...) during app init. */
export const authManager = new AuthManager();
