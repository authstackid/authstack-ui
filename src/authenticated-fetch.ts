import type { AuthManager } from './auth-manager.js';

/** A `fetch` that sends the manager's credentials and renews them once on a 401. See createAuthenticatedFetch. */
export function authenticatedFetch(
    manager: AuthManager,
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
