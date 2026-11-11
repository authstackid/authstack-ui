import { afterEach, describe, expect, it, vi } from 'vitest';
import { takeUrlParam, withFragmentParam } from '../src/url-param.js';

function setUrl(url: string): void
{
    history.replaceState(null, '', url);
}

afterEach(() =>
{
    setUrl('/');
    vi.restoreAllMocks();
});

describe('takeUrlParam', () =>
{
    it('reads a parameter from a fragment of parameters and removes the fragment', () =>
    {
        setUrl('/auth/callback#nonce=abc');

        expect(takeUrlParam('nonce')).toBe('abc');
        expect(window.location.pathname + window.location.search + window.location.hash).toBe('/auth/callback');
    });

    it('reads a parameter after the ? of a hash route and keeps the route', () =>
    {
        setUrl('/#/auth/callback?nonce=abc');

        expect(takeUrlParam('nonce')).toBe('abc');
        expect(window.location.hash).toBe('#/auth/callback');
    });

    it('keeps the other parameters of the fragment and of a hash route', () =>
    {
        setUrl('/auth/callback#nonce=abc&from=email');
        expect(takeUrlParam('nonce')).toBe('abc');
        expect(window.location.hash).toBe('#from=email');

        setUrl('/#/auth/callback?from=email&token=xyz');
        expect(takeUrlParam('token')).toBe('xyz');
        expect(window.location.hash).toBe('#/auth/callback?from=email');
    });

    it('reads and removes a parameter in the query string, and keeps the others', () =>
    {
        setUrl('/auth/callback?nonce=abc&error_hint=1');

        expect(takeUrlParam('nonce')).toBe('abc');
        expect(window.location.search).toBe('?error_hint=1');
    });

    it('decodes the value', () =>
    {
        setUrl('/auth/callback#token=a%2Fb%3Dc');

        expect(takeUrlParam('token')).toBe('a/b=c');
    });

    it('returns null and leaves the address and the history alone when the parameter is absent', () =>
    {
        setUrl('/#/auth/callback?other=1');
        const replace = vi.spyOn(history, 'replaceState');

        expect(takeUrlParam('nonce')).toBeNull();
        expect(replace).not.toHaveBeenCalled();
        expect(window.location.hash).toBe('#/auth/callback?other=1');
    });

    it('does not mistake a hash route for parameters', () =>
    {
        setUrl('/#/register');

        expect(takeUrlParam('state')).toBeNull();
        expect(window.location.hash).toBe('#/register');
    });
});

describe('withFragmentParam', () =>
{
    it.each([
        ['/register', '/register#state=abc'],
        ['/register?from=signin', '/register?from=signin#state=abc'],
        ['/#/register', '/#/register?state=abc'],
        ['/#/register?from=signin', '/#/register?from=signin&state=abc'],
        ['https://app.example.com/register', 'https://app.example.com/register#state=abc'],
    ])('puts the state of %s in the fragment', (route, expected) =>
    {
        expect(withFragmentParam(route, 'state', 'abc')).toBe(expected);
    });

    it('encodes the value', () =>
    {
        expect(withFragmentParam('/register', 'state', 'a b&c')).toBe('/register#state=a%20b%26c');
    });
});
