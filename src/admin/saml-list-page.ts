import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { adminApi } from './admin-api.js';
import { adminHref, adminLinkClick } from './admin-router.js';
import { outcomeLabel } from './saml-page.js';

/** One row of the list: a SAML provider from the settings or added here. */
export interface SamlProviderRow
{
    id:           string;
    name:         string;
    source:       'settings' | 'admin';
    enabled:      boolean;
    emailDomains: string[];
    lastAttempt:  { outcome: string; reason: string | null; at: string } | null;
}

/** GET /admin/api/saml/providers: the providers, and what the add form shows first. */
export interface SamlListResponse
{
    canAdd:          boolean;
    cannotAddReason: string | null;
    canSignRequests: boolean;
    giveToIdp:
    {
        spEntityId:   string | null;
        callbackUrls: string[];
        metadataUrls: string[];
    };
    providers: SamlProviderRow[];
}

/** Where a provider's page is, below the area's root. */
export function samlPath(id: string): string
{
    return `/saml/${encodeURIComponent(id)}`;
}

/**
 * Every SAML provider: those in the app's settings, which are changed there, and those added here, each
 * with its email domains, whether people may sign in with it, and how its last sign-in attempt went.
 */
@customElement('admin-saml-list-page')
export class AdminSamlListPage extends LitElement
{
    @state() private accessor _list: SamlListResponse | null = null;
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
        const result = await adminApi.getJson<SamlListResponse>('/admin/api/saml/providers');
        if (result.ok) this._list = result.data;
        else this._error = `Could not load the SAML providers (${result.status}).`;
    }

    private _onAdd(e: MouseEvent): void
    {
        adminLinkClick(e, '/saml-add');
    }

    private _onProvider(e: MouseEvent): void
    {
        adminLinkClick(e, samlPath((e.currentTarget as HTMLElement).dataset.providerId!));
    }

    private static _formatDate(iso: string): string
    {
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
    }

    override render()
    {
        return html`
            <h1>SAML</h1>
            ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}
            ${this._list ? this._content(this._list) : this._error ? nothing : html`<p>Loading…</p>`}
        `;
    }

    private _content(list: SamlListResponse)
    {
        return html`
            <section class="rl-column rl-gap-s">
                <p class="rl-color-text-muted">
                    The identity providers people sign in with through SAML. Those from the app's settings are
                    changed there. People sign in with any of them by typing their address: its domain picks the
                    provider.
                </p>
                <div class="rl-row rl-gap-m rl-align-center">
                    ${list.canAdd
                        ? html`<a class="admin-btn" href=${adminHref('/saml-add')} @click=${this._onAdd}>Add a SAML provider</a>`
                        : html`<p class="admin-setup-banner">${list.cannotAddReason}</p>`
                    }
                </div>
            </section>

            ${list.providers.length === 0 ? html`<p>No SAML providers yet.</p>` : html`
                <table class="admin-table">
                    <thead>
                        <tr><th>Provider</th><th>Source</th><th>Email domains</th><th>Sign-in</th><th>Last attempt</th></tr>
                    </thead>
                    <tbody>
                        ${list.providers.map(p => html`
                            <tr>
                                <td>
                                    <a href=${adminHref(samlPath(p.id))} data-provider-id=${p.id} @click=${this._onProvider}>${p.name}</a>
                                    ${p.name !== p.id ? html`<div class="rl-color-text-muted"><code>${p.id}</code></div>` : nothing}
                                </td>
                                <td>${p.source === 'settings' ? 'Settings' : 'Added here'}</td>
                                <td>${p.emailDomains.join(', ')}</td>
                                <td>${p.enabled
                                    ? html`<span class="admin-status">On</span>`
                                    : html`<span class="admin-status admin-status--locked">Off</span>`}</td>
                                <td>${p.lastAttempt
                                    ? html`${outcomeLabel(p.lastAttempt.outcome, p.lastAttempt.reason)}
                                        <div class="rl-color-text-muted">${AdminSamlListPage._formatDate(p.lastAttempt.at)}</div>`
                                    : '—'}</td>
                            </tr>
                        `)}
                    </tbody>
                </table>
            `}
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'admin-saml-list-page': AdminSamlListPage;
    }
}
