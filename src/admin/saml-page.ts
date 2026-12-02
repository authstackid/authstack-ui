import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { adminApi } from './admin-api.js';
import { adminHref, adminLinkClick, adminNavigate } from './admin-router.js';

interface CertificateFact
{
    thumbprint: string;
    notBefore:  string;
    notAfter:   string;
}

interface Facts
{
    requestId:           string | null;
    issuer:              string | null;
    expectedIssuer:      string | null;
    audiences:           string[];
    expectedAudience:    string | null;
    destination:         string | null;
    recipient:           string | null;
    status:              string | null;
    subStatus:           string | null;
    statusMessage:       string | null;
    encrypted:           boolean;
    signed:              string | null;
    signingCertificate:  CertificateFact | null;
    trustedCertificates: CertificateFact[];
    notBefore:           string | null;
    notOnOrAfter:        string | null;
    nameIdFormat:        string | null;
    attributeNames:      string[];
    emailDomain:         string | null;
    userId:              string | null;
}

interface Line
{
    rule: string;
    side: string;
    text: string;
}

export interface SamlAttempt
{
    reference:   string;
    startedAt:   string | null;
    answeredAt:  string | null;
    outcome:     string;
    reason:      string | null;
    callbackUrl: string;
    facts:       Facts | null;
    line:        Line | null;
}

interface OutcomeCount
{
    outcome: string;
    reason:  string | null;
    count:   number;
}

/** A provider added in the admin area, all of it: nothing about an IdP is secret. */
export interface StoredSamlProvider
{
    id:                           string;
    name:                         string;
    enabled:                      boolean;
    version:                      number;
    metadataUrl:                  string | null;
    idpEntityId:                  string | null;
    ssoUrl:                       string | null;
    idpCertificate:               string | null;
    emailDomains:                 string[];
    nameIdFormat:                 string;
    signRequests:                 boolean;
    forceAuthn:                   boolean;
    metadataRefreshIntervalHours: number;
    httpTimeoutSeconds:           number;
    createdBy:                    string;
    createdAt:                    string;
    updatedBy:                    string;
    updatedAt:                    string;
}

export interface SamlPageResponse
{
    id:              string;
    name:            string;
    source:          'settings' | 'admin';
    enabled:         boolean;
    stored:          StoredSamlProvider | null;
    canSignRequests: boolean;
    recording:       boolean;
    ringSize:  number;
    giveToIdp:
    {
        spEntityId:   string;
        callbackUrls: string[];
        metadataUrls: string[];
    };
    trusted:
    {
        entityId:     string | null;
        ssoUrl:       string | null;
        certificates: CertificateFact[];
        error:        string | null;
    };
    emailDomains: string[];
    counts:       OutcomeCount[];
    attempts:     SamlAttempt[];
}

const OUTCOME_LABELS: Record<string, string> = {
    signed_in: 'Signed in',
    registration: 'Sent to registration',
    restarted: "Restarted from the IdP's dashboard",
    pending: 'Waiting for the IdP',
    unanswered: 'No answer',
    metadata_unavailable: 'IdP metadata unavailable',
    provider_setup_error: 'Setup error',
    provider_denied: 'Refused by the IdP',
    provider_error: 'IdP error',
    state_replayed: 'Request not found',
    csrf_missing: 'Sign-in cookie missing',
    csrf_invalid: 'Sign-in cookie changed',
    email_unverified: 'Address outside the domains',
    token_invalid: 'Unreadable response',
    user_locked: 'Account locked',
};

const SIDE_LABELS: Record<string, string> = {
    sp: 'The app',
    idp: 'The IdP',
    both: 'Both disagree',
    deployment: 'How the app runs',
    neither: 'Neither side',
};

/** An attempt's outcome in words, with the failed check of a setup error. */
export function outcomeLabel(outcome: string, reason: string | null): string
{
    const label = OUTCOME_LABELS[outcome] ?? outcome;
    return reason ? `${label}: ${reason}` : label;
}

/**
 * One SAML provider: the values to give the IdP, what the app trusts, and the record of recent
 * sign-in attempts, each refused or unanswered one with the side to fix and what to change. An
 * attempt is found by the reference its error screen showed the customer's IT admin. A provider added
 * here is edited, turned off and on, and deleted here; one from the settings is changed there.
 */
@customElement('admin-saml-page')
export class AdminSamlPage extends LitElement
{
    @property({ type: String }) accessor providerId = '';

    @state() private accessor _page: SamlPageResponse | null = null;
    @state() private accessor _loading = true;
    @state() private accessor _error: string | null = null;
    @state() private accessor _notFound = false;
    @state() private accessor _referenceInput = '';
    @state() private accessor _found: SamlAttempt | null = null;
    @state() private accessor _findError: string | null = null;
    @state() private accessor _working = false;
    @state() private accessor _actionError: string | null = null;

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override willUpdate(changed: Map<string, unknown>): void
    {
        if (changed.has('providerId'))
        {
            this._page = null;
            this._found = null;
            this._findError = null;
            this._actionError = null;
        }
    }

    override updated(changed: Map<string, unknown>): void
    {
        if (changed.has('providerId')) void this._load();
    }

    private async _load(): Promise<void>
    {
        const providerId = this.providerId;
        if (!providerId) return;
        this._loading = true;
        this._error = null;
        this._notFound = false;

        const result = await adminApi.getJson<SamlPageResponse>(`/admin/api/saml/providers/${encodeURIComponent(providerId)}`);
        if (providerId !== this.providerId) return;
        this._loading = false;

        if (!result.ok)
        {
            if (result.status === 404) this._notFound = true;
            else this._error = `Could not load this provider (${result.status}).`;
            return;
        }

        this._page = result.data;
    }

    private async _onFind(e: SubmitEvent): Promise<void>
    {
        e.preventDefault();
        const reference = this._referenceInput.trim();
        if (!reference) return;
        this._found = null;
        this._findError = null;

        const result = await adminApi.getJson<SamlAttempt>(
            `/admin/api/saml/providers/${encodeURIComponent(this.providerId)}/attempts/${encodeURIComponent(reference)}`);
        if (result.ok) this._found = result.data;
        else this._findError = result.status === 404
            ? `No attempt with reference ${reference} in the record. It may have been pushed out by newer ones.`
            : `Could not look the reference up (${result.status}).`;
    }

    private _onReferenceInput(e: InputEvent): void
    {
        this._referenceInput = (e.target as HTMLInputElement).value;
    }

    private _backToList(e: MouseEvent): void
    {
        adminLinkClick(e, '/saml');
    }

    private _onEdit(e: MouseEvent): void
    {
        adminLinkClick(e, `/saml/${encodeURIComponent(this.providerId)}/edit`);
    }

    private async _onToggle(): Promise<void>
    {
        const page = this._page;
        if (this._working || !page) return;
        const action = page.enabled ? 'disable' : 'enable';
        if (page.enabled && !window.confirm(
            `Turn ${page.name} off? People can't sign in with it until it is on again. Its setup and its record of attempts stay.`))
            return;

        this._working = true;
        this._actionError = null;
        const result = await adminApi.postJson(`/admin/api/saml/providers/${encodeURIComponent(page.id)}/${action}`);
        this._working = false;

        if (result.ok) { void this._load(); return; }
        this._actionError = `Could not turn this provider ${page.enabled ? 'off' : 'on'} (${result.status}).`;
    }

    private async _onDelete(): Promise<void>
    {
        const page = this._page;
        if (this._working || !page) return;
        if (!window.confirm(
            `Delete ${page.name}? Its setup and its record of attempts go. The accounts made through it stay, and can sign in another way.`))
            return;

        this._working = true;
        this._actionError = null;
        const result = await adminApi.deleteJson(`/admin/api/saml/providers/${encodeURIComponent(page.id)}`);
        this._working = false;

        if (result.ok) { adminNavigate('/saml'); return; }
        this._actionError = `Could not delete this provider (${result.status}).`;
    }

    private static _formatDate(iso: string | null): string
    {
        if (!iso) return '—';
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
    }

    override render()
    {
        return html`
            <a href=${adminHref('/saml')} @click=${this._backToList}>&larr; SAML</a>
            <h1>SAML: ${this._page?.name ?? this.providerId}</h1>

            ${this._loading ? html`<p>Loading…</p>` : nothing}
            ${this._notFound ? html`<p>No SAML provider with this id.</p>` : nothing}
            ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}
            ${this._page ? this._content(this._page) : nothing}
        `;
    }

    private _content(page: SamlPageResponse)
    {
        return html`
            ${this._about(page)}

            <section class="rl-column rl-gap-s">
                <h2>Give these to the IdP</h2>
                <dl class="admin-profile">
                    <dt>Entity ID</dt><dd><code>${page.giveToIdp.spEntityId}</code></dd>
                    <dt>Callback URL</dt>
                    <dd>${page.giveToIdp.callbackUrls.map(url => html`<div><code>${url}</code></div>`)}</dd>
                    <dt>SP metadata</dt>
                    <dd>${page.giveToIdp.metadataUrls.map(url => html`<div><code>${url}</code></div>`)}</dd>
                </dl>
            </section>

            <section class="rl-column rl-gap-s">
                <h2>What the app trusts</h2>
                <dl class="admin-profile">
                    <dt>Email domains</dt><dd>${page.emailDomains.join(', ')}</dd>
                </dl>
                ${page.trusted.error ? html`<p role="alert">${page.trusted.error}</p>` : html`
                    <dl class="admin-profile">
                        <dt>IdP entity ID</dt><dd><code>${page.trusted.entityId}</code></dd>
                        <dt>IdP sign-in URL</dt><dd><code>${page.trusted.ssoUrl}</code></dd>
                    </dl>
                    <table class="admin-table">
                        <thead><tr><th>Signing certificate</th><th>Valid from</th><th>Expires</th></tr></thead>
                        <tbody>
                            ${page.trusted.certificates.map(c => html`
                                <tr>
                                    <td><code>${c.thumbprint}</code></td>
                                    <td>${AdminSamlPage._formatDate(c.notBefore)}</td>
                                    <td>${AdminSamlPage._formatDate(c.notAfter)}</td>
                                </tr>
                            `)}
                        </tbody>
                    </table>
                `}
            </section>

            <section class="rl-column rl-gap-s">
                <h2>Find by reference</h2>
                <p class="rl-color-text-muted">
                    The reference a failed sign-in's error screen shows, which the customer's IT admin can quote.
                </p>
                <form class="admin-search rl-row rl-gap-s" @submit=${this._onFind}>
                    <input
                        type="text"
                        aria-label="Reference"
                        placeholder="Reference"
                        .value=${this._referenceInput}
                        @input=${this._onReferenceInput} />
                    <button type="submit">Find</button>
                </form>
                ${this._findError ? html`<p role="alert">${this._findError}</p>` : nothing}
                ${this._found ? html`
                    <table class="admin-table admin-saml-found">
                        ${this._attemptsHead()}
                        <tbody>${this._attemptRow(this._found)}</tbody>
                    </table>
                ` : nothing}
            </section>

            <section class="rl-column rl-gap-s">
                <h2>Recent attempts</h2>
                ${page.recording ? html`
                    <p class="rl-color-text-muted">
                        The last ${page.ringSize} sign-in attempts through this provider, newest first.
                    </p>
                ` : html`
                    <p>This app's stores keep no record of SAML attempts: only the log has them.</p>
                `}
                ${page.counts.length === 0 ? nothing : html`
                    <ul class="admin-saml-counts rl-row rl-gap-m">
                        ${page.counts.map(c => html`
                            <li><strong>${c.count}</strong> ${outcomeLabel(c.outcome, c.reason)}</li>
                        `)}
                    </ul>
                `}
                ${page.attempts.length === 0 ? html`<p>No attempts recorded yet.</p>` : html`
                    <table class="admin-table">
                        ${this._attemptsHead()}
                        <tbody>${page.attempts.map(a => this._attemptRow(a))}</tbody>
                    </table>
                `}
            </section>
        `;
    }

    /** Where the provider comes from, whether it is on, and what can be done with it here. */
    private _about(page: SamlPageResponse)
    {
        const stored = page.stored;
        return html`
            <section class="rl-column rl-gap-s">
                <dl class="admin-profile">
                    <dt>Id</dt><dd><code>${page.id}</code></dd>
                    <dt>Source</dt><dd>${stored ? 'Added here' : 'The app\'s settings, where it is changed'}</dd>
                    <dt>Sign-in</dt><dd>${page.enabled
                        ? html`<span class="admin-status">On</span>`
                        : html`<span class="admin-status admin-status--locked">Off</span> — people can't sign in with it`}</dd>
                    ${stored ? html`
                        <dt>Added</dt><dd>${AdminSamlPage._formatDate(stored.createdAt)} by ${stored.createdBy}</dd>
                        <dt>Last changed</dt><dd>${AdminSamlPage._formatDate(stored.updatedAt)} by ${stored.updatedBy}</dd>
                    ` : nothing}
                </dl>
                ${stored ? html`
                    <div class="rl-row rl-gap-s">
                        <a class="admin-btn" href=${adminHref(`/saml/${encodeURIComponent(page.id)}/edit`)} @click=${this._onEdit}>Edit</a>
                        <button class="admin-btn ${page.enabled ? 'admin-btn--danger' : ''}" ?disabled=${this._working} @click=${this._onToggle}>
                            ${page.enabled ? 'Turn off' : 'Turn on'}
                        </button>
                        <button class="admin-btn admin-btn--danger" ?disabled=${this._working} @click=${this._onDelete}>Delete</button>
                    </div>
                ` : nothing}
                ${this._actionError ? html`<p role="alert">${this._actionError}</p>` : nothing}
            </section>
        `;
    }

    private _attemptsHead()
    {
        return html`
            <thead><tr><th>When</th><th>Outcome</th><th>Side to fix</th><th>What to change</th><th>Reference</th></tr></thead>
        `;
    }

    private _attemptRow(a: SamlAttempt)
    {
        return html`
            <tr>
                <td>${AdminSamlPage._formatDate(a.answeredAt ?? a.startedAt)}</td>
                <td>${outcomeLabel(a.outcome, a.reason)}</td>
                <td>${a.line ? html`<span class="admin-side">${SIDE_LABELS[a.line.side] ?? a.line.side}</span>` : '—'}</td>
                <td>
                    ${a.line ? a.line.text : '—'}
                    ${a.facts ? this._facts(a.facts) : nothing}
                </td>
                <td><code>${a.reference}</code></td>
            </tr>
        `;
    }

    /** What the IdP sent beside what the app expected, for an admin who wants to see past the line. */
    private _facts(f: Facts)
    {
        const rows: [string, string][] = [];
        const add = (label: string, value: string | null | undefined) =>
        {
            if (value) rows.push([label, value]);
        };
        add('Issuer', f.issuer && f.expectedIssuer && f.issuer !== f.expectedIssuer
            ? `${f.issuer} (the app trusts ${f.expectedIssuer})` : f.issuer);
        add('Audience', f.audiences.length ? f.audiences.join(', ') : null);
        add('Destination', f.destination);
        add('Recipient', f.recipient);
        add('Status', f.status && f.status !== 'Success'
            ? [f.status, f.subStatus, f.statusMessage].filter(Boolean).join(' · ') : null);
        add('Signed', f.signed);
        add('Signing certificate', f.signingCertificate?.thumbprint);
        add('Not before', f.notBefore);
        add('Not on or after', f.notOnOrAfter);
        add('NameID format', f.nameIdFormat);
        add('Attributes', f.attributeNames.length ? f.attributeNames.join(', ') : null);
        add('Address domain', f.emailDomain);
        add('Account', f.userId);
        if (rows.length === 0) return nothing;

        return html`
            <details>
                <summary>What the IdP sent</summary>
                <dl class="admin-profile">
                    ${rows.map(([label, value]) => html`<dt>${label}</dt><dd>${value}</dd>`)}
                </dl>
            </details>
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'admin-saml-page': AdminSamlPage;
    }
}
