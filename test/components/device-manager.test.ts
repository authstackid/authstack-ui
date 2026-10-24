import { fixture, expect, html, elementUpdated, waitUntil } from '@open-wc/testing';
import '../../src/components/authstack-device-manager.js';
import type { AuthStackDeviceManager } from '../../src/components/authstack-device-manager.js';
import { configure } from '../../src/config.js';
import { authManager } from '../../src/auth-manager.js';

const ORIGINAL_URL = window.location.href;

function restoreUrl(): void
{
    history.replaceState(null, '', ORIGINAL_URL);
}

// ── <authstack-device-manager> ────────────────────────────────────────────────

describe('device manager', () =>
{
    const BASE = 'https://api.example.com/authstack';
    const realFetch = window.fetch;
    let devices: { credentialId: string; name: string; createdAt: string; lastUsedAt: string }[];
    let calls: { method: string; path: string; body?: string }[];
    let failures: Record<string, { status: number; body: unknown }>;

    function json(body: unknown, status = 200): Response
    {
        return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    }

    // Answers the three device endpoints from `devices`; a `failures` entry ("METHOD path") wins.
    function stubBackend(): void
    {
        calls = [];
        failures = {};
        window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
        {
            const path = String(input).replace(BASE, '');
            const method = init?.method ?? 'GET';
            calls.push({ method, path, body: init?.body as string | undefined });

            const failure = failures[`${method} ${path}`];
            if (failure) return json(failure.body, failure.status);
            if (path === '/refresh') return json({}, 401);

            const id = decodeURIComponent(path.split('/').pop()!);
            if (method === 'GET') return json({ devices });
            if (method === 'PATCH')
            {
                const device = devices.find(d => d.credentialId === id)!;
                device.name = JSON.parse(init!.body as string).name;
                return json(device);
            }
            devices = devices.filter(d => d.credentialId !== id);
            return new Response(null, { status: 204 });
        }) as typeof window.fetch;
    }

    async function render(): Promise<AuthStackDeviceManager>
    {
        const el = await fixture<AuthStackDeviceManager>(html`<authstack-device-manager></authstack-device-manager>`);
        await waitUntil(() => el.querySelector('.authstack-device-manager__list, .authstack-device-manager__empty, [role="alert"]'));
        return el;
    }

    function rows(el: Element): Element[]
    {
        return [...el.querySelectorAll('.authstack-device-manager__item')];
    }

    function press(el: Element, action: string, row = 0): void
    {
        rows(el)[row].querySelector<HTMLButtonElement>(`button[data-action="${action}"]`)!.click();
    }

    beforeEach(() =>
    {
        devices = [
            { credentialId: 'cred-a', name: 'Work laptop', createdAt: '2026-10-01T00:00:00Z', lastUsedAt: '2026-10-05T00:00:00Z' },
            { credentialId: 'cred-b', name: '', createdAt: '2026-10-02T00:00:00Z', lastUsedAt: '2026-10-02T00:00:00Z' },
        ];
        stubBackend();
        configure({
            baseUrl: BASE,
            mode: 'spa',
            redirects: { signedIn: '/dashboard', register: '/register', registered: '/dashboard' },
        });
        authManager.setTokens({ accessToken: 'at-1' });
    });

    afterEach(() =>
    {
        window.fetch = realFetch;
        restoreUrl();
    });

    it('lists each passkey with its name and dates, calling an unnamed one "Passkey"', async () =>
    {
        const el = await render();

        expect(rows(el).map(r => r.querySelector('.authstack-device-manager__name')?.textContent?.trim()))
            .to.deep.equal(['Work laptop', 'Passkey']);
        expect(rows(el)[0].querySelector('.authstack-device-manager__meta')?.textContent).to.match(/Added .*Last used /);
    });

    it('says so when there are no passkeys', async () =>
    {
        devices = [];

        const el = await render();

        expect(el.querySelector('.authstack-device-manager__empty')?.textContent).to.include('no passkeys');
    });

    it('renames a passkey from the row and shows the new name', async () =>
    {
        const el = await render();

        press(el, 'rename');
        await elementUpdated(el);
        const input = el.querySelector<HTMLInputElement>('input[data-action="draft"]')!;
        expect(input.value).to.equal('Work laptop');
        expect(document.activeElement).to.equal(input);
        input.value = '  Home desktop ';
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
        press(el, 'save');
        await waitUntil(() => !el.querySelector('input[data-action="draft"]'));

        const patch = calls.find(c => c.method === 'PATCH')!;
        expect(patch.path).to.equal('/passkey/devices/cred-a');
        expect(JSON.parse(patch.body!)).to.deep.equal({ name: 'Home desktop' });
        expect(rows(el)[0].querySelector('.authstack-device-manager__name')?.textContent?.trim()).to.equal('Home desktop');
    });

    it('does not send a blank name', async () =>
    {
        const el = await render();

        press(el, 'rename');
        await elementUpdated(el);
        const input = el.querySelector<HTMLInputElement>('input[data-action="draft"]')!;
        input.value = '   ';
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
        press(el, 'save');
        await elementUpdated(el);

        expect(calls.some(c => c.method === 'PATCH')).to.equal(false);
        expect(el.querySelector('[role="alert"]')?.textContent).to.include('1 to 64');
    });

    it('asks before removing, then removes and announces it', async () =>
    {
        const el = await render();
        const removed: string[] = [];
        el.addEventListener('authstack-passkey-removed', e => removed.push((e as CustomEvent<string>).detail));

        press(el, 'remove');
        await elementUpdated(el);
        expect(el.querySelector('.authstack-device-manager__warning')?.textContent).to.include('signed out');
        expect(calls.some(c => c.method === 'DELETE')).to.equal(false);
        press(el, 'confirm');
        await waitUntil(() => rows(el).length === 1);

        expect(calls.find(c => c.method === 'DELETE')!.path).to.equal('/passkey/devices/cred-a');
        expect(removed).to.deep.equal(['cred-a']);
        expect(rows(el)[0].querySelector('.authstack-device-manager__name')?.textContent?.trim()).to.equal('Passkey');
    });

    it('keeps the passkey when the person changes their mind', async () =>
    {
        const el = await render();

        press(el, 'remove');
        await elementUpdated(el);
        press(el, 'keep');
        await elementUpdated(el);

        expect(calls.some(c => c.method === 'DELETE')).to.equal(false);
        expect(rows(el).length).to.equal(2);
        expect(el.querySelector('.authstack-device-manager__warning')).to.equal(null);
    });

    it('reloads the list when a passkey is added elsewhere on the page', async () =>
    {
        const el = await render();
        devices = [...devices, { credentialId: 'cred-c', name: 'Phone', createdAt: '2026-10-03T00:00:00Z', lastUsedAt: '2026-10-03T00:00:00Z' }];

        document.dispatchEvent(new CustomEvent('authstack-passkey-added'));
        await waitUntil(() => rows(el).length === 3);
    });

    it('shows the failure, and reloads when the passkey was already removed', async () =>
    {
        const el = await render();
        failures['DELETE /passkey/devices/cred-a'] = { status: 404, body: { error: 'passkey_not_found', message: 'gone' } };
        devices = devices.filter(d => d.credentialId !== 'cred-a');

        press(el, 'remove');
        await elementUpdated(el);
        press(el, 'confirm');
        await waitUntil(() => rows(el).length === 1);

        expect(el.querySelector('[role="alert"]')?.textContent).to.include('already removed');
    });

    it('shows why the list could not load', async () =>
    {
        failures['GET /passkey/devices'] = { status: 401, body: { error: 'sign_in_required', message: 'x' } };

        const el = await render();

        expect(el.querySelector('[role="alert"]')?.textContent).to.include('Sign in first');
        expect(rows(el).length).to.equal(0);
    });
});
