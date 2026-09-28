// Same technique as the host app's own toggle (an explicit data-theme attribute overrides the
// system setting), kept separate and scoped to this page's own storage — the admin area is its
// own origin-relative page and shares no state with whatever app hosts AuthStack.
const STORAGE_KEY = 'authstack-admin-theme';

export function initTheme(): void
{
    try
    {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved === 'dark' || saved === 'light') document.documentElement.setAttribute('data-theme', saved);
    }
    catch { /* localStorage unavailable (private mode, blocked storage) — falls back to prefers-color-scheme */ }
}

export function toggleTheme(): void
{
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem(STORAGE_KEY, next); }
    catch { /* best effort — the toggle still works for this page load */ }
}

export function isDark(): boolean
{
    if (document.documentElement.getAttribute('data-theme') === 'dark') return true;
    if (document.documentElement.getAttribute('data-theme') === 'light') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
}
