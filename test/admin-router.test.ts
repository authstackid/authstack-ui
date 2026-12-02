import { describe, it, expect, afterEach } from 'vitest';
import { adminApi } from '../src/admin/admin-api.js';
import { adminHref, adminLinkClick, parseRoute } from '../src/admin/admin-router.js';

function mountAt(base: string, path = base): void
{
    document.head.innerHTML = `<base href="${base}">`;
    history.pushState({}, '', path);
    adminApi.init();
}

function click(init: MouseEventInit = {}): MouseEvent
{
    return new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
}

describe('admin root', () =>
{
    afterEach(() =>
    {
        document.head.innerHTML = '';
        history.pushState({}, '', '/');
    });

    it('is read from the base href', () =>
    {
        mountAt('/authstack/admin/');

        expect(adminApi.root).toBe('/authstack/admin');
        expect(adminApi.apiBase).toBe('/authstack');
    });

    it('has no API prefix when the app mounted AuthStack at the root', () =>
    {
        mountAt('/admin/');

        expect(adminApi.root).toBe('/admin');
        expect(adminApi.apiBase).toBe('');
    });

    it('is not fooled by a prefix that contains /admin', () =>
    {
        mountAt('/admin/auth/admin/', '/admin/auth/admin/users/u1');

        expect(adminApi.root).toBe('/admin/auth/admin');
        expect(adminApi.apiBase).toBe('/admin/auth');
        expect(parseRoute()).toEqual({ page: 'user', userId: 'u1' });
    });
});

describe('admin routes', () =>
{
    afterEach(() =>
    {
        document.head.innerHTML = '';
        history.pushState({}, '', '/');
    });

    it.each([
        ['/authstack/admin', { page: 'dashboard' }],
        ['/authstack/admin/', { page: 'dashboard' }],
        ['/authstack/admin/users', { page: 'users' }],
        ['/authstack/admin/users/u%201', { page: 'user', userId: 'u 1' }],
        ['/authstack/admin/users/100%', { page: 'user', userId: '100%' }],
        ['/authstack/admin/users/%E0%A4%A', { page: 'user', userId: '%E0%A4%A' }],
        ['/authstack/admin/config', { page: 'config' }],
        ['/authstack/admin/saml/acme', { page: 'saml', providerId: 'acme' }],
        ['/authstack/admin/saml/acme/edit', { page: 'saml-edit', providerId: 'acme' }],
        ['/authstack/admin/saml', { page: 'saml-list' }],
        ['/authstack/admin/saml-add', { page: 'saml-add' }],
        // A provider may be called anything a slug can be, "new" and "add" among them.
        ['/authstack/admin/saml/add', { page: 'saml', providerId: 'add' }],
        ['/authstack/admin/nowhere', { page: 'dashboard' }],
    ])('parses %s', (path, route) =>
    {
        mountAt('/authstack/admin/', path);

        expect(parseRoute()).toEqual(route);
    });

    it('gives a link its real address', () =>
    {
        mountAt('/authstack/admin/');

        expect(adminHref('/users')).toBe('/authstack/admin/users');
        expect(adminHref('/')).toBe('/authstack/admin/');
    });
});

describe('admin link click', () =>
{
    afterEach(() =>
    {
        document.head.innerHTML = '';
        history.pushState({}, '', '/');
    });

    it('moves within the page on a plain click', () =>
    {
        mountAt('/authstack/admin/');
        const e = click();

        adminLinkClick(e, '/users');

        expect(e.defaultPrevented).toBe(true);
        expect(location.pathname).toBe('/authstack/admin/users');
    });

    it.each([
        ['ctrl', { ctrlKey: true }],
        ['cmd', { metaKey: true }],
        ['shift', { shiftKey: true }],
        ['alt', { altKey: true }],
        ['middle button', { button: 1 }],
    ])('leaves a %s click to the browser', (_name, init) =>
    {
        mountAt('/authstack/admin/');
        const e = click(init);

        adminLinkClick(e, '/users');

        expect(e.defaultPrevented).toBe(false);
        expect(location.pathname).toBe('/authstack/admin/');
    });
});
