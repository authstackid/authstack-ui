import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { adminApi } from './admin-api.js';
import { adminHref, adminLinkClick } from './admin-router.js';

interface ProviderRow
{
    id:                      string;
    type:                    string;
    configured:              boolean;
    registered:              boolean;
    clientId:                string;
    clientSecretFingerprint: string | null;
    tenant:                  string | null;
}

interface SettingsInfo
{
    jwtIssuer:              string;
    jwtAudience:            string;
    accessTokenMinutes:     number;
    sessionIdleMinutes:     number;
    sessionAbsoluteMinutes: number | null;
    rotationGraceSeconds:   number;
    flows:                  string;
    frontendUrl:            string;
    backendUrl:             string;
    useHashCallback:        boolean;
    refreshCookieName:      string;
    useAccessTokenCookie:   boolean;
    accessTokenCookieName:  string;
}

interface ConfigResponse
{
    providers: ProviderRow[];
    settings:  SettingsInfo;
}

/**
 * Read-only diagnostic: which OAuth providers this deployment has wired up, and enough of each
 * one's identity to confirm it's the credential you meant to deploy — the full client id (already
 * not secret: it travels to the browser in every authorization-code redirect) and a short
 * fingerprint of the client secret, never the secret itself. Compare a fingerprint here against one
 * from another environment to tell "same secret" from "different secret" without either ever
 * showing its actual characters. Also the non-secret session/token settings that shape sign-in
 * behaviour, so a redirect or callback-URL bug can be checked here instead of by reading deployed
 * config directly.
 */
@customElement('admin-config-page')
export class AdminConfigPage extends LitElement
{
    @state() private accessor _providers: ProviderRow[] = [];
    @state() private accessor _settings: SettingsInfo | null = null;
    @state() private accessor _loading = true;
    @state() private accessor _error: string | null = null;

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override connectedCallback(): void
    {
        super.connectedCallback();
        void this._load();
    }

    private async _load(): Promise<void>
    {
        this._loading = true;
        this._error = null;

        const result = await adminApi.getJson<ConfigResponse>('/admin/api/config');
        this._loading = false;

        if (!result.ok)
        {
            this._error = `Could not load config (${result.status}).`;
            return;
        }

        this._providers = result.data.providers;
        this._settings = result.data.settings;
    }

    override render()
    {
        return html`
            <h1>Config</h1>

            ${this._loading ? html`<p>Loading…</p>` : nothing}
            ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}

            ${!this._loading && !this._error ? html`
                ${this._providersSection()}
                ${this._settings ? this._settingsSection(this._settings) : nothing}
            ` : nothing}
        `;
    }

    private _providersSection()
    {
        return html`
            <section class="rl-column rl-gap-s">
                <p class="rl-color-text-muted">
                    The providers configured for this deployment. Client secrets are never
                    shown — only a fingerprint, so you can confirm two environments load the same
                    value. A SAML provider's name leads to its page: what to give the IdP, and its
                    recent sign-in attempts.
                </p>

                ${this._providers.length === 0 ? html`<p>No providers configured.</p>` : html`
                    <table class="admin-table">
                        <thead>
                            <tr>
                                <th>Provider</th>
                                <th>Type</th>
                                <th>Status</th>
                                <th>Client ID</th>
                                <th>Secret fingerprint</th>
                                <th>Tenant</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${this._providers.map(p => this._row(p))}
                        </tbody>
                    </table>
                `}
            </section>
        `;
    }

    private _row(p: ProviderRow)
    {
        return html`
            <tr>
                <td>${AdminConfigPage._isSaml(p) ? this._samlLink(p.id) : p.id}</td>
                <td>${p.type}</td>
                <td>${this._status(p)}</td>
                <td>${p.clientId || '—'}</td>
                <td>${p.clientSecretFingerprint ? html`<code>${p.clientSecretFingerprint}</code>` : '—'}</td>
                <td>${p.tenant || '—'}</td>
            </tr>
        `;
    }

    // The backend reads a provider's type without regard to case, and this list shows it as the settings
    // spell it, so "SAML" is a SAML provider too.
    private static _isSaml(p: ProviderRow): boolean
    {
        return p.type.toLowerCase() === 'saml';
    }

    private static _samlPath(id: string): string
    {
        return `/saml/${encodeURIComponent(id)}`;
    }

    private _samlLink(id: string)
    {
        return html`
            <a href=${adminHref(AdminConfigPage._samlPath(id))} data-provider-id=${id} @click=${this._onSamlLinkClick}>${id}</a>
        `;
    }

    private _onSamlLinkClick(e: MouseEvent): void
    {
        adminLinkClick(e, AdminConfigPage._samlPath((e.currentTarget as HTMLElement).dataset.providerId!));
    }

    private _status(p: ProviderRow)
    {
        if (!p.configured)
            return html`<span class="admin-status admin-status--locked">Not configured</span>`;
        if (!p.registered)
            return html`<span class="admin-status admin-status--locked"
                             title="Has a client id and secret, but its Type isn't a recognized provider or valid OIDC configuration, so it was never wired up.">
                Configured, not active
            </span>`;
        return html`<span class="admin-status">Active</span>`;
    }

    private _settingsSection(s: SettingsInfo)
    {
        return html`
            <section class="rl-column rl-gap-s">
                <h2>Session &amp; token settings</h2>
                <table class="admin-table">
                    <tbody>
                        <tr><td>JWT issuer</td><td>${s.jwtIssuer || '—'}</td></tr>
                        <tr><td>JWT audience</td><td>${s.jwtAudience || '—'}</td></tr>
                        <tr><td>Access token lifetime</td><td>${s.accessTokenMinutes} min</td></tr>
                        <tr><td>Session idle timeout</td><td>${s.sessionIdleMinutes} min</td></tr>
                        <tr><td>Session absolute cap</td><td>${s.sessionAbsoluteMinutes === null ? 'None' : `${s.sessionAbsoluteMinutes} min`}</td></tr>
                        <tr><td>Rotation grace window</td><td>${s.rotationGraceSeconds} s</td></tr>
                        <tr><td>Enabled flows</td><td>${s.flows}</td></tr>
                        <tr><td>Frontend URL</td><td>${s.frontendUrl || '—'}</td></tr>
                        <tr><td>Backend URL</td><td>${s.backendUrl || '—'}</td></tr>
                        <tr><td>Hash-based callback</td><td>${s.useHashCallback ? 'Yes' : 'No'}</td></tr>
                        <tr><td>Refresh cookie name</td><td><code>${s.refreshCookieName}</code></td></tr>
                        <tr><td>Access token in cookie</td><td>${s.useAccessTokenCookie ? `Yes (${s.accessTokenCookieName})` : 'No — returned in response body'}</td></tr>
                    </tbody>
                </table>
            </section>
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'admin-config-page': AdminConfigPage;
    }
}
