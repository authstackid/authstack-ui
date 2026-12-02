import { adminApi } from './admin-api.js';

export type AdminRoute =
    | { page: 'dashboard' }
    | { page: 'users' }
    | { page: 'user'; userId: string }
    | { page: 'config' }
    | { page: 'saml-list' }
    | { page: 'saml-add' }
    | { page: 'saml'; providerId: string }
    | { page: 'saml-edit'; providerId: string };

/** Parses the path below the area's root into a route. Unknown paths — including the root itself —
 *  fall back to the Dashboard rather than a dead end, matching the page being "the same HTML for
 *  every path so deep links work" one level up at the server. */
export function parseRoute(): AdminRoute
{
    const root = adminApi.root;
    const rest = location.pathname.startsWith(root)
        ? location.pathname.slice(root.length)
        : '';
    const parts = rest.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);

    if (parts[0] === 'users' && parts[1])
        return { page: 'user', userId: decodeSegment(parts[1]) };
    if (parts[0] === 'users')
        return { page: 'users' };
    if (parts[0] === 'config')
        return { page: 'config' };
    // The add form has a top-level path of its own: any word under /saml/ could be a provider's id.
    if (parts[0] === 'saml-add')
        return { page: 'saml-add' };
    if (parts[0] === 'saml' && parts[1] && parts[2] === 'edit')
        return { page: 'saml-edit', providerId: decodeSegment(parts[1]) };
    if (parts[0] === 'saml' && parts[1])
        return { page: 'saml', providerId: decodeSegment(parts[1]) };
    if (parts[0] === 'saml')
        return { page: 'saml-list' };

    return { page: 'dashboard' };
}

// An address can be typed or mangled by hand. A stray `%` is not a valid escape and makes
// decodeURIComponent throw, which would leave the page blank. The segment then stays as it was, and
// the user page answers "No such user." for it like for any other unknown id.
function decodeSegment(segment: string): string
{
    try
    {
        return decodeURIComponent(segment);
    }
    catch
    {
        return segment;
    }
}

/** The real address of a path below the area's root, for a link's href. */
export function adminHref(path: string): string
{
    return `${adminApi.root}${path}`;
}

/** Pushes a path below the area's root and fires a popstate so admin-app re-renders — the same
 *  pattern the portal admin's adminNavigate uses. */
export function adminNavigate(path: string): void
{
    history.pushState({}, '', adminHref(path));
    window.dispatchEvent(new PopStateEvent('popstate'));
}

/** A link's click handler. A plain click moves within the page; a modified one (new tab, new
 *  window) is left to the browser, which opens the link's real address. */
export function adminLinkClick(e: MouseEvent, path: string): void
{
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    adminNavigate(path);
}
