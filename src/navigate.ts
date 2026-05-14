export function navigate(path: string, mode: 'spa' | 'hash' | 'mpa'): void
{
    if (mode === 'mpa')
    {
        window.location.href = path;
        return;
    }
    history.pushState(null, '', path);
    window.dispatchEvent(
        mode === 'hash'
            ? new HashChangeEvent('hashchange')
            : new PopStateEvent('popstate'),
    );
}
