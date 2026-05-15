export function navigate(path: string, mode: 'spa' | 'hash' | 'mpa'): void
{
    if (mode === 'mpa')
    {
        window.location.href = path;
        return;
    }

    if (mode === 'hash')
    {
        // Assigning location.hash triggers the native hashchange event, which includes
        // correct oldURL/newURL values that routers rely on. history.pushState +
        // a synthetic HashChangeEvent leaves those properties empty and breaks routers.
        window.location.hash = path.startsWith('#') ? path.slice(1) : path;
        return;
    }

    // SPA: pushState + popstate so the router picks up the new URL without a page load.
    history.pushState(null, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
}
