/**
 * Reads one parameter of the page's URL and removes it from the address bar and the history entry.
 *
 * A secret the backend hands the page, such as a sign-in's nonce, a magic link's token or a pending
 * registration's state, arrives in the URL fragment, which a browser never sends to a server, so no
 * request log holds it. The fragment is either parameters alone (`#nonce=…`) or, for an app that
 * routes in the hash, a route with its parameters after a `?` (`#/auth/callback?nonce=…`). The query
 * string is read too, for a backend that put the value there.
 *
 * The parameter is removed at once, so the secret is not in the address bar, a bookmark or a shared
 * link, and a refresh doesn't offer it again. A fragment that is a route keeps its route.
 */
export function takeUrlParam(name: string): string | null
{
    const url = new URL(window.location.href);
    const fromQuery = url.searchParams.get(name);
    url.searchParams.delete(name);

    const { route, params } = splitFragment(url.hash.slice(1));
    const fromFragment = params.get(name);
    params.delete(name);

    const value = fromFragment ?? fromQuery;
    if (value !== null)
    {
        const rest = params.toString();
        const fragment = route + (rest ? `${route ? '?' : ''}${rest}` : '');
        history.replaceState(history.state, '', url.pathname + url.search + (fragment ? `#${fragment}` : ''));
    }
    return value;
}

/**
 * Adds a parameter to the fragment of a route, so a secret that goes to the next page stays out of
 * any request: after the `?` of the route when the route is itself in the fragment (`/#/register`),
 * else as the fragment (`/register#state=…`).
 */
export function withFragmentParam(route: string, name: string, value: string): string
{
    const pair = `${name}=${encodeURIComponent(value)}`;
    const hash = route.indexOf('#');
    if (hash < 0) return `${route}#${pair}`;
    return `${route}${route.indexOf('?', hash) >= 0 ? '&' : '?'}${pair}`;
}

function splitFragment(fragment: string): { route: string; params: URLSearchParams }
{
    const question = fragment.indexOf('?');
    if (question >= 0)
    {
        return { route: fragment.slice(0, question), params: new URLSearchParams(fragment.slice(question + 1)) };
    }
    // Parameters alone (#nonce=…) as against a route (#/auth/callback).
    return fragment.includes('=') && !fragment.startsWith('/')
        ? { route: '', params: new URLSearchParams(fragment) }
        : { route: fragment, params: new URLSearchParams() };
}
