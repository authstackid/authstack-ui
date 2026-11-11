import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { authManager } from '../src/auth-manager.js';
import { configure, getConfig, redirectIfSignedIn } from '../src/config.js';
import type { AuthStackConfig } from '../src/config.js';

const REDIRECTS = { signedIn: '/', register: '/register', registered: '/' };

// What a plain JS or UMD caller can pass, which TypeScript would refuse.
function untyped(config: unknown): AuthStackConfig
{
    return config as AuthStackConfig;
}

describe('configure', () =>
{
    it('throws a TypeError that names baseUrl when it is missing', () =>
    {
        const config = untyped({ redirects: REDIRECTS, signInItems: [] });

        expect(() => configure(config)).toThrow(TypeError);
        expect(() => configure(config)).toThrow(/baseUrl is required/);
    });

    it('names baseUrl when the settings still use the old apiBase', () =>
    {
        const config = untyped({ apiBase: '/authstack', redirects: REDIRECTS, signInItems: [] });

        expect(() => configure(config)).toThrow(/baseUrl is required/);
    });

    it('names baseUrl when it is not a string', () =>
    {
        const config = untyped({ baseUrl: 42, redirects: REDIRECTS, signInItems: [] });

        expect(() => configure(config)).toThrow(/baseUrl is required/);
    });

    it('names baseUrl when called with no settings', () =>
    {
        expect(() => configure(untyped(undefined))).toThrow(/baseUrl is required/);
    });

    it('keeps the earlier settings when it throws', () =>
    {
        configure({ baseUrl: '/first', redirects: REDIRECTS, signInItems: [] });

        expect(() => configure(untyped({ redirects: REDIRECTS, signInItems: [] }))).toThrow(TypeError);
        expect(getConfig()?.baseUrl).toBe('/first');
    });

    it('accepts an empty baseUrl for a backend mounted at the root', () =>
    {
        configure({ baseUrl: '', redirects: REDIRECTS, signInItems: [] });

        expect(getConfig()?.baseUrl).toBe('');
    });

    it('drops a trailing slash from baseUrl', () =>
    {
        configure({ baseUrl: '/authstack/', redirects: REDIRECTS, signInItems: [] });

        expect(getConfig()?.baseUrl).toBe('/authstack');
    });
});

describe('redirectIfSignedIn', () =>
{
    beforeEach(() =>
    {
        configure({
            baseUrl: 'https://api.example.com/authstack',
            mode: 'spa',
            redirects: { signedIn: '/home', register: '/register', registered: '/home' },
            signInItems: [],
        });
        authManager.clearAuth();
    });

    afterEach(() =>
    {
        authManager.clearAuth();
        history.replaceState(null, '', '/');
        vi.unstubAllGlobals();
    });

    function stubRefresh(body: unknown): void
    {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, headers: new Headers(), json: async () => body }));
    }

    it('sends on a signed-in user whose access token is in the page', async () =>
    {
        stubRefresh({ accessToken: 'header.eyJzdWIiOiJ1MSJ9.signature' });
        await authManager.refreshTokens();

        redirectIfSignedIn();

        expect(window.location.pathname).toBe('/home');
    });

    it('sends on a signed-in user in cookie mode, where the page holds no token to read a user from', async () =>
    {
        stubRefresh({ accessTokenInCookie: true });
        await authManager.refreshTokens();
        expect(authManager.user).toBeNull();

        redirectIfSignedIn();

        expect(window.location.pathname).toBe('/home');
    });

    it('stays where it is when no one is signed in', () =>
    {
        redirectIfSignedIn();

        expect(window.location.pathname).toBe('/');
    });
});
