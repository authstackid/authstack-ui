import { describe, it, expect } from 'vitest';
import { configure, getConfig } from '../src/config.js';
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
