// Shared bearer-token/fetch state for every admin page component. A single instance so the shell
// and each page it renders share one in-memory token instead of each re-deriving it.

export type JsonResult<T> =
    | { ok: true; data: T }
    | { ok: false; status: number };

class AdminApi
{
    private _apiBase = '';
    private _token: string | null = null;

    /** Deep links land here as {apiBase}/admin/whatever — everything before /admin is the
     *  AuthStack route prefix this page's own API lives under. */
    init(): void
    {
        const adminIndex = location.pathname.indexOf('/admin');
        this._apiBase = adminIndex === -1 ? '' : location.pathname.slice(0, adminIndex);
    }

    get apiBase(): string
    {
        return this._apiBase;
    }

    /** POSTs {apiBase}/refresh — scoped to {prefix}/, so the app's own refresh cookie reaches it —
     *  and stores the returned access token in memory. */
    async refresh(): Promise<boolean>
    {
        try
        {
            const res = await fetch(`${this._apiBase}/refresh`, { method: 'POST', credentials: 'same-origin' });
            if (!res.ok) return false;

            const body = await res.json() as { accessToken?: string };
            // accessTokenInCookie mode has no body token for this page to hold and send as a
            // bearer — the admin API is deliberately bearer-only (see AuthStack-admin-build.md).
            if (!body.accessToken) return false;

            this._token = body.accessToken;
            return true;
        }
        catch
        {
            return false;
        }
    }

    /** Bearer-authed fetch against the admin API. On a 401 it refreshes once and retries — an
     *  access token expiring mid-session should not sign the admin out, only a session that no
     *  longer refreshes should. Returns null when even the retry cannot get a token. */
    async authFetch(path: string, init?: RequestInit): Promise<Response | null>
    {
        const attempt = () => fetch(`${this._apiBase}${path}`, {
            ...init,
            headers: {
                ...init?.headers,
                ...(this._token ? { Authorization: `Bearer ${this._token}` } : {}),
            },
        });

        let res = await attempt();
        if (res.status === 401)
        {
            if (!await this.refresh()) return null;
            res = await attempt();
        }
        return res;
    }

    /** authFetch, decoded as JSON. 401 (including a failed retry) reports as status 401 so callers
     *  don't need to special-case the null case separately. */
    async getJson<T>(path: string, init?: RequestInit): Promise<JsonResult<T>>
    {
        const res = await this.authFetch(path, init);
        if (res === null) return { ok: false, status: 401 };
        if (!res.ok) return { ok: false, status: res.status };
        return { ok: true, data: await res.json() as T };
    }

    /** A write call with no meaningful response body (204, or 200 with nothing worth decoding) —
     *  the admin write endpoints (lock, unlock, sign out everywhere, revoke session) all answer
     *  this way. */
    private async writeJson(method: 'POST' | 'DELETE', path: string, body?: unknown): Promise<JsonResult<void>>
    {
        const res = await this.authFetch(path, {
            method,
            headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (res === null) return { ok: false, status: 401 };
        if (!res.ok) return { ok: false, status: res.status };
        return { ok: true, data: undefined };
    }

    postJson(path: string, body?: unknown): Promise<JsonResult<void>>
    {
        return this.writeJson('POST', path, body);
    }

    deleteJson(path: string): Promise<JsonResult<void>>
    {
        return this.writeJson('DELETE', path);
    }
}

export const adminApi = new AdminApi();
