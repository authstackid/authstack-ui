import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi } from '../src/admin/admin-api.js';
import '../src/admin/saml-page.js';
import type { AdminSamlPage, SamlAttempt, SamlPageResponse } from '../src/admin/saml-page.js';

const audienceAttempt: SamlAttempt = {
    reference: '042Xk3ab',
    startedAt: '2026-12-02T10:00:00Z',
    answeredAt: '2026-12-02T10:00:20Z',
    outcome: 'provider_setup_error',
    reason: 'audience',
    callbackUrl: 'https://app.example.test/authstack/saml/acme/callback',
    facts: {
        requestId: '042Xk3ab',
        issuer: 'https://idp.example.test/saml',
        expectedIssuer: 'https://idp.example.test/saml',
        audiences: ['https://other.example.test'],
        expectedAudience: 'https://app.example.test',
        destination: null,
        recipient: null,
        status: 'Success',
        subStatus: null,
        statusMessage: null,
        encrypted: false,
        signed: 'assertion',
        signingCertificate: null,
        trustedCertificates: [],
        notBefore: null,
        notOnOrAfter: null,
        nameIdFormat: null,
        attributeNames: ['mail'],
        emailDomain: null,
        userId: null,
    },
    line: { rule: 'audience', side: 'both', text: 'The IdP sent audience https://other.example.test, the app expects https://app.example.test.' },
};

const unanswered: SamlAttempt = {
    reference: '043Ab12c',
    startedAt: '2026-12-02T09:00:00Z',
    answeredAt: null,
    outcome: 'unanswered',
    reason: null,
    callbackUrl: 'https://app.example.test/authstack/saml/acme/callback',
    facts: null,
    line: { rule: 'no_answers', side: 'idp', text: 'No request comes back.' },
};

function page(overrides: Partial<SamlPageResponse> = {}): SamlPageResponse
{
    return {
        id: 'acme',
        name: 'acme',
        source: 'settings',
        enabled: true,
        stored: null,
        canSignRequests: false,
        recording: true,
        ringSize: 200,
        giveToIdp: {
            spEntityId: 'https://app.example.test',
            callbackUrls: ['https://app.example.test/authstack/saml/acme/callback'],
            metadataUrls: ['https://app.example.test/authstack/saml/acme/metadata'],
        },
        trusted: {
            entityId: 'https://idp.example.test/saml',
            ssoUrl: 'https://idp.example.test/sso',
            certificates: [{ thumbprint: 'AB12CD', notBefore: '2026-01-01T00:00:00Z', notAfter: '2027-01-01T00:00:00Z' }],
            error: null,
        },
        emailDomains: ['acme.com'],
        counts: [{ outcome: 'provider_setup_error', reason: 'audience', count: 1 }, { outcome: 'unanswered', reason: null, count: 1 }],
        attempts: [audienceAttempt, unanswered],
        ...overrides,
    };
}

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

async function settle(el: AdminSamlPage): Promise<void>
{
    await el.updateComplete;
    await flush();
    await el.updateComplete;
}

async function mount(providerId = 'acme'): Promise<AdminSamlPage>
{
    const el = document.createElement('admin-saml-page');
    el.providerId = providerId;
    document.body.append(el);
    await settle(el);
    return el;
}

/** Answers the page and each attempt by its reference; 404 for anything else. */
function stubApi(response: SamlPageResponse | null): ReturnType<typeof vi.spyOn>
{
    return vi.spyOn(adminApi, 'getJson').mockImplementation((async (path: string) =>
    {
        if (path === '/admin/api/saml/providers/acme' && response) return { ok: true, data: response };
        const found = response?.attempts.find(a => path === `/admin/api/saml/providers/acme/attempts/${a.reference}`);
        return found ? { ok: true, data: found } : { ok: false, status: 404 };
    }) as never);
}

const text = (el: Element) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** Each term of the description lists inside an element, with its value. */
function terms(el: Element): Record<string, string>
{
    return Object.fromEntries([...el.querySelectorAll('dt')].map(dt => [text(dt), text(dt.nextElementSibling!)]));
}

beforeEach(() => adminApi.init());

afterEach(() =>
{
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

describe('admin SAML page', () =>
{
    it('shows the values to give the IdP and what the app trusts', async () =>
    {
        stubApi(page());

        const el = await mount();

        expect(text(el)).toContain('https://app.example.test/authstack/saml/acme/callback');
        expect(text(el)).toContain('https://app.example.test/authstack/saml/acme/metadata');
        expect(text(el)).toContain('https://idp.example.test/sso');
        expect(text(el)).toContain('AB12CD');
    });

    it('shows each attempt with the side to fix and what to change', async () =>
    {
        stubApi(page());

        const el = await mount();

        const rows = [...el.querySelectorAll('tbody tr')].map(text).filter(row => row.includes('042Xk3ab') || row.includes('043Ab12c'));
        expect(rows[0]).toContain('Setup error: audience');
        expect(rows[0]).toContain('Both disagree');
        expect(rows[0]).toContain('The IdP sent audience https://other.example.test');
        expect(rows[1]).toContain('No answer');
        expect(rows[1]).toContain('The IdP');
    });

    it('counts each outcome', async () =>
    {
        stubApi(page());

        const el = await mount();

        expect(text(el.querySelector('.admin-saml-counts')!)).toBe('1 Setup error: audience 1 No answer');
    });

    it('finds an attempt by the reference its error screen showed', async () =>
    {
        stubApi(page());
        const el = await mount();

        const input = el.querySelector<HTMLInputElement>('input[aria-label="Reference"]')!;
        input.value = ' 042Xk3ab ';
        input.dispatchEvent(new InputEvent('input'));
        el.querySelector('form')!.dispatchEvent(new SubmitEvent('submit', { cancelable: true }));
        await settle(el);

        expect(text(el.querySelector('.admin-saml-found')!)).toContain('Both disagree');
    });

    it('says when a reference is not in the record', async () =>
    {
        stubApi(page());
        const el = await mount();

        const input = el.querySelector<HTMLInputElement>('input[aria-label="Reference"]')!;
        input.value = 'zzzzzzzz';
        input.dispatchEvent(new InputEvent('input'));
        el.querySelector('form')!.dispatchEvent(new SubmitEvent('submit', { cancelable: true }));
        await settle(el);

        expect(text(el.querySelector('[role="alert"]')!)).toContain('No attempt with reference zzzzzzzz');
    });

    it('says when the app keeps no record', async () =>
    {
        stubApi(page({ recording: false, counts: [], attempts: [] }));

        const el = await mount();

        expect(text(el)).toContain('keep no record of SAML attempts');
    });

    it('shows why the IdP metadata is missing, and still the email domains from the settings', async () =>
    {
        stubApi(page({ trusted: { entityId: null, ssoUrl: null, certificates: [], error: 'The IdP\'s metadata couldn\'t be fetched.' } }));

        const el = await mount();

        expect(text(el.querySelector('[role="alert"]')!)).toContain('metadata couldn\'t be fetched');
        expect(terms(el)['Email domains']).toBe('acme.com');
    });

    it('shows what the IdP sent beside what the app expected', async () =>
    {
        const attempt: SamlAttempt = {
            ...audienceAttempt,
            facts: {
                ...audienceAttempt.facts!,
                issuer: 'https://other-idp.example.test',
                status: 'Responder',
                subStatus: 'RequestDenied',
                statusMessage: 'Not assigned',
            },
        };
        stubApi(page({ attempts: [attempt] }));

        const el = await mount();

        const sent = terms(el.querySelector('tbody details')!);
        expect(sent['Issuer']).toBe('https://other-idp.example.test (the app trusts https://idp.example.test/saml)');
        expect(sent['Audience']).toBe('https://other.example.test');
        expect(sent['Status']).toBe('Responder · RequestDenied · Not assigned');
        expect(sent['Attributes']).toBe('mail');
    });

    it('says so for an unknown provider', async () =>
    {
        stubApi(null);

        const el = await mount();

        expect(text(el)).toContain('No SAML provider with this id.');
    });
});

describe('admin Config page', () =>
{
    it.each(['saml', 'SAML', 'Saml'])('links a SAML provider of type %s to its page', async (type) =>
    {
        await import('../src/admin/config-page.js');
        vi.spyOn(adminApi, 'getJson').mockResolvedValue({
            ok: true,
            data: {
                providers: [
                    { id: 'acme', type, configured: true, registered: true, clientId: '', clientSecretFingerprint: null, tenant: null },
                    { id: 'github', type: 'oauth', configured: true, registered: true, clientId: 'gh', clientSecretFingerprint: 'ab', tenant: null },
                ],
                settings: null,
            },
        } as never);

        const el = document.createElement('admin-config-page');
        document.body.append(el);
        await el.updateComplete;
        await flush();
        await el.updateComplete;

        const links = [...el.querySelectorAll('tbody a')];
        expect(links.map(a => a.textContent?.trim())).toEqual(['acme']);
        expect(links[0].getAttribute('href')).toBe(`${adminApi.root}/saml/acme`);
    });
});
