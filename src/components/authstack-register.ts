import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { authManager, type RegistrationInfo } from '../auth-manager.js';
import { getConfig, redirectIfSignedIn, redirectIfSignedInAfterRestore } from '../config.js';
import { message } from '../messages.js';
import { followRouteLink, navigate, routeHref } from '../navigate.js';
import { signedInDestination } from '../redirect.js';
import { REGISTRATION_INFO_KEY } from '../registration-info.js';
import { takeUrlParam } from '../url-param.js';
import { uniqueId } from './unique-id.js';

@customElement('authstack-register')
export class AuthStackRegister extends LitElement
{
    @property({ type: Boolean, attribute: 'no-redirect' }) accessor noRedirect = false;
    @state() private accessor _status: 'loading' | 'ready' | 'submitting' | 'error' = 'loading';
    @state() private accessor _email: string = '';
    @state() private accessor _displayName: string = '';
    @state() private accessor _error: string | null = null;
    @state() private accessor _state: string = '';

    // Per instance, so a page with two of these keeps each label on its own field.
    private readonly _emailId = uniqueId('authstack-register-email');
    private readonly _nameId = uniqueId('authstack-register-name');

    private _onPageShow = (e: PageTransitionEvent): void =>
    {
        if (e.persisted && !this.noRedirect) void redirectIfSignedInAfterRestore();
    };

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override async connectedCallback(): Promise<void>
    {
        super.connectedCallback();
        // Redirect only after the silent refresh settles — checking synchronously
        // always sees no token because auth state is established asynchronously.
        if (!this.noRedirect) authManager.ready.then(() => redirectIfSignedIn());
        window.addEventListener('pageshow', this._onPageShow);

        // Reattached to the page: the state is held already, and the URL no longer has it.
        if (this._state) return;

        const config = getConfig();
        if (!config)
        {
            this._status = 'error';
            this._error = 'AuthStack.configure() has not been called.';
            return;
        }

        // The pending registration's state, from the fragment the callback sent here with, and out of
        // the address bar at once. It is a credential for finishing the registration, so it is held in
        // memory only: not in the URL history and not in storage. A refresh of this page loses it, and
        // the person signs in again.
        const nonce = takeUrlParam('state');
        if (!nonce)
        {
            navigate(config.redirects.signedOut ?? '/', config.mode, { replace: true });
            return;
        }

        this._state = nonce;

        // authstack-callback leaves email+name here before navigating — the server only returns
        // them on the first /exchange call, so we consume the entry instead of making a second call
        // that would come back with no email. Read once.
        const cached = sessionStorage.getItem(REGISTRATION_INFO_KEY);
        sessionStorage.removeItem(REGISTRATION_INFO_KEY);
        if (cached)
        {
            try
            {
                const info = JSON.parse(cached) as RegistrationInfo;
                this._email = info.email;
                this._displayName = info.name ?? '';
                this._status = 'ready';
                return;
            }
            catch { /* malformed entry — fall through to the server call */ }
        }

        try
        {
            const info = await authManager.getRegistrationInfo(nonce);
            this._email = info.email;
            this._displayName = info.name ?? '';
            this._status = 'ready';
        }
        catch (err)
        {
            this._status = 'error';
            this._error = err instanceof Error ? err.message : message('register.expired');
        }
    }

    override disconnectedCallback(): void
    {
        super.disconnectedCallback();
        window.removeEventListener('pageshow', this._onPageShow);
    }

    private async handleSubmit(e: Event): Promise<void>
    {
        e.preventDefault();
        const displayName = this._displayName.trim();
        if (!displayName) return;

        const config = getConfig()!;
        this._status = 'submitting';
        this._error = null;

        try
        {
            await authManager.register(this._state, displayName);
            navigate(signedInDestination(config.redirects.registered), config.mode, { replace: true });
        }
        catch (err)
        {
            this._status = 'ready';
            this._error = err instanceof Error ? err.message : message('register.failed');
        }
    }

    private handleBackClick(e: MouseEvent): void
    {
        const config = getConfig();
        if (!config) return;

        followRouteLink(e, config.redirects.signedOut ?? '/', config.mode);
    }

    override render()
    {
        if (this._status === 'loading')
        {
            return html`
                <div class="authstack-register authstack-register--loading" aria-live="polite" aria-busy="true">
                    <span>${message('register.loading')}</span>
                </div>
            `;
        }

        if (this._status === 'error')
        {
            // Before configure() has run, the link is a plain one to `/`, and a click is the browser's.
            const config = getConfig();
            return html`
                <div class="authstack-register authstack-register--error" role="alert">
                    <span>${this._error}</span>
                    <a class="authstack-register__back"
                        href=${routeHref(config?.redirects.signedOut ?? '/', config?.mode ?? 'mpa')}
                        @click=${this.handleBackClick}>${message('register.back')}</a>
                </div>
            `;
        }

        const isSubmitting = this._status === 'submitting';

        // Resolve labels from registerItems config, falling back to the built-in defaults
        const items      = getConfig()?.registerItems;
        const labelEmail  = items?.find(i => i.id === 'email' )?.label ?? message('register.email_label');
        const labelName   = items?.find(i => i.id === 'name'  )?.label ?? message('register.name_label');
        const labelSubmit = items?.find(i => i.id === 'submit')?.label ?? message('register.submit');

        return html`
            <form class="authstack-register" @submit=${this.handleSubmit} novalidate>
                <div class="authstack-register__field">
                    <label class="authstack-register__label" for=${this._emailId}>${labelEmail}</label>
                    <input
                        id=${this._emailId}
                        class="authstack-register__input authstack-register__input--email"
                        type="email"
                        .value=${this._email}
                        disabled
                        aria-readonly="true" />
                </div>
                <div class="authstack-register__field">
                    <label class="authstack-register__label" for=${this._nameId}>${labelName}</label>
                    <input
                        id=${this._nameId}
                        class="authstack-register__input authstack-register__input--name"
                        type="text"
                        .value=${this._displayName}
                        @input=${(e: InputEvent) => { this._displayName = (e.target as HTMLInputElement).value; }}
                        ?disabled=${isSubmitting}
                        required
                        autocomplete="name" />
                </div>
                ${this._error ? html`<div class="authstack-register__error" role="alert">${this._error}</div>` : nothing}
                <button
                    class="authstack-register__submit"
                    type="submit"
                    ?disabled=${isSubmitting || !this._displayName.trim()}
                    aria-busy=${isSubmitting ? 'true' : 'false'}>
                    ${isSubmitting
                        ? html`<span class="authstack-register__spinner" aria-hidden="true"></span>`
                        : nothing}
                    ${labelSubmit}
                </button>
            </form>
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'authstack-register': AuthStackRegister;
    }
}
