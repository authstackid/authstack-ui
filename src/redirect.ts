import { authManager } from './auth-manager.js';

/**
 * The destination a sign-in hook chose, when this page may navigate to it.
 *
 * The backend sends it as `redirectUrl` and the components follow it on their own, so a URL on any
 * other site would be a phishing page one click after a genuine sign-in. It is followed only when it is
 * a path on this app, or an absolute http or https URL on this page's own origin, which is returned as
 * the path, query and fragment, so that every routing mode can navigate to it. The backend checks the
 * same, as the contract requires of it. This is the second check, for a backend that doesn't.
 *
 * @returns the path to navigate to, or undefined when there is none or it must not be followed
 */
export function followableRedirect(redirectUrl: string | undefined): string | undefined
{
    if (!redirectUrl) return undefined;

    // A browser drops a tab or newline before it parses, and reads a backslash as a slash, so
    // `/<tab>/host`, `/\host` and `\\host` are all a host to it, though none looks like one here.
    if (/[\u0000-\u001f\u007f\\]/.test(redirectUrl)) return undefined;

    if (redirectUrl.startsWith('/'))
    {
        return redirectUrl.startsWith('//') ? undefined : redirectUrl;
    }

    let url: URL;
    try { url = new URL(redirectUrl); }
    catch { return undefined; }

    const sameOrigin = (url.protocol === 'https:' || url.protocol === 'http:')
        && url.origin === window.location.origin
        && !url.username && !url.password;
    if (!sameOrigin) return undefined;

    // A path that starts with a second slash (`https://app//evil.example`) is on this origin as a
    // URL, but handed to the browser as a path it is `//evil.example`, a host of its own.
    return url.pathname.startsWith('//') ? undefined : `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Where to go after a sign-in that has just completed: the destination the backend chose for it, if
 * this page may follow it, and otherwise `fallback`, the configured route. The destination is read
 * once, so it is used for this sign-in only.
 */
export function signedInDestination(fallback: string): string
{
    return followableRedirect(authManager.takeRedirectUrl()) ?? fallback;
}
