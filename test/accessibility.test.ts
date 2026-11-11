import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/components/authstack-device-manager.js';
import '../src/components/authstack-passkey-sign-in.js';
import '../src/components/authstack-register.js';
import '../src/components/authstack-sign-in.js';
import type { AuthStackDeviceManager } from '../src/components/authstack-device-manager.js';
import type { AuthStackPasskeySignIn } from '../src/components/authstack-passkey-sign-in.js';
import type { AuthStackSignIn } from '../src/components/authstack-sign-in.js';
import { authManager } from '../src/auth-manager.js';
import { configure } from '../src/config.js';

const BASE = 'https://api.example.com/authstack';

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function answer(body: unknown, status = 200): Response
{
    return { ok: status >= 200 && status < 300, status, headers: new Headers({ 'X-AuthStack': 'ok' }), json: async () => body } as unknown as Response;
}

const noContent = (): Response => ({ ok: true, status: 204, headers: new Headers({ 'X-AuthStack': 'ok' }), json: async () => ({}) } as unknown as Response);

beforeEach(() =>
{
    configure({
        baseUrl: BASE,
        mode: 'spa',
        redirects: { signedIn: '/dashboard', register: '/register', registered: '/welcome', signedOut: '/sign-in' },
        signInItems: [{ id: 'magic-link', label: 'Email' }, { id: 'passkey' }],
    });
    authManager.clearAuth();
    sessionStorage.clear();
});

afterEach(() =>
{
    document.body.innerHTML = '';
    sessionStorage.clear();
    history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
});

// ── the magic-link "sent" panel ───────────────────────────────────────────────

describe('the magic-link form', () =>
{
    async function sendLink(): Promise<AuthStackSignIn>
    {
        vi.stubGlobal('fetch', vi.fn(async (url: string) =>
            url.endsWith('/magic-link/send') ? answer({ message: 'Sent.' }) : answer([])));
        const el = document.createElement('authstack-sign-in');
        el.setAttribute('no-redirect', '');
        document.body.append(el);
        await el.updateComplete;

        const input = el.querySelector<HTMLInputElement>('.authstack-sign-in__ml-input')!;
        input.value = 'ada@example.com';
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
        await el.updateComplete;
        el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
        await flush();
        await el.updateComplete;
        return el;
    }

    it('moves focus to the "sent" panel, which is a status, when the link was sent', async () =>
    {
        const el = await sendLink();

        const panel = el.querySelector('.authstack-sign-in__ml-sent');
        expect(panel?.getAttribute('role')).toBe('status');
        expect(document.activeElement).toBe(panel);
    });

    it('puts the cursor back in the email field when the person sends again', async () =>
    {
        const el = await sendLink();

        el.querySelector<HTMLButtonElement>('.authstack-sign-in__ml-retry')!.click();
        await flush();
        await el.updateComplete;

        expect(document.activeElement).toBe(el.querySelector('.authstack-sign-in__ml-input'));
    });

    it('takes no focus when the page loads', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () => answer([])));
        const el = document.createElement('authstack-sign-in');
        el.setAttribute('no-redirect', '');
        document.body.append(el);
        await el.updateComplete;

        expect(document.activeElement).toBe(document.body);
    });
});

// ── the passkey code step ─────────────────────────────────────────────────────

describe('the passkey code step', () =>
{
    async function openCodeStep(): Promise<AuthStackPasskeySignIn>
    {
        vi.stubGlobal('fetch', vi.fn(async () => noContent()));
        const el = document.createElement('authstack-passkey-sign-in');
        el.setAttribute('no-redirect', '');
        document.body.append(el);
        await el.updateComplete;

        const input = el.querySelector<HTMLInputElement>('input[type="email"]')!;
        input.value = 'ada@example.com';
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
        await el.updateComplete;
        el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
        await flush();
        await el.updateComplete;
        return el;
    }

    it('moves focus to the code field, described by where the code was sent', async () =>
    {
        const el = await openCodeStep();

        const code = el.querySelector<HTMLInputElement>('.authstack-passkey__input--code')!;
        expect(document.activeElement).toBe(code);
        const hint = el.querySelector(`#${code.getAttribute('aria-describedby')}`);
        expect(hint?.textContent).toContain('ada@example.com');
    });

    it('moves focus back to the email field for a different email', async () =>
    {
        const el = await openCodeStep();

        const links = [...el.querySelectorAll<HTMLButtonElement>('.authstack-passkey__link')];
        links.find(b => b.textContent?.includes('different email'))!.click();
        await flush();
        await el.updateComplete;

        expect(document.activeElement).toBe(el.querySelector('input[type="email"]'));
    });

    it('takes no focus when the page loads', async () =>
    {
        vi.stubGlobal('fetch', vi.fn(async () => noContent()));
        const el = document.createElement('authstack-passkey-sign-in');
        document.body.append(el);
        await el.updateComplete;

        expect(document.activeElement).toBe(document.body);
    });
});

// ── two instances on a page ───────────────────────────────────────────────────

describe('two components of one kind on a page', () =>
{
    /** Every label points at a field that is its own: the id is unique in the page, and the field is in the same component. */
    function expectOwnFields(...components: Element[]): void
    {
        const ids = [...document.querySelectorAll('[id]')].map(e => e.id);
        expect(new Set(ids).size).toBe(ids.length);

        for (const component of components)
        {
            const labels = [...component.querySelectorAll('label[for]')];
            expect(labels.length).toBeGreaterThan(0);
            for (const label of labels)
            {
                expect(component.querySelector(`#${label.getAttribute('for')}`)).not.toBeNull();
            }
        }
    }

    beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => answer([]))));

    it('<authstack-sign-in> keeps each magic-link label on its own field', async () =>
    {
        const [first, second] = [document.createElement('authstack-sign-in'), document.createElement('authstack-sign-in')];
        document.body.append(first, second);
        await Promise.all([first.updateComplete, second.updateComplete]);

        expectOwnFields(first, second);
    });

    it('<authstack-passkey-sign-in> keeps each label on its own field, in both steps', async () =>
    {
        const [first, second] = [document.createElement('authstack-passkey-sign-in'), document.createElement('authstack-passkey-sign-in')];
        document.body.append(first, second);
        await Promise.all([first.updateComplete, second.updateComplete]);

        expectOwnFields(first, second);
    });

    it('<authstack-register> keeps each label on its own field', async () =>
    {
        async function openRegister(): Promise<HTMLElement>
        {
            sessionStorage.setItem('authstack_reg_info', JSON.stringify({ email: 'new@example.com', name: 'New' }));
            history.replaceState(null, '', '/register#state=pending');
            const el = document.createElement('authstack-register');
            el.setAttribute('no-redirect', '');
            document.body.append(el);
            await vi.waitFor(() => expect(el.querySelector('form')).not.toBeNull());
            return el;
        }

        const first = await openRegister();
        const second = await openRegister();

        expectOwnFields(first, second);
    });
});

// ── the device manager ────────────────────────────────────────────────────────

describe('the device manager', () =>
{
    let devices: { credentialId: string; name: string; createdAt: string; lastUsedAt: string }[];

    function stubBackend(): void
    {
        vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) =>
        {
            const method = init?.method ?? 'GET';
            const id = decodeURIComponent(String(input).split('/').pop()!);
            if (method === 'GET') return answer({ devices });
            if (method === 'PATCH')
            {
                const device = devices.find(d => d.credentialId === id)!;
                device.name = JSON.parse(init!.body as string).name;
                return answer(device);
            }
            devices = devices.filter(d => d.credentialId !== id);
            return noContent();
        }));
    }

    async function mount(): Promise<AuthStackDeviceManager>
    {
        const el = document.createElement('authstack-device-manager');
        document.body.append(el);
        await vi.waitFor(() => expect(el.querySelector('.authstack-device-manager__list')).not.toBeNull());
        return el;
    }

    async function press(el: AuthStackDeviceManager, action: string, row = 0): Promise<void>
    {
        el.querySelectorAll('.authstack-device-manager__item')[row].querySelector<HTMLButtonElement>(`button[data-action="${action}"]`)!.click();
        await flush();
        await el.updateComplete;
    }

    function rowButton(el: AuthStackDeviceManager, action: string, row = 0): Element | null
    {
        return el.querySelectorAll('.authstack-device-manager__item')[row].querySelector(`button[data-action="${action}"]`);
    }

    const status = (el: Element) => el.querySelector('.authstack-device-manager__status')?.textContent?.trim();

    beforeEach(() =>
    {
        devices = [
            { credentialId: 'cred-a', name: 'Work laptop', createdAt: '2026-10-01T00:00:00Z', lastUsedAt: '2026-10-05T00:00:00Z' },
            { credentialId: 'cred-b', name: '', createdAt: '2026-10-02T00:00:00Z', lastUsedAt: '2026-10-02T00:00:00Z' },
        ];
        stubBackend();
    });

    it('has a live region for what it did', async () =>
    {
        const el = await mount();

        expect(el.querySelector('.authstack-device-manager__status')?.getAttribute('role')).toBe('status');
        expect(status(el)).toBe('');
    });

    it('says a passkey was renamed, and puts focus back on its Rename button', async () =>
    {
        const el = await mount();
        await press(el, 'rename');

        const field = el.querySelector<HTMLInputElement>('input[data-action="draft"]')!;
        field.value = 'Desk';
        field.dispatchEvent(new InputEvent('input', { bubbles: true }));
        await press(el, 'save');

        expect(status(el)).toBe('Renamed to Desk.');
        expect(document.activeElement).toBe(rowButton(el, 'rename'));
    });

    it('puts focus back on the Rename button when the rename is cancelled', async () =>
    {
        const el = await mount();
        await press(el, 'rename');

        await press(el, 'cancel');

        expect(document.activeElement).toBe(rowButton(el, 'rename'));
    });

    it('puts focus back on the Rename button when Escape ends the rename', async () =>
    {
        const el = await mount();
        await press(el, 'rename');

        el.querySelector('input[data-action="draft"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await el.updateComplete;

        expect(document.activeElement).toBe(rowButton(el, 'rename'));
    });

    it('moves focus to Keep when it asks to confirm a removal, and back to Remove when kept', async () =>
    {
        const el = await mount();

        await press(el, 'remove');
        expect(document.activeElement).toBe(rowButton(el, 'keep'));

        await press(el, 'keep');
        expect(document.activeElement).toBe(rowButton(el, 'remove'));
        expect(devices).toHaveLength(2);
    });

    it('says a passkey was removed, and puts focus on the list it left', async () =>
    {
        const el = await mount();
        await press(el, 'remove');

        await press(el, 'confirm');

        expect(status(el)).toBe('Removed Work laptop.');
        expect(document.activeElement).toBe(el.querySelector('.authstack-device-manager__list'));
    });

    it('puts focus on the empty message when the last passkey is removed', async () =>
    {
        devices = [devices[0]];
        const el = await mount();
        await press(el, 'remove');

        await press(el, 'confirm');

        expect(document.activeElement).toBe(el.querySelector('.authstack-device-manager__empty'));
    });

    it('clears what it said when the next action starts', async () =>
    {
        const el = await mount();
        await press(el, 'remove');
        await press(el, 'confirm');
        expect(status(el)).toBe('Removed Work laptop.');

        await press(el, 'remove');

        expect(status(el)).toBe('');
    });
});
