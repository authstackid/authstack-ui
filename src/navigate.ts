export interface NavigateOptions
{
    /**
     * Replaces the current history entry instead of adding one. For a page that was only a step on the
     * way, such as the sign-in callback, whose address is spent: Back then goes to the page before it
     * and not to a screen that can no longer work.
     */
    replace?: boolean;
}

export function navigate(path: string, mode: 'spa' | 'hash' | 'mpa', options: NavigateOptions = {}): void
{
    const { replace = false } = options;

    if (mode === 'mpa')
    {
        if (replace) window.location.replace(path);
        else window.location.href = path;
        return;
    }

    if (mode === 'hash')
    {
        // Changing the hash through location triggers the native hashchange event, which includes
        // correct oldURL/newURL values that routers rely on. history.pushState +
        // a synthetic HashChangeEvent leaves those properties empty and breaks routers.
        if (replace) window.location.replace(hashRouteUrl(path));
        else window.location.hash = hashRoute(path);
        return;
    }

    // SPA: pushState + popstate so the router picks up the new URL without a page load.
    if (replace) history.replaceState(null, '', path);
    else history.pushState(null, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
}

/**
 * The address of a link to a route, so that a link opened in a new tab or window lands where a plain
 * click takes it (`followRouteLink`).
 *
 * @returns in hash mode, this page with the route in its fragment; otherwise the route as written
 */
export function routeHref(path: string, mode: 'spa' | 'hash' | 'mpa'): string
{
    return mode === 'hash' ? hashRouteUrl(path) : path;
}

/**
 * The click handler of a link to a route. A plain click goes through `navigate()`, as every other
 * move of the components does, so the app's router hears of it. A click with a modifier key, for a
 * new tab or window, is left to the browser, which opens the link's `routeHref`.
 */
export function followRouteLink(e: MouseEvent, path: string, mode: 'spa' | 'hash' | 'mpa'): void
{
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(path, mode);
}

// The route as hash mode writes it to the fragment. A leading `#` is dropped, so `'#/sign-in'` and
// `'/sign-in'` are the same route.
function hashRoute(path: string): string
{
    return path.startsWith('#') ? path.slice(1) : path;
}

// An absolute URL: a bare `#route` would resolve against a <base href>, not this page.
function hashRouteUrl(path: string): string
{
    const url = new URL(window.location.href);
    url.hash = hashRoute(path);
    return url.href;
}
