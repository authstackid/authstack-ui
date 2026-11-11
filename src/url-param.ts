/**
 * Reads one parameter of the page's URL fragment and removes it from the address bar and the history
 * entry.
 *
 * A secret the backend hands the page, such as a sign-in's nonce, a magic link's token or a pending
 * registration's state, arrives in the URL fragment, which a browser never sends to a server, so no
 * request log holds it. The fragment is either parameters alone (`#nonce=…`) or, for an app that
 * routes in the hash, a route with its parameters after a `?` (`#/auth/callback?nonce=…`). The query
 * string is not read: a secret there has already been written to a request log, and no backend of
 * AuthStack puts one there.
 *
 * The parameter is removed at once, so the secret is not in the address bar, a bookmark or a shared
 * link, and a refresh doesn't offer it again. A fragment that is a route keeps its route.
 */
export function takeUrlParam(name: string): string | null
{
    const url = new URL(window.location.href);
    const { route, params } = splitFragment(url.hash.slice(1));

    const value = params.get(name);
    if (value === null) return null;

    params.delete(name);
    const rest = params.toString();
    const fragment = route + (rest ? `${route ? '?' : ''}${rest}` : '');
    history.replaceState(history.state, '', url.pathname + url.search + (fragment ? `#${fragment}` : ''));
    return value;
}

/**
 * Adds a parameter to the fragment of a route, so a secret that goes to the next page stays out of
 * any request. Where the route is itself in the fragment, the value follows its `?`: in hash mode,
 * where `navigate()` assigns the whole route to `location.hash` (`#/register?state=…`), and for a
 * route written with its hash (`/#/register`). Otherwise the route is a path and the value is its
 * fragment (`/register#state=…`).
 */
export function withFragmentParam(route: string, name: string, value: string, mode: 'spa' | 'hash' | 'mpa'): string
{
    const pair = `${name}=${encodeURIComponent(value)}`;
    const hash = route.indexOf('#');
    if (mode !== 'hash' && hash < 0) return `${route}#${pair}`;
    return `${route}${route.indexOf('?', Math.max(hash, 0)) >= 0 ? '&' : '?'}${pair}`;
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
