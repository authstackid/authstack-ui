import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/components/authstack-sign-in.js';
import type { AuthStackSignIn } from '../src/components/authstack-sign-in.js';
import { authManager } from '../src/auth-manager.js';
import { configure, type AuthStackConfig } from '../src/config.js';

const BASE = 'https://api.example.com/authstack';

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function jsonResponse(body: unknown, status = 200): Response
{
    return { ok: status >= 200 && status < 300, status, headers: new Headers({ 'X-AuthStack': 'ok' }), json: async () => body } as unknown as Response;
}

/** Answers /saml/discover with `discover()` and anything else, the license probe among them, with an empty list. */
function stubBackend(discover: () => Promise<Response>): ReturnType<typeof vi.fn>
{
    const fetchMock = vi.fn(async (url: string) => url.endsWith('/saml/discover') ? discover() : jsonResponse([]));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

function configureWith(signInItems: AuthStackConfig['signInItems']): void
{
    configure({
        baseUrl: BASE,
        mode: 'spa',
        redirects: { signedIn: '/dashboard', register: '/register', registered: '/welcome', signedOut: '/sign-in' },
        signInItems,
    });
    authManager.clearAuth();
}

async function mount(): Promise<AuthStackSignIn>
{
    const el = document.createElement('authstack-sign-in');
    el.setAttribute('no-redirect', '');
    document.body.append(el);
    await el.updateComplete;
    return el;
}

async function lookUp(el: AuthStackSignIn, email: string): Promise<void>
{
    const input = el.querySelector<HTMLInputElement>('.authstack-sign-in__sso-input')!;
    input.value = email;
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await el.updateComplete;
    el.querySelector('form.authstack-sign-in__sso')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    await el.updateComplete;
}

afterEach(() =>
{
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
});

describe('"Sign in with SSO"', () =>
{
    it('shows its address field from the start when no magic link asks for an address', async () =>
    {
        configureWith([{ id: 'google', label: 'Continue with Google' }, { id: 'sso' }]);
        stubBackend(async () => jsonResponse({}));

        const el = await mount();

        expect(el.querySelector('.authstack-sign-in__sso-input')).not.toBeNull();
        expect(el.querySelector('.authstack-sign-in__sso-open')).toBeNull();
        expect(el.querySelector('label.authstack-sign-in__sso-label')?.textContent?.trim()).toBe('Work email');
    });

    it('is a button beside a magic link, so the page starts with one address field', async () =>
    {
        configureWith([{ id: 'magic-link' }, { id: 'sso' }]);
        stubBackend(async () => jsonResponse({}));

        const el = await mount();

        expect(el.querySelectorAll('input[type="email"]')).toHaveLength(1);
        const open = el.querySelector<HTMLButtonElement>('.authstack-sign-in__sso-open')!;
        expect(open.textContent?.trim()).toBe('Sign in with SSO');

        open.click();
        await el.updateComplete;

        const field = el.querySelector<HTMLInputElement>('.authstack-sign-in__sso-input');
        expect(field).not.toBeNull();
        expect(document.activeElement).toBe(field);
    });

    it('takes the labels set on its item', async () =>
    {
        configureWith([{ id: 'magic-link' }, { id: 'sso', label: 'Company login', placeholder: 'name@work.example', submitLabel: 'Go' }]);
        stubBackend(async () => jsonResponse({}));
        const el = await mount();

        expect(el.querySelector('.authstack-sign-in__sso-open')?.textContent?.trim()).toBe('Company login');
        el.querySelector<HTMLButtonElement>('.authstack-sign-in__sso-open')!.click();
        await el.updateComplete;

        expect(el.querySelector('.authstack-sign-in__sso-input')?.getAttribute('placeholder')).toBe('name@work.example');
        expect(el.querySelector('.authstack-sign-in__sso-submit')?.textContent?.trim()).toBe('Go');
        expect(el.querySelector('form.authstack-sign-in__sso')?.getAttribute('aria-label')).toBe('Company login');
    });

    it('posts the address to /saml/discover and goes to the sign-in of the provider it names', async () =>
    {
        configureWith([{ id: 'sso' }]);
        const fetchMock = stubBackend(async () => jsonResponse({ provider: 'acme' }));
        const location = { href: '' };
        vi.stubGlobal('location', location);
        const el = await mount();

        await lookUp(el, ' ann@acme.com ');

        const call = fetchMock.mock.calls.find(([url]) => (url as string).endsWith('/saml/discover'))!;
        expect(call[0]).toBe(`${BASE}/saml/discover`);
        expect(call[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ email: 'ann@acme.com' }) });
        expect(location.href).toBe(`${BASE}/saml/acme/login`);
        // The controls stay disabled while the browser leaves.
        expect(el.querySelector<HTMLButtonElement>('.authstack-sign-in__sso-submit')!.disabled).toBe(true);
    });

    it.each([
        ['sso_not_found', 404, 'Single sign-on is not set up for this email address. Sign in another way.'],
        ['invalid_email', 400, 'Enter a valid email address.'],
        ['server_error', 500, 'Something went wrong. Please try again.'],
        ['a code it does not know', 418, 'Something went wrong. Please try again.'],
    ])('shows its own wording for %s, not the backend\'s', async (code, status, wording) =>
    {
        configureWith([{ id: 'sso' }]);
        stubBackend(async () => jsonResponse({ error: code, message: 'The backend\'s own sentence about it.' }, status));
        const el = await mount();

        await lookUp(el, 'eve@initech.example');

        expect(el.querySelector('.authstack-sign-in__sso-error')?.textContent).toBe(wording);
        expect(el.querySelector<HTMLButtonElement>('.authstack-sign-in__sso-submit')!.disabled).toBe(false);
    });

    it('does not show the browser\'s own message when the request never arrives', async () =>
    {
        configureWith([{ id: 'sso' }]);
        stubBackend(async () => { throw new TypeError('Failed to fetch'); });
        const el = await mount();

        await lookUp(el, 'ann@acme.com');

        expect(el.querySelector('.authstack-sign-in__sso-error')?.textContent).toBe('Something went wrong. Please try again.');
    });

    it('takes an answer with no provider in it as a failure', async () =>
    {
        configureWith([{ id: 'sso' }]);
        stubBackend(async () => jsonResponse({}));
        const location = { href: '' };
        vi.stubGlobal('location', location);
        const el = await mount();

        await lookUp(el, 'ann@acme.com');

        expect(location.href).toBe('');
        expect(el.querySelector('.authstack-sign-in__sso-error')?.textContent).toBe('Something went wrong. Please try again.');
    });
});
