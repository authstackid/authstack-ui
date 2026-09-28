import { adminApi } from './admin-api.js';

export type AdminRoute =
    | { page: 'dashboard' }
    | { page: 'users' }
    | { page: 'user'; userId: string }
    | { page: 'config' };

/** Parses the path below {apiBase}/admin into a route. Unknown paths — including /admin itself —
 *  fall back to the Dashboard rather than a dead end, matching the page being "the same HTML for
 *  every path so deep links work" one level up at the server. */
export function parseRoute(): AdminRoute
{
    const adminPrefix = `${adminApi.apiBase}/admin`;
    const rest = location.pathname.startsWith(adminPrefix)
        ? location.pathname.slice(adminPrefix.length)
        : '';
    const parts = rest.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);

    if (parts[0] === 'users' && parts[1])
        return { page: 'user', userId: decodeURIComponent(parts[1]) };
    if (parts[0] === 'users')
        return { page: 'users' };
    if (parts[0] === 'config')
        return { page: 'config' };

    return { page: 'dashboard' };
}

/** Pushes a path below {apiBase}/admin and fires a popstate so admin-app re-renders — the same
 *  pattern the portal admin's adminNavigate uses. */
export function adminNavigate(path: string): void
{
    history.pushState({}, '', `${adminApi.apiBase}/admin${path}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
}
