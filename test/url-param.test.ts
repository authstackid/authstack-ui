import { afterEach, describe, expect, it, vi } from 'vitest';
import { navigate } from '../src/navigate.js';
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

    it('does not read the query string: a secret there has been in a request log already', () =>
    {
        setUrl('/auth/callback?nonce=abc&other=1');
        const replace = vi.spyOn(history, 'replaceState');

        expect(takeUrlParam('nonce')).toBeNull();
        expect(replace).not.toHaveBeenCalled();
        expect(window.location.search).toBe('?nonce=abc&other=1');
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
        ['spa', '/register', '/register#state=abc'],
        ['spa', '/register?from=signin', '/register?from=signin#state=abc'],
        ['spa', '/#/register', '/#/register?state=abc'],
        ['spa', '/#/register?from=signin', '/#/register?from=signin&state=abc'],
        ['spa', 'https://app.example.com/register', 'https://app.example.com/register#state=abc'],
        ['mpa', '/register', '/register#state=abc'],
        ['hash', '/register', '/register?state=abc'],
        ['hash', '#/register', '#/register?state=abc'],
        ['hash', '/register?from=signin', '/register?from=signin&state=abc'],
    ] as const)('in %s mode puts the state of %s in the fragment', (mode, route, expected) =>
    {
        expect(withFragmentParam(route, 'state', 'abc', mode)).toBe(expected);
    });

    it('encodes the value', () =>
    {
        expect(withFragmentParam('/register', 'state', 'a b&c', 'spa')).toBe('/register#state=a%20b%26c');
    });
});

// The hand-off the callback makes to the register page: what navigate() leaves in the address bar is
// what takeUrlParam has to read, in each mode and with a plain route as well as a hash one.
describe('the state handed to the register page', () =>
{
    it.each(['/register', '#/register', '/register?from=signin'])('survives navigate() in hash mode for %s', (route) =>
    {
        setUrl('/');

        navigate(withFragmentParam(route, 'state', 'abc', 'hash'), 'hash');

        expect(takeUrlParam('state')).toBe('abc');
        expect(window.location.hash).toBe(`#${route.replace(/^#/, '').split('?')[0]}${route.includes('?') ? '?from=signin' : ''}`);
    });

    it.each(['/register', '/register?from=signin'])('survives navigate() in spa mode for %s', (route) =>
    {
        navigate(withFragmentParam(route, 'state', 'abc', 'spa'), 'spa');

        expect(takeUrlParam('state')).toBe('abc');
        expect(window.location.pathname).toBe('/register');
        expect(window.location.hash).toBe('');
    });
});
