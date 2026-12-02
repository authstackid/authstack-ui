import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { AUTHSTACK_MARK } from '../components/brand-mark.js';
import { adminApi } from './admin-api.js';
import { adminHref, adminLinkClick, parseRoute } from './admin-router.js';
import type { AdminRoute } from './admin-router.js';
import { initTheme, toggleTheme } from './theme.js';
import './dashboard-page.js';
import './users-page.js';
import './user-detail-page.js';
import './config-page.js';
import './saml-page.js';
import './saml-list-page.js';
import './saml-form-page.js';

interface SelfResponse
{
    email: string | null;
    name:  string | null;
}

type ViewState =
    | { kind: 'loading' }
    | { kind: 'sign-in-required' }
    | { kind: 'forbidden' }
    | { kind: 'allowed' };

// Where "Go to sign-in" leads when the page was served without the app's address: the origin's root,
// which is the app when the app and the backend share an origin, and where the library's own
// `signedOut` default puts the sign-in. The API prefix, which this link used to point at, is not a page.
const FALLBACK_SIGN_IN_URL = '/';

// Circle-half — a generic light/dark glyph, not a brand mark, so currentColor is fine here.
const THEME_ICON = html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="currentColor" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm8,16.37a86.4,86.4,0,0,1,16,3V212.67a86.4,86.4,0,0,1-16,3Zm32,9.26a87.81,87.81,0,0,1,16,10.54V195.83a87.81,87.81,0,0,1-16,10.54ZM40,128a88.11,88.11,0,0,1,80-87.63V215.63A88.11,88.11,0,0,1,40,128Zm160,50.54V77.46a87.82,87.82,0,0,1,0,101.08Z"></path></svg>`;

const DASHBOARD_ICON = html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/>
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/>
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/>
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>
</svg>`;

const USERS_ICON = html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <circle cx="9" cy="8" r="3.25"/>
    <path d="M3.5 20c0-3.2 2.5-5.5 5.5-5.5s5.5 2.3 5.5 5.5"/>
    <circle cx="17" cy="8.5" r="2.5"/>
    <path d="M15.5 14.5c2.6 .3 4.5 2.4 4.5 5.5"/>
</svg>`;

const CONFIG_ICON = html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true" focusable="false">
    <line x1="4" y1="6" x2="20" y2="6"/>
    <line x1="4" y1="12" x2="20" y2="12"/>
    <line x1="4" y1="18" x2="20" y2="18"/>
    <circle cx="9" cy="6" r="2.25" fill="currentColor" stroke="none"/>
    <circle cx="15" cy="12" r="2.25" fill="currentColor" stroke="none"/>
    <circle cx="7" cy="18" r="2.25" fill="currentColor" stroke="none"/>
</svg>`;

// A key: the single sign-on providers. Drawn like the other nav icons.
const SAML_ICON = html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <circle cx="7.5" cy="15.5" r="4.5"/>
    <path d="m10.7 12.3 9.8-9.8"/>
    <path d="m16 7 3 3"/>
    <path d="m19 4 2 2"/>
</svg>`;

const SAML_PAGES: AdminRoute['page'][] = ['saml-list', 'saml-add', 'saml', 'saml-edit'];

@customElement('admin-app')
export class AdminApp extends LitElement
{
    // Filled in from the page's own %ADMIN_VERSION% substitution — see index.html — the same
    // string already used to cache-bust the asset URLs, just also shown to a human here.
    @property({ type: String }) accessor version = '';

    // The app's own address (FrontendUrl, or BackendUrl when that is empty), filled in by the backend
    // with the page. A page with no session cannot ask for it: the config that holds it sits behind
    // the admin check. Empty when neither is set.
    @property({ type: String, attribute: 'frontend-url' }) accessor frontendUrl = '';

    @state() private accessor _view: ViewState = { kind: 'loading' };
    @state() private accessor _self: SelfResponse | null = null;
    @state() private accessor _route: AdminRoute = { page: 'dashboard' };

    private _onPopState = (): void => { this._route = parseRoute(); };

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override connectedCallback(): void
    {
        super.connectedCallback();
        initTheme();
        adminApi.init();
        this._route = parseRoute();
        window.addEventListener('popstate', this._onPopState);
        void this._boot();
    }

    override disconnectedCallback(): void
    {
        super.disconnectedCallback();
        window.removeEventListener('popstate', this._onPopState);
    }

    private async _boot(): Promise<void>
    {
        if (!await adminApi.refresh())
        {
            this._view = { kind: 'sign-in-required' };
            return;
        }

        const result = await adminApi.getJson<SelfResponse>('/admin/api/self');
        if (!result.ok)
        {
            this._view = result.status === 403
                ? { kind: 'forbidden' }
                : { kind: 'sign-in-required' };
            return;
        }

        this._self = result.data;
        this._view = { kind: 'allowed' };
    }

    override render()
    {
        const view = this._view;

        return html`
            ${this._header()}
            ${view.kind === 'loading' ? html`<main class="admin-main"><p>Loading…</p></main>` : nothing}
            ${view.kind === 'sign-in-required' ? html`
                <main class="admin-main">
                    <p>Sign in to the app first, then reopen this page.</p>
                    <a href=${this.frontendUrl || FALLBACK_SIGN_IN_URL}>Go to sign-in</a>
                </main>
            ` : nothing}
            ${view.kind === 'forbidden' ? html`
                <main class="admin-main">
                    <p>You're signed in, but this account doesn't have access to the admin area.</p>
                </main>
            ` : nothing}
            ${view.kind === 'allowed' ? html`
                <div class="admin-shell rl-row rl-nowrap rl-align-stretch">
                    ${this._sidebar()}
                    <main class="admin-main rl-width-fill rl-scroll">
                        ${this._page()}
                    </main>
                </div>
            ` : nothing}
        `;
    }

    private _header()
    {
        return html`
            <header class="admin-topbar rl-row rl-justify-between rl-align-center">
                <div class="admin-topbar__brand rl-row rl-gap-m rl-align-center">
                    ${AUTHSTACK_MARK}
                    <span class="admin-topbar__name">AuthStack</span>
                    <span class="admin-topbar__label">ADMIN</span>
                </div>
                <div class="rl-row rl-gap-m rl-align-center">
                    ${this._self ? html`<span class="admin-topbar__user">${this._self.name || this._self.email}</span>` : nothing}
                    <button class="admin-theme-btn" @click=${toggleTheme} aria-label="Toggle theme">
                        ${THEME_ICON}
                    </button>
                </div>
            </header>
        `;
    }

    private _sidebar()
    {
        // The version sits beside the nav, not inside it — it is not one of its links, so it
        // stays out of the "Admin sections" landmark.
        return html`
            <div class="admin-sidebar rl-column rl-gap-xs">
                <nav aria-label="Admin sections" class="rl-column rl-gap-xs">
                    ${this._link('/', 'Dashboard', DASHBOARD_ICON, this._route.page === 'dashboard')}
                    ${this._link('/users', 'Users', USERS_ICON, this._route.page === 'users' || this._route.page === 'user')}
                    ${this._link('/saml', 'SAML', SAML_ICON, SAML_PAGES.includes(this._route.page))}
                    ${this._link('/config', 'Config', CONFIG_ICON, this._route.page === 'config')}
                </nav>
                <span class="admin-sidebar-version" title="AuthStack version">(${this.version})</span>
            </div>
        `;
    }

    private _link(href: string, label: string, icon: ReturnType<typeof html>, active: boolean)
    {
        return html`
            <a href=${adminHref(href)}
               class=${classMap({ 'admin-nav-link': true, 'admin-nav-link--active': active })}
               @click=${(e: MouseEvent) => adminLinkClick(e, href)}>
                <span class="admin-nav-link__icon">${icon}</span>
                <span class="admin-nav-link__label">${label}</span>
            </a>
        `;
    }

    private _page()
    {
        if (this._route.page === 'user')
            return html`<admin-user-detail-page .userId=${this._route.userId}></admin-user-detail-page>`;
        if (this._route.page === 'users')
            return html`<admin-users-page></admin-users-page>`;
        if (this._route.page === 'config')
            return html`<admin-config-page></admin-config-page>`;
        if (this._route.page === 'saml-list')
            return html`<admin-saml-list-page></admin-saml-list-page>`;
        if (this._route.page === 'saml-add')
            return html`<admin-saml-form-page></admin-saml-form-page>`;
        if (this._route.page === 'saml-edit')
            return html`<admin-saml-form-page .providerId=${this._route.providerId}></admin-saml-form-page>`;
        if (this._route.page === 'saml')
            return html`<admin-saml-page .providerId=${this._route.providerId}></admin-saml-page>`;
        return html`<admin-dashboard-page></admin-dashboard-page>`;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'admin-app': AdminApp;
    }
}
