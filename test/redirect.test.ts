import { describe, it, expect, beforeEach } from 'vitest';
import { authManager } from '../src/auth-manager.js';
import { followableRedirect, signedInDestination } from '../src/redirect.js';

// The page's origin in these tests is jsdom's: http://localhost:3000.
const HERE = window.location.origin;

describe('followableRedirect', () =>
{
    it.each([
        '/',
        '/onboarding',
        '/invite/accept?code=abc#step-2',
    ])('follows the path %s on the app', url =>
    {
        expect(followableRedirect(url)).toBe(url);
    });

    it('follows a URL on the page\'s own origin as its path, query and fragment', () =>
    {
        expect(followableRedirect(`${HERE}/welcome?next=1#top`)).toBe('/welcome?next=1#top');
        expect(followableRedirect(HERE)).toBe('/');
    });

    it.each([
        ['another site', 'https://evil.example/phish'],
        ['a lookalike host', `${HERE}.evil.example/`],
        ['a host that starts with the origin', `${HERE}@evil.example/`],
        ['another port', 'http://localhost:4000/'],
        ['another scheme', 'https://localhost:3000/'],
        ['a protocol-relative URL', '//evil.example'],
        ['a path on its own origin that starts with a second slash', `${HERE}//evil.example/phish`],
        ['a path on its own origin that starts with three slashes', `${HERE}///evil.example`],
        ['a path on its own origin that starts with a second slash and a login', `${HERE}//evil.example@x/`],
        ['a path a browser reads as a host', '/\\evil.example'],
        ['a backslash host', '\\\\evil.example\\share'],
        ['a tab inside the slashes', '/\t/evil.example'],
        ['a newline inside the slashes', '/\n/evil.example'],
        ['a javascript URL', 'javascript:alert(1)'],
        ['a data URL', 'data:text/html,x'],
        ['credentials on the right origin', `http://user:pass@localhost:3000/`],
        ['a path without its slash', 'onboarding'],
        ['nothing but spaces', '   '],
    ])('refuses %s', (_name, url) =>
    {
        expect(followableRedirect(url)).toBeUndefined();
    });

    it('gives nothing when the backend chose nothing', () =>
    {
        expect(followableRedirect(undefined)).toBeUndefined();
        expect(followableRedirect('')).toBeUndefined();
    });
});

describe('signedInDestination', () =>
{
    beforeEach(() =>
    {
        authManager.clearAuth();
    });

    it('is the configured route when the backend chose no destination', () =>
    {
        expect(signedInDestination('/dashboard')).toBe('/dashboard');
    });

    it('is the destination the backend chose for the sign-in that just completed', async () =>
    {
        authManager.configure('https://api.example.com/authstack');
        const fetchMock = async () => ({
            ok: true, status: 200, headers: new Headers(),
            json: async () => ({ status: 'ok', accessToken: 'at', redirectUrl: '/welcome' }),
        }) as Response;
        const real = globalThis.fetch;
        globalThis.fetch = fetchMock as typeof fetch;
        try { await authManager.exchangeNonce('n'); }
        finally { globalThis.fetch = real; }

        expect(signedInDestination('/dashboard')).toBe('/welcome');
        // Once: the next navigation is not a sign-in of its own.
        expect(signedInDestination('/dashboard')).toBe('/dashboard');
    });

    it('is the configured route when the backend chose a destination the page must not follow', async () =>
    {
        authManager.configure('https://api.example.com/authstack');
        const real = globalThis.fetch;
        globalThis.fetch = (async () => ({
            ok: true, status: 200, headers: new Headers(),
            json: async () => ({ status: 'ok', accessToken: 'at', redirectUrl: 'https://evil.example/phish' }),
        })) as unknown as typeof fetch;
        try { await authManager.exchangeNonce('n'); }
        finally { globalThis.fetch = real; }

        expect(signedInDestination('/dashboard')).toBe('/dashboard');
    });
});
