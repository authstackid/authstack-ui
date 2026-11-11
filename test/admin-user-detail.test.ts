import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi } from '../src/admin/admin-api.js';
import '../src/admin/user-detail-page.js';
import type { AdminUserDetailPage } from '../src/admin/user-detail-page.js';

function userDetail(userId: string, overrides: Record<string, unknown> = {}): Record<string, unknown>
{
    return {
        userId,
        email: `${userId}@example.com`,
        name: `User ${userId}`,
        createdAt: '2026-01-01T00:00:00Z',
        lastLoginAt: '2026-01-02T00:00:00Z',
        lockedAt: null,
        lockedBy: null,
        lockReason: null,
        identities: [],
        sessions: [{ fingerprint: 'fp-1', provider: 'github', loginAt: '2026-01-02T00:00:00Z', expiresAt: '2026-02-02T00:00:00Z' }],
        auditHistory: [],
        ...overrides,
    };
}

function deferred<T>()
{
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(res =>
    {
        resolve = res;
    });
    return { promise, resolve };
}

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

async function settle(el: AdminUserDetailPage): Promise<void>
{
    await el.updateComplete;
    await flush();
    await el.updateComplete;
}

async function mount(userId: string): Promise<AdminUserDetailPage>
{
    const el = document.createElement('admin-user-detail-page');
    el.userId = userId;
    document.body.append(el);
    await settle(el);
    return el;
}

function buttonLabelled(el: HTMLElement, label: string): HTMLButtonElement
{
    const button = [...el.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
    if (!button) throw new Error(`No "${label}" button on the page.`);
    return button;
}

function heading(el: HTMLElement): string | undefined
{
    return el.querySelector('h1')?.textContent?.trim();
}

/** Answers the user's detail by id, and 404 for any other. */
function stubUsers(users: Record<string, Record<string, unknown>>): ReturnType<typeof vi.spyOn>
{
    return vi.spyOn(adminApi, 'getJson').mockImplementation((async (path: string) =>
    {
        const id = decodeURIComponent(path.split('/').pop()!);
        return id in users ? { ok: true, data: users[id] } : { ok: false, status: 404 };
    }) as never);
}

beforeEach(() => adminApi.init());

afterEach(() =>
{
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

describe('the lock button', () =>
{
    it('locks nothing when the reason prompt is cancelled', async () =>
    {
        stubUsers({ u1: userDetail('u1') });
        const post = vi.spyOn(adminApi, 'postJson').mockResolvedValue({ ok: true, data: undefined });
        vi.spyOn(window, 'prompt').mockReturnValue(null);
        const el = await mount('u1');

        buttonLabelled(el, 'Lock account').click();
        await settle(el);

        expect(post).not.toHaveBeenCalled();
    });

    it('locks with the reason that was typed', async () =>
    {
        stubUsers({ u1: userDetail('u1') });
        const post = vi.spyOn(adminApi, 'postJson').mockResolvedValue({ ok: true, data: undefined });
        vi.spyOn(window, 'prompt').mockReturnValue('Chargeback');
        const el = await mount('u1');

        buttonLabelled(el, 'Lock account').click();
        await settle(el);

        expect(post).toHaveBeenCalledWith('/admin/api/users/u1/lock', { reason: 'Chargeback' });
    });

    it('locks when the prompt is accepted with no reason', async () =>
    {
        stubUsers({ u1: userDetail('u1') });
        const post = vi.spyOn(adminApi, 'postJson').mockResolvedValue({ ok: true, data: undefined });
        vi.spyOn(window, 'prompt').mockReturnValue('');
        const el = await mount('u1');

        buttonLabelled(el, 'Lock account').click();
        await settle(el);

        expect(post).toHaveBeenCalledWith('/admin/api/users/u1/lock', { reason: '' });
    });
});

describe('the sign-out-everywhere button', () =>
{
    it('signs nobody out when the confirmation is declined', async () =>
    {
        stubUsers({ u1: userDetail('u1') });
        const post = vi.spyOn(adminApi, 'postJson').mockResolvedValue({ ok: true, data: undefined });
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
        const el = await mount('u1');

        buttonLabelled(el, 'Sign out everywhere').click();
        await settle(el);

        expect(confirm).toHaveBeenCalledOnce();
        expect(post).not.toHaveBeenCalled();
    });

    it('signs the user out once the confirmation is accepted', async () =>
    {
        stubUsers({ u1: userDetail('u1') });
        const post = vi.spyOn(adminApi, 'postJson').mockResolvedValue({ ok: true, data: undefined });
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        const el = await mount('u1');

        buttonLabelled(el, 'Sign out everywhere').click();
        await settle(el);

        expect(post).toHaveBeenCalledWith('/admin/api/users/u1/sessions/sign-out-everywhere');
    });
});

describe('the revoke button', () =>
{
    it('revokes nothing when the confirmation is declined', async () =>
    {
        stubUsers({ u1: userDetail('u1') });
        const del = vi.spyOn(adminApi, 'deleteJson').mockResolvedValue({ ok: true, data: undefined });
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
        const el = await mount('u1');

        buttonLabelled(el, 'Revoke').click();
        await settle(el);

        expect(confirm).toHaveBeenCalledOnce();
        expect(del).not.toHaveBeenCalled();
    });

    it('revokes the session once the confirmation is accepted', async () =>
    {
        stubUsers({ u1: userDetail('u1') });
        const del = vi.spyOn(adminApi, 'deleteJson').mockResolvedValue({ ok: true, data: undefined });
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        const el = await mount('u1');

        buttonLabelled(el, 'Revoke').click();
        await settle(el);

        expect(del).toHaveBeenCalledWith('/admin/api/users/u1/sessions/fp-1');
    });
});

describe('loading a user', () =>
{
    it('asks for the user once', async () =>
    {
        const get = stubUsers({ u1: userDetail('u1') });

        await mount('u1');

        expect(get).toHaveBeenCalledTimes(1);
    });

    it('shows no user, and none of their actions, while the next one loads', async () =>
    {
        const next = deferred<unknown>();
        vi.spyOn(adminApi, 'getJson').mockImplementation((async (path: string) =>
            path.endsWith('/u1') ? { ok: true, data: userDetail('u1') } : next.promise) as never);
        const el = await mount('u1');
        expect(heading(el)).toBe('User u1');

        el.userId = 'u2';
        await settle(el);

        expect(heading(el)).toBeUndefined();
        expect(el.querySelector('button.admin-btn')).toBeNull();

        next.resolve({ ok: true, data: userDetail('u2') });
        await settle(el);
        expect(heading(el)).toBe('User u2');
    });

    it('ignores a slow answer for the user it has moved on from', async () =>
    {
        const first = deferred<unknown>();
        vi.spyOn(adminApi, 'getJson').mockImplementation((async (path: string) =>
            path.endsWith('/u1') ? first.promise : { ok: true, data: userDetail('u2') }) as never);
        const el = await mount('u1');

        el.userId = 'u2';
        await settle(el);
        first.resolve({ ok: true, data: userDetail('u1') });
        await settle(el);

        expect(heading(el)).toBe('User u2');
    });

    it('says there is no such user for an id the backend does not know', async () =>
    {
        stubUsers({});

        const el = await mount('nobody');

        expect(el.textContent).toContain('No such user.');
    });
});
