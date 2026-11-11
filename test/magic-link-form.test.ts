import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/components/authstack-sign-in.js';
import type { AuthStackSignIn } from '../src/components/authstack-sign-in.js';
import { authManager } from '../src/auth-manager.js';
import { configure } from '../src/config.js';

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function jsonResponse(body: unknown, status = 200): Response
{
    return { ok: status >= 200 && status < 300, status, headers: new Headers({ 'X-AuthStack': 'ok' }), json: async () => body } as unknown as Response;
}

/** Answers /magic-link/send with `send()` and anything else, the license probe among them, with an empty list. */
function stubBackend(send: () => Promise<Response>): ReturnType<typeof vi.fn>
{
    const fetchMock = vi.fn(async (url: string) => url.endsWith('/magic-link/send') ? send() : jsonResponse([]));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

async function mount(): Promise<AuthStackSignIn>
{
    const el = document.createElement('authstack-sign-in');
    el.setAttribute('no-redirect', '');
    document.body.append(el);
    await el.updateComplete;
    return el;
}

async function sendLinkTo(el: AuthStackSignIn, email: string): Promise<void>
{
    const input = el.querySelector<HTMLInputElement>('input[type="email"]')!;
    input.value = email;
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await el.updateComplete;
    el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    await el.updateComplete;
}

beforeEach(() =>
{
    configure({
        baseUrl: 'https://api.example.com/authstack',
        mode: 'spa',
        redirects: { signedIn: '/dashboard', register: '/register', registered: '/welcome', signedOut: '/sign-in' },
        signInItems: [{ id: 'magic-link', label: 'Email' }],
    });
    authManager.clearAuth();
});

afterEach(() =>
{
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
});

describe('the magic-link form', () =>
{
    it('thanks the person for a link that was sent', async () =>
    {
        stubBackend(async () => jsonResponse({ message: 'If that address can sign in, a link is on its way.' }));
        const el = await mount();

        await sendLinkTo(el, 'ada@example.com');

        expect(el.querySelector('.authstack-sign-in__ml-sent')?.textContent).toContain('ada@example.com');
        expect(el.querySelector('.authstack-sign-in__ml-error')).toBeNull();
    });

    it.each([
        ['invalid_email', 400, 'Enter a valid email address.'],
        ['rate_limited', 429, 'Too many sign-in links for this address. Try again later.'],
        ['server_error', 500, 'Something went wrong. Please try again.'],
        ['a code it does not know', 418, 'Something went wrong. Please try again.'],
    ])('shows its own wording for %s, not the backend\'s', async (code, status, wording) =>
    {
        stubBackend(async () => jsonResponse({ error: code, message: 'The backend\'s own sentence about it.' }, status));
        const el = await mount();

        await sendLinkTo(el, 'ada@example.com');

        const error = el.querySelector('.authstack-sign-in__ml-error');
        expect(error?.textContent).toBe(wording);
        expect(error?.textContent).not.toContain('backend');
    });

    it('does not show an answer that carries no code, such as a proxy\'s error page', async () =>
    {
        stubBackend(async () => ({ ok: false, status: 502, headers: new Headers(), json: async () => { throw new SyntaxError('not JSON'); } } as unknown as Response));
        const el = await mount();

        await sendLinkTo(el, 'ada@example.com');

        expect(el.querySelector('.authstack-sign-in__ml-error')?.textContent).toBe('Something went wrong. Please try again.');
    });

    it('does not show the browser\'s own message when the request never arrives', async () =>
    {
        stubBackend(async () => { throw new TypeError('Failed to fetch'); });
        const el = await mount();

        await sendLinkTo(el, 'ada@example.com');

        expect(el.querySelector('.authstack-sign-in__ml-error')?.textContent).toBe('Something went wrong. Please try again.');
    });
});
