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
        const route = path.startsWith('#') ? path.slice(1) : path;
        // Changing the hash through location triggers the native hashchange event, which includes
        // correct oldURL/newURL values that routers rely on. history.pushState +
        // a synthetic HashChangeEvent leaves those properties empty and breaks routers.
        if (replace)
        {
            // An absolute URL: a bare `#route` would resolve against a <base href>, not this page.
            const url = new URL(window.location.href);
            url.hash = route;
            window.location.replace(url.href);
        }
        else
        {
            window.location.hash = route;
        }
        return;
    }

    // SPA: pushState + popstate so the router picks up the new URL without a page load.
    if (replace) history.replaceState(null, '', path);
    else history.pushState(null, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
}
