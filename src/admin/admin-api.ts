// Shared bearer-token/fetch state for every admin page component. A single instance so the shell
// and each page it renders share one in-memory token instead of each re-deriving it.

export type JsonResult<T> =
    | { ok: true; data: T }
    | { ok: false; status: number };

/** A refusal's body, as the admin write endpoints answer it: a code, a sentence, and for a form the
 *  field each refusal names. */
export interface AdminRefusal
{
    error:    string;
    message:  string;
    errors?:  { field: string | null; message: string }[];
}

/** A write whose answer the page reads either way: the saved record, or why it was refused. */
export type SendResult<T> =
    | { ok: true; status: number; data: T }
    | { ok: false; status: number; refusal: AdminRefusal | null };

class AdminApi
{
    private _root = '';
    private _apiBase = '';
    private _token: string | null = null;
    private _refreshing: Promise<boolean> | undefined = undefined;

    /** The area's root comes from the page's <base href>, which the server fills in with
     *  /{prefix}/admin/ — not from searching the address for "/admin", which a prefix could itself
     *  contain. Everything before that last /admin is the AuthStack route prefix this page's own API
     *  lives under. */
    init(): void
    {
        this._root = new URL(document.baseURI).pathname.replace(/\/+$/, '');
        this._apiBase = this._root.replace(/\/admin$/, '');
    }

    /** /{prefix}/admin, with no trailing slash. */
    get root(): string
    {
        return this._root;
    }

    get apiBase(): string
    {
        return this._apiBase;
    }

    /** POSTs {apiBase}/refresh — scoped to {prefix}/, so the app's own refresh cookie reaches it —
     *  and stores the returned access token in memory. One at a time: a page that loads several
     *  widgets gets several 401s together, and they share the one refresh in flight. Each used to
     *  make its own, and it was only the backend's grace window that let that work. */
    refresh(): Promise<boolean>
    {
        // Cleared in finally (which runs after this assignment), so a refresh that has settled is
        // never handed to a later caller.
        this._refreshing ??= this._refresh().finally(() => { this._refreshing = undefined; });
        return this._refreshing;
    }

    private async _refresh(): Promise<boolean>
    {
        try
        {
            const res = await fetch(`${this._apiBase}/refresh`, { method: 'POST', credentials: 'same-origin' });
            if (!res.ok) return false;

            const body = await res.json() as { accessToken?: string };
            // accessTokenInCookie mode has no body token for this page to hold and send as a
            // bearer, and the admin API takes bearer tokens only: see
            // https://authstack.id/docs/backend/admin/#requirements.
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

    /** POSTs or PUTs a JSON body and decodes the answer, a refusal's included, for a form that shows
     *  what each field was refused for. */
    async sendJson<T>(method: 'POST' | 'PUT', path: string, body: unknown): Promise<SendResult<T>>
    {
        const res = await this.authFetch(path, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (res === null) return { ok: false, status: 401, refusal: null };
        const answer = await res.json().catch(() => null) as unknown;
        if (res.ok) return { ok: true, status: res.status, data: answer as T };
        const refusal = answer && typeof answer === 'object' && 'message' in answer ? answer as AdminRefusal : null;
        return { ok: false, status: res.status, refusal };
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
