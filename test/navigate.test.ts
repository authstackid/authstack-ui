import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navigate } from '../src/navigate.js';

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
