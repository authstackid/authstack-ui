import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi } from '../src/admin/admin-api.js';
import '../src/admin/users-page.js';
import type { AdminUsersPage } from '../src/admin/users-page.js';

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function userRow(userId: string, email: string): Record<string, unknown>
{
    return { userId, email, name: email, createdAt: '2026-01-01T00:00:00Z', lastLoginAt: '2026-01-02T00:00:00Z', lockedAt: null };
}

async function mount(): Promise<AdminUsersPage>
{
    vi.spyOn(adminApi, 'getJson').mockResolvedValue({
        ok: true,
        data: { users: [userRow('u 1', 'ada@example.com'), userRow('u2', 'bob@example.com')], nextCursor: null },
    } as never);
    const el = document.createElement('admin-users-page');
    document.body.append(el);
    await flush();
    await el.updateComplete;
    return el;
}

function click(target: Element, init: MouseEventInit = {}): void
{
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
}

beforeEach(() =>
{
    document.head.innerHTML = '<base href="/authstack/admin/">';
    history.pushState({}, '', '/authstack/admin/users');
    adminApi.init();
});

afterEach(() =>
{
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    history.pushState({}, '', '/');
    vi.restoreAllMocks();
});

describe('the users page', () =>
{
    it('names the search box for a screen reader', async () =>
    {
        const el = await mount();

        expect(el.querySelector('input[type="text"]')?.getAttribute('aria-label')).toBe('Search by exact email or user id');
    });

    it('gives every user a link to their page that a keyboard can reach', async () =>
    {
        const el = await mount();

        const links = [...el.querySelectorAll<HTMLAnchorElement>('tbody a')];

        expect(links.map(a => a.textContent?.trim())).toEqual(['ada@example.com', 'bob@example.com']);
        expect(links.map(a => a.getAttribute('href'))).toEqual([
            '/authstack/admin/users/u%201',
            '/authstack/admin/users/u2',
        ]);
    });

    it('opens the user once when their link is clicked', async () =>
    {
        const el = await mount();
        const push = vi.spyOn(history, 'pushState');

        click(el.querySelector('tbody a')!);

        expect(push).toHaveBeenCalledTimes(1);
        expect(location.pathname).toBe('/authstack/admin/users/u%201');
    });

    it('opens the user when anywhere else on their row is clicked', async () =>
    {
        const el = await mount();

        click(el.querySelectorAll('tbody tr')[1].querySelectorAll('td')[2]);

        expect(location.pathname).toBe('/authstack/admin/users/u2');
    });

    it('leaves a modified click on the link to the browser', async () =>
    {
        const el = await mount();
        const push = vi.spyOn(history, 'pushState');

        click(el.querySelector('tbody a')!, { ctrlKey: true });

        expect(push).not.toHaveBeenCalled();
    });
});
