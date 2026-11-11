import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi } from '../src/admin/admin-api.js';
import '../src/admin/admin-app.js';
import type { AdminApp } from '../src/admin/admin-app.js';

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

async function mountAt(base: string, frontendUrl?: string): Promise<AdminApp>
{
    document.head.innerHTML = `<base href="${base}">`;
    history.pushState({}, '', base);
    const el = document.createElement('admin-app');
    if (frontendUrl !== undefined)
    {
        el.setAttribute('frontend-url', frontendUrl);
    }
    document.body.append(el);
    await flush();
    await el.updateComplete;
    return el;
}

beforeEach(() =>
{
    // The theme toggle reads the system setting, which jsdom has no answer for.
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
});

afterEach(() =>
{
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    history.pushState({}, '', '/');
    vi.unstubAllGlobals();
});

describe('the admin page without a session', () =>
{
    it('offers a sign-in link that is a page, not the API prefix', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })));

        const el = await mountAt('/authstack/admin/');

        const link = el.querySelector<HTMLAnchorElement>('main a');
        expect(link?.textContent?.trim()).toBe('Go to sign-in');
        expect(link?.getAttribute('href')).toBe('/');
        expect(adminApi.apiBase).toBe('/authstack');
    });

    it('sends the person to the app the backend named in the page', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })));

        const el = await mountAt('/authstack/admin/', 'https://app.example.com');

        expect(el.querySelector('main a')?.getAttribute('href')).toBe('https://app.example.com');
    });

    it('falls back to the origin root when the page was served with no address', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })));

        const el = await mountAt('/authstack/admin/', '');

        expect(el.querySelector('main a')?.getAttribute('href')).toBe('/');
    });

    it('offers the same link when the session is refused after it refreshed', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async (input: string) => input.endsWith('/refresh')
            ? { ok: true, status: 200, json: async () => ({ accessToken: 'token' }) }
            : { ok: false, status: 401, json: async () => ({}) }));

        const el = await mountAt('/authstack/admin/');

        expect(el.querySelector('main a')?.getAttribute('href')).toBe('/');
    });
});
