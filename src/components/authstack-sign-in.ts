import { LitElement, adoptStyles, css, html, nothing, render as renderTemplate, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { getConfig, redirectIfSignedIn, redirectIfSignedInAfterRestore, type MagicLinkConfig, type PasskeyConfig, type SsoConfig } from '../config.js';
import { authManager, type LicenseStatus } from '../auth-manager.js';
import type { ErrorCode, ErrorResponse } from '../contract.js';
import { message } from '../messages.js';
import { AUTHSTACK_MARK } from './brand-mark.js';
import { messageWithStrong } from './message-html.js';
import { uniqueId } from './unique-id.js';
import './authstack-passkey-sign-in.js';
import type { AuthStackPasskeySignIn } from './authstack-passkey-sign-in.js';

const ICONS: Record<string, ReturnType<typeof html>> = {
    google: html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24">
        <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
        <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
        <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
        <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
    </svg>`,

    github: html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 0C5.374 0 0 5.373 0 12c0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.509 11.509 0 0112 5.803c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576C20.566 21.797 24 17.3 24 12c0-6.627-5.373-12-12-12z"/>
    </svg>`,

    microsoft: html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24">
        <rect x="1" y="1" width="10" height="10" fill="#F25022"/>
        <rect x="13" y="1" width="10" height="10" fill="#7FBA00"/>
        <rect x="1" y="13" width="10" height="10" fill="#00A4EF"/>
        <rect x="13" y="13" width="10" height="10" fill="#FFB900"/>
    </svg>`,

    apple: html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/>
    </svg>`,
};

// The magic-link item's mark. Deliberately not in ICONS: that map is keyed by provider id and
// holds third-party brand marks, each carrying its owner's fixed colours. This one is our own
// control, so it is drawn in currentColor and takes the button's text colour.
const MAIL_ICON = html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <rect x="2" y="4" width="20" height="16" rx="2"/>
    <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>
</svg>`;

// The "Sign in with SSO" item's mark, a key, drawn in currentColor like the mail icon: our own control.
const SSO_ICON = html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="7.5" cy="15.5" r="4.5"/>
    <path d="m10.7 12.3 9.8-9.8"/>
    <path d="m16 7 3 3"/>
    <path d="m19 4 2 2"/>
</svg>`;

// These styles live in the shadow root so host-page CSS cannot restyle or hide the credit the way
// it can the light-DOM controls. The credit is a direct child of the shadow root with no wrapper,
// so it joins the host element's own layout (its display and gap) as one more item after the
// slotted controls, and removing it leaves the controls exactly where they were. The mark keeps a
// fixed brand blue so attribution cannot be themed away, while the words take a softened form of
// the host's own text colour: that colour is readable on whatever ground the page paints, light or
// dark, which no single fixed grey can be. Text properties are set explicitly because inherited
// ones (font, letter-spacing) do cross the shadow boundary.
const attributionStyles = css`
    /* Auto inline margins centre the credit whether the host lays its children out as flex, grid
       or plain blocks, and fit-content keeps the link from spanning the whole row. The top margin
       adds to the host's gap, so the credit reads as set apart from the sign-in controls rather
       than as one more entry in their list, and still clears the last control when the host sets
       no gap. The block padding lifts the link to a 24px target height. */
    .credit {
        display: flex;
        align-items: center;
        gap: 0.25rem;
        width: fit-content;
        margin-inline: auto;
        margin-block-start: 0.5rem;
        padding-block: 0.25rem;
        font: 400 0.8125rem/1rem -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
        letter-spacing: normal;
        text-transform: none;
        /* The fixed grey is only a fallback for browsers without color-mix. */
        color: #6b7280;
        color: color-mix(in srgb, currentColor 65%, transparent);
        text-decoration: none;
        white-space: nowrap;
    }

    .credit:hover {
        text-decoration: underline;
        text-underline-offset: 2px;
    }

    .credit:focus-visible {
        outline: 2px solid #0393cb;
        outline-offset: 2px;
        border-radius: 2px;
    }

    .credit__name {
        font-weight: 600;
    }

    /* Sized to the credit's line rather than to the controls, so the mark reads as part of the
       wording. Width follows the 229:224 viewBox so the drawing is never squashed. */
    .credit svg {
        flex: none;
        width: 0.895rem;
        height: 0.875rem;
    }
`;

/**
 * Wording for a magic link that could not be sent, by the code the backend answers with. The form
 * shows this and never the backend's own `message`, as the callback and the passkey steps do, so
 * every screen of the library speaks in one voice. `/magic-link/send` answers 400 `invalid_email`,
 * 429 `rate_limited` and 500 `server_error`; the rest, and a request that never arrived, read the same.
 */
function magicLinkFailure(code: ErrorCode | undefined): string
{
    switch (code)
    {
        case 'invalid_email': return message('invalid_email');
        case 'rate_limited': return message('magic_link.rate_limited');
        default: return message('magic_link.failed');
    }
}

/**
 * Wording for an address "Sign in with SSO" found no provider for, by the code `/saml/discover` answers
 * with: 404 `sso_not_found` and 400 `invalid_email`; the rest, and a request that never arrived, read the same.
 */
function ssoFailure(code: ErrorCode | undefined): string
{
    switch (code)
    {
        case 'sso_not_found': return message('sso_not_found');
        case 'invalid_email': return message('invalid_email');
        default: return message('sso.failed');
    }
}

@customElement('authstack-sign-in')
export class AuthStackSignIn extends LitElement
{
    @property({ type: Boolean, attribute: 'no-redirect' }) accessor noRedirect = false;
    @state() private accessor _loadingProvider: string | null = null;
    @state() private accessor _mlEmail: string = '';
    @state() private accessor _mlStatus: 'idle' | 'submitting' | 'sent' = 'idle';
    @state() private accessor _mlError: string | null = null;
    // "Sign in with SSO": closed, it is a button that opens its field; open, the field and its submit.
    // Undefined until the first render decides: open from the start unless a magic link's field is
    // beside it, so the page never starts with two address fields.
    @state() private accessor _ssoOpen: boolean | undefined = undefined;
    @state() private accessor _ssoEmail: string = '';
    @state() private accessor _ssoStatus: 'idle' | 'submitting' | 'going' = 'idle';
    @state() private accessor _ssoError: string | null = null;
    @query('.authstack-sign-in__ml-sent') private accessor _sentPanel!: HTMLElement | null;
    @query('.authstack-sign-in__ml-input') private accessor _mlField!: HTMLInputElement | null;
    @query('authstack-passkey-sign-in') private accessor _passkey!: AuthStackPasskeySignIn | null;
    @query('.authstack-sign-in__sso-input') private accessor _ssoField!: HTMLInputElement | null;

    // Per instance, so the label of a second <authstack-sign-in> on the page names its own field.
    private readonly _mlEmailId = uniqueId('authstack-ml-email');
    private readonly _ssoEmailId = uniqueId('authstack-sso-email');

    // Attribution renders into its own shadow root while the controls stay in light DOM for app
    // CSS. The root is open on purpose: it exists to stop stylesheets hiding the credit, not script,
    // which could remove the whole element anyway.
    private readonly _attributionRoot: ShadowRoot;
    private _license: LicenseStatus | undefined = undefined;

    constructor()
    {
        super();
        this._attributionRoot = this.attachShadow({ mode: 'open' });
        adoptStyles(this._attributionRoot, [attributionStyles]);
        // Once a shadow root exists, light-DOM children only show through a slot, so the bare slot
        // goes in straight away rather than leaving the controls hidden until the license resolves.
        renderTemplate(this.renderAttribution(), this._attributionRoot);
    }

    private _onPageShow = (e: PageTransitionEvent): void =>
    {
        if (!e.persisted) return;
        this._loadingProvider = null;
        if (this._ssoStatus === 'going') this._ssoStatus = 'idle';
        if (!this.noRedirect) void redirectIfSignedInAfterRestore();
    };

    private _onLicense = (): void =>
    {
        this.applyLicense(authManager.licenseStatus);
    };

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override connectedCallback(): void
    {
        super.connectedCallback();
        // Redirect only after the silent refresh settles — checking synchronously
        // always sees no token because auth state is established asynchronously.
        if (!this.noRedirect) authManager.ready.then(() => redirectIfSignedIn());
        window.addEventListener('pageshow', this._onPageShow);

        authManager.addEventListener('license', this._onLicense);
        // A status reported before this element mounted fires no further event, so apply it now.
        this.applyLicense(authManager.licenseStatus);
        // Without configure() there is no backend to ask; the missing-config message renders instead.
        // resolveLicenseStatus never rejects, and its result arrives through the license event.
        if (getConfig()) authManager.resolveLicenseStatus();
    }

    override disconnectedCallback(): void
    {
        super.disconnectedCallback();
        window.removeEventListener('pageshow', this._onPageShow);
        authManager.removeEventListener('license', this._onLicense);
    }

    // Decided before the first render with a config, so setting it schedules no second update.
    protected override willUpdate(): void
    {
        const config = getConfig();
        if (this._ssoOpen === undefined && config)
            this._ssoOpen = !config.signInItems.some(item => 'id' in item && item.id === 'magic-link');
    }

    // The "sent" panel takes the form's place, and "Send again" brings the form back. Focus follows
    // each, so a keyboard or a screen reader is where the change is, and the panel's text is read out.
    // The field that comes back is the one the passkey autofill attaches to, so its request starts again:
    // a restart while the panel was there, after the passkey prompt, found no field and stopped.
    protected override updated(changed: PropertyValues): void
    {
        // Opened by its button, the SSO field takes the focus, where the person types next.
        if (changed.get('_ssoOpen') === false && this._ssoOpen) this._ssoField?.focus();

        if (!changed.has('_mlStatus')) return;

        if (this._mlStatus === 'sent')
        {
            this._sentPanel?.focus();
        }
        else if (changed.get('_mlStatus') === 'sent')
        {
            this._mlField?.focus();
            this._passkey?.restartAutofill();
        }
    }

    private applyLicense(status: LicenseStatus | undefined): void
    {
        if (status === this._license) return;
        this._license = status;
        renderTemplate(this.renderAttribution(), this._attributionRoot);
    }

    private renderAttribution(): TemplateResult
    {
        // No key and a lapsed key both leave the attribution the license requires. An unknown status
        // renders the plain slot, so licensed sites never flash attribution while the probe runs.
        if (this._license !== 'unregistered' && this._license !== 'expired')
        {
            return html`<slot></slot>`;
        }

        return html`
            <slot></slot>
            <a class="credit" href="https://authstack.id" target="_blank" rel="noopener noreferrer">
                Powered by ${AUTHSTACK_MARK} <span class="credit__name">AuthStack</span>
            </a>
        `;
    }

    private handleClick(providerId: string): void
    {
        const config = getConfig();
        if (!config || this._loadingProvider !== null) return;

        this._loadingProvider = providerId;
        window.location.href = `${config.baseUrl}/oauth/login?provider=${encodeURIComponent(providerId)}`;
    }

    private async handleMagicLinkSubmit(e: Event): Promise<void>
    {
        e.preventDefault();
        const email = this._mlEmail.trim();
        if (!email) return;

        const config = getConfig();
        if (!config) return;

        this._mlStatus = 'submitting';
        this._mlError = null;

        try
        {
            const res = await fetch(`${config.baseUrl}/magic-link/send`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email }),
            });

            if (!res.ok)
            {
                const body = await res.json().catch(() => ({})) as Partial<ErrorResponse>;
                this._mlStatus = 'idle';
                this._mlError = magicLinkFailure(body.error);
                return;
            }

            this._mlStatus = 'sent';
        }
        catch
        {
            // The request never arrived, or the answer could not be read.
            this._mlStatus = 'idle';
            this._mlError = magicLinkFailure(undefined);
        }
    }

    private openSso(): void
    {
        this._ssoOpen = true;
    }

    /** Finds the SAML provider of the address's domain, and goes to its sign-in. */
    private async handleSsoSubmit(e: Event): Promise<void>
    {
        e.preventDefault();
        const email = this._ssoEmail.trim();
        const config = getConfig();
        if (!email || !config) return;

        this._ssoStatus = 'submitting';
        this._ssoError = null;

        try
        {
            const res = await fetch(`${config.baseUrl}/saml/discover`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email }),
            });
            const body = await res.json().catch(() => ({})) as Partial<ErrorResponse> & { provider?: string };

            if (!res.ok || typeof body.provider !== 'string')
            {
                this._ssoStatus = 'idle';
                this._ssoError = ssoFailure(body.error);
                return;
            }

            // The controls stay disabled while the browser leaves for the IdP.
            this._ssoStatus = 'going';
            window.location.href = `${config.baseUrl}/saml/${encodeURIComponent(body.provider)}/login`;
        }
        catch
        {
            // The request never arrived, or the answer could not be read.
            this._ssoStatus = 'idle';
            this._ssoError = ssoFailure(undefined);
        }
    }

    override render()
    {
        const config = getConfig();

        if (!config)
        {
            return html`
                <p class="authstack-missing-config" role="alert">
                    AuthStack.configure() has not been called.
                </p>
                <button class="authstack-sign-in__btn authstack-sign-in__btn--disabled" disabled>Sign in</button>
            `;
        }

        // Any in-flight action (OAuth redirect, magic-link submit or SSO lookup) disables all other controls.
        const anyBusy = this._loadingProvider !== null || this._mlStatus === 'submitting' || this._ssoStatus !== 'idle';
        // With a passkey item beside it, the magic link's field is the one whose autofill offers this
        // device's passkeys: "webauthn" is the token the browser looks for, and the passkey item starts
        // the request behind it. One field for both, so the page never asks for the email twice.
        const hasPasskey = config.signInItems.some(item => 'id' in item && item.id === 'passkey');

        return html`${config.signInItems.map(p =>
        {
            if ('type' in p)
            {
                return p.label
                    ? html`<div class="authstack-sign-in__divider"><span>${p.label}</span></div>`
                    : html`<hr class="authstack-sign-in__divider">`;
            }

            // Passkey item — its own element, since it runs the background request behind the
            // magic link field's autofill. It navigates after its own sign-in, so it takes this
            // element's no-redirect too.
            if (p.id === 'passkey')
            {
                return html`<authstack-passkey-sign-in .config=${p as PasskeyConfig} ?no-redirect=${this.noRedirect}></authstack-passkey-sign-in>`;
            }

            // Magic-link item — renders as an inline email form rather than a redirect button.
            if (p.id === 'magic-link')
            {
                const ml = p as MagicLinkConfig;

                if (this._mlStatus === 'sent')
                {
                    return html`
                        <div class="authstack-sign-in__ml-sent" role="status" tabindex="-1">
                            <svg class="authstack-sign-in__ml-sent-icon" xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M22 13V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v12c0 1.1.9 2 2 2h8"/>
                                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>
                                <path d="m16 19 2 2 4-4"/>
                            </svg>
                            <p class="authstack-sign-in__ml-sent-title">${message('magic_link.sent_title')}</p>
                            <p class="authstack-sign-in__ml-sent-body">${messageWithStrong('magic_link.sent_body', 'email', this._mlEmail)}</p>
                            <button
                                class="authstack-sign-in__ml-retry"
                                @click=${() => { this._mlStatus = 'idle'; this._mlError = null; }}>
                                ${message('magic_link.send_again')}
                            </button>
                        </div>
                    `;
                }

                const isSubmitting = this._mlStatus === 'submitting';

                return html`
                    <form class="authstack-sign-in__ml" @submit=${this.handleMagicLinkSubmit} novalidate>
                        <div class="authstack-sign-in__ml-field">
                            <label class="authstack-sign-in__ml-label" for=${this._mlEmailId}>
                                ${ml.label ?? message('magic_link.label')}
                            </label>
                            <input
                                id=${this._mlEmailId}
                                class="authstack-sign-in__ml-input"
                                type="email"
                                .value=${this._mlEmail}
                                @input=${(e: InputEvent) => { this._mlEmail = (e.target as HTMLInputElement).value; }}
                                ?disabled=${anyBusy}
                                required
                                autocomplete=${hasPasskey ? 'username webauthn' : 'email'}
                                placeholder=${ml.placeholder ?? message('magic_link.placeholder')} />
                        </div>
                        ${this._mlError ? html`<div class="authstack-sign-in__ml-error" role="alert">${this._mlError}</div>` : nothing}
                        <!-- Carries the same __icon / __label pair as the provider buttons so a host
                             stylesheet can render it as one more option in the list rather than
                             having to rebuild the internals. The spinner is the shared __spinner,
                             not an __ml- variant, for the same reason. -->
                        <button
                            class="authstack-sign-in__ml-submit"
                            type="submit"
                            ?disabled=${anyBusy || !this._mlEmail.trim()}
                            aria-busy=${isSubmitting ? 'true' : 'false'}>
                            ${isSubmitting
                                ? html`<span class="authstack-sign-in__spinner" aria-hidden="true"></span>`
                                : html`<span class="authstack-sign-in__icon" aria-hidden="true">${MAIL_ICON}</span>`
                            }
                            <span class="authstack-sign-in__label">${ml.submitLabel ?? message('magic_link.submit')}</span>
                        </button>
                    </form>
                `;
            }

            // "Sign in with SSO" — the address's domain picks the SAML provider.
            if (p.id === 'sso')
            {
                return this.renderSso(p as SsoConfig, anyBusy);
            }

            // OAuth / OIDC / SAML provider — redirect button.
            const provider = p as import('../config.js').ProviderConfig;
            const isLoading = this._loadingProvider === provider.id;

            const hasIcon = provider.icon !== false && (typeof provider.icon === 'string' || provider.id in ICONS);
            const icon = provider.icon === false
                ? nothing
                : typeof provider.icon === 'string'
                    ? html`<img class="authstack-sign-in__icon" src=${provider.icon} alt="" aria-hidden="true">`
                    : provider.id in ICONS
                        ? html`<span class="authstack-sign-in__icon" aria-hidden="true">${ICONS[provider.id]}</span>`
                        : nothing;

            const spinner = html`<span class="authstack-sign-in__spinner" aria-hidden="true"></span>`;

            return html`
                <button
                    class=${classMap({
                        'authstack-sign-in__btn': true,
                        'authstack-sign-in__btn--loading': isLoading,
                        'authstack-sign-in__btn--disabled': anyBusy,
                    })}
                    ?disabled=${anyBusy}
                    aria-busy=${isLoading ? 'true' : 'false'}
                    aria-label=${isLoading ? message('sign_in.signing_in') : provider.label}
                    @click=${() => this.handleClick(provider.id)}>
                    ${isLoading && hasIcon ? spinner : icon}
                    ${isLoading && !hasIcon ? spinner : nothing}
                    <span class="authstack-sign-in__label">${provider.label}</span>
                </button>
            `;
        })}`;
    }

    private renderSso(sso: SsoConfig, anyBusy: boolean)
    {
        const label = sso.label ?? message('sso.label');

        if (!this._ssoOpen)
        {
            // Carries __btn and the same __icon / __label pair as the provider buttons, so it is one more
            // option in the list to a host stylesheet.
            return html`
                <button
                    class="authstack-sign-in__btn authstack-sign-in__sso-open"
                    ?disabled=${anyBusy}
                    @click=${this.openSso}>
                    <span class="authstack-sign-in__icon" aria-hidden="true">${SSO_ICON}</span>
                    <span class="authstack-sign-in__label">${label}</span>
                </button>
            `;
        }

        const isBusy = this._ssoStatus !== 'idle';

        return html`
            <form class="authstack-sign-in__sso" aria-label=${label} @submit=${this.handleSsoSubmit} novalidate>
                <div class="authstack-sign-in__sso-field">
                    <label class="authstack-sign-in__sso-label" for=${this._ssoEmailId}>
                        ${message('sso.email_label')}
                    </label>
                    <input
                        id=${this._ssoEmailId}
                        class="authstack-sign-in__sso-input"
                        type="email"
                        .value=${this._ssoEmail}
                        @input=${(e: InputEvent) => { this._ssoEmail = (e.target as HTMLInputElement).value; }}
                        ?disabled=${anyBusy}
                        required
                        autocomplete="email"
                        placeholder=${sso.placeholder ?? message('sso.placeholder')} />
                </div>
                ${this._ssoError ? html`<div class="authstack-sign-in__sso-error" role="alert">${this._ssoError}</div>` : nothing}
                <button
                    class="authstack-sign-in__btn authstack-sign-in__sso-submit"
                    type="submit"
                    ?disabled=${anyBusy || !this._ssoEmail.trim()}
                    aria-busy=${isBusy ? 'true' : 'false'}>
                    ${isBusy
                        ? html`<span class="authstack-sign-in__spinner" aria-hidden="true"></span>`
                        : html`<span class="authstack-sign-in__icon" aria-hidden="true">${SSO_ICON}</span>`
                    }
                    <span class="authstack-sign-in__label">${sso.submitLabel ?? message('sso.submit')}</span>
                </button>
            </form>
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'authstack-sign-in': AuthStackSignIn;
    }
}
