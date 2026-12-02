import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type SendResult } from '../src/admin/admin-api.js';
import '../src/admin/saml-list-page.js';
import '../src/admin/saml-form-page.js';
import '../src/admin/saml-page.js';
import type { AdminSamlListPage, SamlListResponse } from '../src/admin/saml-list-page.js';
import type { AdminSamlFormPage } from '../src/admin/saml-form-page.js';
import type { AdminSamlPage, SamlPageResponse, StoredSamlProvider } from '../src/admin/saml-page.js';

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

async function settle(el: HTMLElement & { updateComplete: Promise<boolean> }): Promise<void>
{
    await el.updateComplete;
    await flush();
    await el.updateComplete;
}

const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

const list = (overrides: Partial<SamlListResponse> = {}): SamlListResponse => ({
    canAdd: true,
    cannotAddReason: null,
    canSignRequests: false,
    giveToIdp: {
        spEntityId: 'https://app.example.test',
        callbackUrls: ['https://app.example.test/authstack/saml/{id}/callback'],
        metadataUrls: ['https://app.example.test/authstack/saml/{id}/metadata'],
    },
    providers: [
        { id: 'globex', name: 'globex', source: 'settings', enabled: true, emailDomains: ['globex.com'], lastAttempt: null },
        {
            id: 'acme', name: 'Acme Corp', source: 'admin', enabled: false, emailDomains: ['acme.co.uk', 'acme.com'],
            lastAttempt: { outcome: 'provider_setup_error', reason: 'audience', at: '2026-12-02T10:00:00Z' },
        },
    ],
    ...overrides,
});

const stored: StoredSamlProvider = {
    id: 'acme',
    name: 'Acme Corp',
    enabled: true,
    version: 3,
    metadataUrl: null,
    idpEntityId: 'https://idp.acme.test',
    ssoUrl: 'https://idp.acme.test/sso',
    idpCertificate: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----',
    emailDomains: ['acme.com', 'acme.co.uk'],
    nameIdFormat: 'persistent',
    signRequests: false,
    forceAuthn: true,
    metadataRefreshIntervalHours: 12,
    httpTimeoutSeconds: 60,
    createdBy: 'admin@example.com',
    createdAt: '2026-12-01T10:00:00Z',
    updatedBy: 'other@example.com',
    updatedAt: '2026-12-02T10:00:00Z',
};

const page = (overrides: Partial<SamlPageResponse> = {}): SamlPageResponse => ({
    id: 'acme',
    name: 'Acme Corp',
    source: 'admin',
    enabled: true,
    stored,
    canSignRequests: false,
    recording: true,
    ringSize: 200,
    giveToIdp: {
        spEntityId: 'https://app.example.test',
        callbackUrls: ['https://app.example.test/authstack/saml/acme/callback'],
        metadataUrls: ['https://app.example.test/authstack/saml/acme/metadata'],
    },
    trusted: { entityId: 'https://idp.acme.test', ssoUrl: 'https://idp.acme.test/sso', certificates: [], error: null },
    emailDomains: ['acme.co.uk', 'acme.com'],
    counts: [],
    attempts: [],
    ...overrides,
});

function stubGet(answers: Record<string, unknown>): void
{
    vi.spyOn(adminApi, 'getJson').mockImplementation((async (path: string) =>
        path in answers ? { ok: true, data: answers[path] } : { ok: false, status: 404 }) as never);
}

function stubSend(result: SendResult<unknown>): ReturnType<typeof vi.spyOn>
{
    return vi.spyOn(adminApi, 'sendJson').mockResolvedValue(result as never);
}

async function mount<T extends HTMLElement & { updateComplete: Promise<boolean> }>(tag: string, providerId?: string): Promise<T>
{
    const el = document.createElement(tag) as T & { providerId?: string };
    if (providerId !== undefined) el.providerId = providerId;
    document.body.append(el);
    await settle(el);
    return el;
}

async function type(el: AdminSamlFormPage, name: string, value: string): Promise<void>
{
    const input = el.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!;
    input.value = value;
    input.dispatchEvent(new InputEvent('input'));
    await el.updateComplete;
}

async function submit(el: AdminSamlFormPage): Promise<void>
{
    el.querySelector('form')!.dispatchEvent(new SubmitEvent('submit', { cancelable: true }));
    await settle(el);
}

beforeEach(() =>
{
    document.head.innerHTML = '<base href="/authstack/admin/">';
    adminApi.init();
});

afterEach(() =>
{
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    history.pushState({}, '', '/');
    vi.restoreAllMocks();
});

describe('the SAML list', () =>
{
    it('shows each provider with its source, domains, state and last attempt', async () =>
    {
        stubGet({ '/admin/api/saml/providers': list() });

        const el = await mount<AdminSamlListPage>('admin-saml-list-page');

        const rows = [...el.querySelectorAll('tbody tr')].map(text);
        expect(rows[0]).toBe('globex Settings globex.com On —');
        expect(rows[1]).toContain('Acme Corp acme Added here acme.co.uk, acme.com Off Setup error: audience');
        expect(el.querySelector<HTMLAnchorElement>('a[data-provider-id="acme"]')!.getAttribute('href')).toBe('/authstack/admin/saml/acme');
        expect(el.querySelector<HTMLAnchorElement>('a.admin-btn')!.getAttribute('href')).toBe('/authstack/admin/saml-add');
    });

    it('says why no provider can be added, in place of the button', async () =>
    {
        stubGet({ '/admin/api/saml/providers': list({ canAdd: false, cannotAddReason: 'Set AuthStack:Saml:SpEntityId first.' }) });

        const el = await mount<AdminSamlListPage>('admin-saml-list-page');

        expect(el.querySelector('a.admin-btn')).toBeNull();
        expect(text(el.querySelector('.admin-setup-banner'))).toBe('Set AuthStack:Saml:SpEntityId first.');
    });
});

describe('adding a SAML provider', () =>
{
    it('shows the values to give the IdP first, following the id as it is typed', async () =>
    {
        stubGet({ '/admin/api/saml/providers': list() });
        const el = await mount<AdminSamlFormPage>('admin-saml-form-page');

        expect(text(el)).toContain('https://app.example.test/authstack/saml/{id}/callback');
        await type(el, 'id', 'acme');

        expect(text(el)).toContain('https://app.example.test/authstack/saml/acme/callback');
        expect(text(el)).toContain('https://app.example.test/authstack/saml/acme/metadata');
        expect(text(el)).toContain('https://app.example.test');
    });

    it('sends the provider from its metadata URL, and opens its page once added', async () =>
    {
        stubGet({ '/admin/api/saml/providers': list() });
        const send = stubSend({ ok: true, status: 201, data: { ...stored, id: 'acme' } });
        const el = await mount<AdminSamlFormPage>('admin-saml-form-page');

        await type(el, 'id', ' acme ');
        await type(el, 'name', 'Acme Corp');
        await type(el, 'metadataUrl', 'https://idp.acme.test/metadata');
        await type(el, 'emailDomains', 'acme.com, acme.co.uk ACME.de');
        await submit(el);

        expect(send).toHaveBeenCalledWith('POST', '/admin/api/saml/providers', expect.objectContaining({
            id: 'acme',
            name: 'Acme Corp',
            enabled: true,
            metadataUrl: 'https://idp.acme.test/metadata',
            idpEntityId: null,
            emailDomains: ['acme.com', 'acme.co.uk', 'ACME.de'],
            nameIdFormat: 'emailAddress',
            metadataRefreshIntervalHours: 12,
            httpTimeoutSeconds: 60,
        }));
        expect(location.pathname).toBe('/authstack/admin/saml/acme');
    });

    it('shows each refusal by the field it names, and one with no field at the top', async () =>
    {
        stubGet({ '/admin/api/saml/providers': list() });
        stubSend({
            ok: false, status: 400, refusal: {
                error: 'validation_error', message: 'x', errors: [
                    { field: 'metadataUrl', message: "Metadata URL 'https://idp.acme.test/metadata' couldn't be read as the IdP's metadata." },
                    { field: 'emailDomains', message: "Email domains lists 'globex.com', which SAML provider 'globex' has." },
                    { field: null, message: 'AuthStack:Saml:SpEntityId isn\'t set.' },
                ],
            },
        });
        const el = await mount<AdminSamlFormPage>('admin-saml-form-page');

        await submit(el);

        expect(text(el.querySelector('#saml-form-metadataUrl-error'))).toContain("couldn't be read as the IdP's metadata");
        expect(text(el.querySelector('#saml-form-emailDomains-error'))).toContain("'globex.com'");
        expect(el.querySelector('#saml-form-metadataUrl')!.getAttribute('aria-invalid')).toBe('true');
        expect(el.querySelector('#saml-form-metadataUrl')!.getAttribute('aria-describedby')).toContain('saml-form-metadataUrl-error');
        const top = text(el.querySelector('.admin-form__errors'));
        expect(top).toContain("AuthStack:Saml:SpEntityId isn't set.");
        expect(top).toContain('2 fields need a change.');
    });

    it('puts "set the metadata URL or the three" by the first of the three when they are shown', async () =>
    {
        stubGet({ '/admin/api/saml/providers': list() });
        stubSend({
            ok: false, status: 400, refusal: {
                error: 'validation_error', message: 'x',
                errors: [{ field: 'metadataUrl', message: "The provider needs the IdP's metadata." }],
            },
        });
        const el = await mount<AdminSamlFormPage>('admin-saml-form-page');
        el.querySelector<HTMLInputElement>('input[value="manual"]')!.click();
        await el.updateComplete;

        await submit(el);

        expect(text(el.querySelector('#saml-form-idpEntityId-error'))).toContain("needs the IdP's metadata");
    });

    it.each([
        ['metadataRefreshIntervalHours', '24h', 'Metadata refresh interval must be a number of hours'],
        ['httpTimeoutSeconds', '1.5', 'HTTP timeout must be a whole number of seconds'],
        ['httpTimeoutSeconds', 'sixty', 'HTTP timeout must be a whole number of seconds'],
    ])('refuses %s typed as %s by its field, in the open Advanced section, and sends nothing', async (field, typed, message) =>
    {
        stubGet({ '/admin/api/saml/providers': list() });
        const send = stubSend({ ok: true, status: 201, data: stored });
        const el = await mount<AdminSamlFormPage>('admin-saml-form-page');

        await type(el, field, typed);
        await submit(el);

        expect(send).not.toHaveBeenCalled();
        expect(text(el.querySelector(`#saml-form-${field}-error`))).toContain(message);
        expect(el.querySelector('details')!.hasAttribute('open')).toBe(true);
        expect(text(el.querySelector('.admin-form__errors'))).toBe('One field needs a change.');
    });

    it('sends an empty number as null, for the default', async () =>
    {
        stubGet({ '/admin/api/saml/providers': list() });
        const send = stubSend({ ok: true, status: 201, data: stored });
        const el = await mount<AdminSamlFormPage>('admin-saml-form-page');

        await type(el, 'metadataRefreshIntervalHours', ' ');
        await type(el, 'httpTimeoutSeconds', ' 30 ');
        await submit(el);

        expect(send).toHaveBeenCalledWith('POST', '/admin/api/saml/providers',
            expect.objectContaining({ metadataRefreshIntervalHours: null, httpTimeoutSeconds: 30 }));
    });

    it('says why the form can\'t be used when no provider can be added', async () =>
    {
        stubGet({ '/admin/api/saml/providers': list({ canAdd: false, cannotAddReason: 'Set AuthStack:Saml:SpEntityId first.' }) });

        const el = await mount<AdminSamlFormPage>('admin-saml-form-page');

        expect(el.querySelector('form')).toBeNull();
        expect(text(el.querySelector('[role="alert"]'))).toBe('Set AuthStack:Saml:SpEntityId first.');
    });
});

describe('editing a SAML provider', () =>
{
    it('opens on the stored values, the three of an IdP without a metadata URL among them', async () =>
    {
        stubGet({ '/admin/api/saml/providers/acme': page() });

        const el = await mount<AdminSamlFormPage>('admin-saml-form-page', 'acme');

        expect(el.querySelector('[name="id"]')).toBeNull();
        expect(el.querySelector<HTMLInputElement>('[name="name"]')!.value).toBe('Acme Corp');
        expect(el.querySelector<HTMLInputElement>('input[value="manual"]')!.checked).toBe(true);
        expect(el.querySelector<HTMLInputElement>('[name="idpEntityId"]')!.value).toBe('https://idp.acme.test');
        expect(el.querySelector<HTMLTextAreaElement>('[name="idpCertificate"]')!.value).toContain('BEGIN CERTIFICATE');
        expect(el.querySelector<HTMLInputElement>('[name="emailDomains"]')!.value).toBe('acme.com, acme.co.uk');
        expect(el.querySelector<HTMLInputElement>('[name="forceAuthn"]')!.checked).toBe(true);
    });

    it('saves on the version it opened, with the IdP fields of the source chosen', async () =>
    {
        stubGet({ '/admin/api/saml/providers/acme': page() });
        const send = stubSend({ ok: true, status: 200, data: stored });
        const el = await mount<AdminSamlFormPage>('admin-saml-form-page', 'acme');

        await type(el, 'name', 'Acme Inc');
        await submit(el);

        expect(send).toHaveBeenCalledWith('PUT', '/admin/api/saml/providers/acme', expect.objectContaining({
            id: undefined,
            name: 'Acme Inc',
            version: 3,
            metadataUrl: null,
            idpEntityId: 'https://idp.acme.test',
            ssoUrl: 'https://idp.acme.test/sso',
        }));
    });

    it('says when the provider changed meanwhile', async () =>
    {
        stubGet({ '/admin/api/saml/providers/acme': page() });
        stubSend({ ok: false, status: 409, refusal: { error: 'changed', message: 'The provider was changed meanwhile.' } });
        const el = await mount<AdminSamlFormPage>('admin-saml-form-page', 'acme');

        await submit(el);

        expect(text(el.querySelector('.admin-form__errors'))).toBe('The provider was changed meanwhile.');
    });

    it('has no form for a provider of the settings', async () =>
    {
        stubGet({ '/admin/api/saml/providers/acme': page({ source: 'settings', stored: null }) });

        const el = await mount<AdminSamlFormPage>('admin-saml-form-page', 'acme');

        expect(el.querySelector('form')).toBeNull();
        expect(text(el)).toContain("in the app's settings, and is changed there");
    });
});

describe('a SAML provider\'s page', () =>
{
    it('offers edit, turn off and delete for a provider added here', async () =>
    {
        stubGet({ '/admin/api/saml/providers/acme': page() });

        const el = await mount<AdminSamlPage>('admin-saml-page', 'acme');

        expect(text(el.querySelector('h1'))).toBe('SAML: Acme Corp');
        expect(el.querySelector<HTMLAnchorElement>('a.admin-btn')!.getAttribute('href')).toBe('/authstack/admin/saml/acme/edit');
        expect([...el.querySelectorAll('button.admin-btn')].map(text)).toEqual(['Turn off', 'Delete']);
        expect(text(el)).toContain('by other@example.com');
    });

    it('offers nothing to change for a provider of the settings', async () =>
    {
        stubGet({ '/admin/api/saml/providers/acme': page({ source: 'settings', stored: null }) });

        const el = await mount<AdminSamlPage>('admin-saml-page', 'acme');

        expect(el.querySelector('.admin-btn')).toBeNull();
        expect(text(el)).toContain("The app's settings, where it is changed");
    });

    it('turns a provider off once confirmed, and loads it again', async () =>
    {
        stubGet({ '/admin/api/saml/providers/acme': page() });
        const post = vi.spyOn(adminApi, 'postJson').mockResolvedValue({ ok: true, data: undefined });
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        const el = await mount<AdminSamlPage>('admin-saml-page', 'acme');

        stubGet({ '/admin/api/saml/providers/acme': page({ enabled: false, stored: { ...stored, enabled: false } }) });
        el.querySelector<HTMLButtonElement>('button.admin-btn')!.click();
        await settle(el);

        expect(post).toHaveBeenCalledWith('/admin/api/saml/providers/acme/disable');
        expect(text(el)).toContain("Off — people can't sign in with it");
        expect(text(el.querySelector('button.admin-btn'))).toBe('Turn on');
    });

    it('turns a provider that is off on without asking', async () =>
    {
        stubGet({ '/admin/api/saml/providers/acme': page({ enabled: false, stored: { ...stored, enabled: false } }) });
        const post = vi.spyOn(adminApi, 'postJson').mockResolvedValue({ ok: true, data: undefined });
        const confirm = vi.spyOn(window, 'confirm');
        const el = await mount<AdminSamlPage>('admin-saml-page', 'acme');

        expect(text(el)).toContain("Off — people can't sign in with it");
        el.querySelector<HTMLButtonElement>('button.admin-btn')!.click();
        await settle(el);

        expect(confirm).not.toHaveBeenCalled();
        expect(post).toHaveBeenCalledWith('/admin/api/saml/providers/acme/enable');
    });

    it('deletes a provider once confirmed, and goes back to the list', async () =>
    {
        stubGet({ '/admin/api/saml/providers/acme': page() });
        const remove = vi.spyOn(adminApi, 'deleteJson').mockResolvedValue({ ok: true, data: undefined });
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        const el = await mount<AdminSamlPage>('admin-saml-page', 'acme');

        [...el.querySelectorAll<HTMLButtonElement>('button.admin-btn')].find(b => text(b) === 'Delete')!.click();
        await settle(el);

        expect(remove).toHaveBeenCalledWith('/admin/api/saml/providers/acme');
        expect(location.pathname).toBe('/authstack/admin/saml');
    });

    it('deletes nothing when the admin cancels', async () =>
    {
        stubGet({ '/admin/api/saml/providers/acme': page() });
        const remove = vi.spyOn(adminApi, 'deleteJson');
        vi.spyOn(window, 'confirm').mockReturnValue(false);
        const el = await mount<AdminSamlPage>('admin-saml-page', 'acme');

        [...el.querySelectorAll<HTMLButtonElement>('button.admin-btn')].find(b => text(b) === 'Delete')!.click();
        await settle(el);

        expect(remove).not.toHaveBeenCalled();
    });
});
