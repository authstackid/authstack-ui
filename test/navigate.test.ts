import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followRouteLink, navigate, routeHref } from '../src/navigate.js';

beforeEach(() => history.pushState(null, '', '/callback'));

afterEach(() =>
{
    history.pushState(null, '', '/');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('navigate in spa mode', () =>
{
    it('adds a history entry and tells the router', () =>
    {
        const before = history.length;
        const popstate = vi.fn();
        window.addEventListener('popstate', popstate);

        navigate('/dashboard', 'spa');

        window.removeEventListener('popstate', popstate);
        expect(location.pathname).toBe('/dashboard');
        expect(history.length).toBe(before + 1);
        expect(popstate).toHaveBeenCalledOnce();
    });

    it('replaces the current entry when asked to, and still tells the router', () =>
    {
        const before = history.length;
        const popstate = vi.fn();
        window.addEventListener('popstate', popstate);

        navigate('/dashboard', 'spa', { replace: true });

        window.removeEventListener('popstate', popstate);
        expect(location.pathname).toBe('/dashboard');
        expect(history.length).toBe(before);
        expect(popstate).toHaveBeenCalledOnce();
    });
});

describe('navigate in hash mode', () =>
{
    it('adds a history entry', () =>
    {
        const before = history.length;

        navigate('/dashboard', 'hash');

        expect(location.hash).toBe('#/dashboard');
        expect(history.length).toBe(before + 1);
    });

    it('replaces the current entry when asked to', () =>
    {
        const before = history.length;

        navigate('#/dashboard', 'hash', { replace: true });

        expect(location.hash).toBe('#/dashboard');
        expect(location.pathname).toBe('/callback');
        expect(history.length).toBe(before);
    });

    it('stays on this page when the document has a base href', () =>
    {
        document.head.innerHTML = '<base href="/elsewhere/">';

        navigate('/dashboard', 'hash', { replace: true });

        document.head.innerHTML = '';
        expect(location.pathname).toBe('/callback');
        expect(location.hash).toBe('#/dashboard');
    });
});

describe('navigate in mpa mode', () =>
{
    function stubLocation(): { replace: ReturnType<typeof vi.fn>; href: string }
    {
        const fake = { replace: vi.fn(), href: '' };
        vi.stubGlobal('location', fake);
        return fake;
    }

    it('assigns the address, which adds a history entry', () =>
    {
        const fake = stubLocation();

        navigate('/dashboard', 'mpa');

        expect(fake.href).toBe('/dashboard');
        expect(fake.replace).not.toHaveBeenCalled();
    });

    it('replaces the current entry when asked to', () =>
    {
        const fake = stubLocation();

        navigate('/dashboard', 'mpa', { replace: true });

        expect(fake.replace).toHaveBeenCalledWith('/dashboard');
        expect(fake.href).toBe('');
    });
});

describe('routeHref', () =>
{
    it.each(['spa', 'mpa'] as const)('is the route as written in %s mode', mode =>
    {
        expect(routeHref('/sign-in', mode)).toBe('/sign-in');
    });

    it.each(['/sign-in', '#/sign-in'])('is this page with %s in its fragment in hash mode', path =>
    {
        expect(routeHref(path, 'hash')).toBe(`${location.origin}/callback#/sign-in`);
    });

    it('stays on this page in hash mode when the document has a base href', () =>
    {
        document.head.innerHTML = '<base href="/elsewhere/">';

        const href = routeHref('/sign-in', 'hash');

        document.head.innerHTML = '';
        expect(href).toBe(`${location.origin}/callback#/sign-in`);
    });
});

describe('followRouteLink', () =>
{
    function click(init: MouseEventInit = {}): MouseEvent
    {
        return new MouseEvent('click', { button: 0, cancelable: true, ...init });
    }

    it('takes a plain click to the route in hash mode', () =>
    {
        const e = click();

        followRouteLink(e, '/sign-in', 'hash');

        expect(e.defaultPrevented).toBe(true);
        expect(location.pathname).toBe('/callback');
        expect(location.hash).toBe('#/sign-in');
    });

    it('pushes a plain click in spa mode and tells the router', () =>
    {
        const popstate = vi.fn();
        window.addEventListener('popstate', popstate);
        const e = click();

        followRouteLink(e, '/sign-in', 'spa');

        window.removeEventListener('popstate', popstate);
        expect(e.defaultPrevented).toBe(true);
        expect(location.pathname).toBe('/sign-in');
        expect(popstate).toHaveBeenCalledOnce();
    });

    it.each([
        ['the middle button', { button: 1 }],
        ['Ctrl', { ctrlKey: true }],
        ['Cmd', { metaKey: true }],
        ['Shift', { shiftKey: true }],
        ['Alt', { altKey: true }],
    ])('leaves a click with %s to the browser', (_, init: MouseEventInit) =>
    {
        const e = click(init);

        followRouteLink(e, '/sign-in', 'hash');

        expect(e.defaultPrevented).toBe(false);
        expect(location.hash).toBe('');
    });
});
