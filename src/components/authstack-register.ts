import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { authManager, type RegistrationInfo } from '../auth-manager.js';
import { getConfig, redirectIfSignedIn } from '../config.js';
import { navigate } from '../navigate.js';

@customElement('authstack-register')
export class AuthStackRegister extends LitElement
{
    @property({ type: Boolean, attribute: 'no-redirect' }) accessor noRedirect = false;
    @state() private accessor _status: 'loading' | 'ready' | 'submitting' | 'error' = 'loading';
    @state() private accessor _email: string = '';
    @state() private accessor _displayName: string = '';
    @state() private accessor _error: string | null = null;
    @state() private accessor _state: string = '';

    private _onPageShow = (e: PageTransitionEvent): void =>
    {
        if (e.persisted && !this.noRedirect) redirectIfSignedIn();
    };

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override async connectedCallback(): Promise<void>
    {
        super.connectedCallback();
        if (!this.noRedirect) redirectIfSignedIn();
        window.addEventListener('pageshow', this._onPageShow);

        const config = getConfig();
        if (!config)
        {
            this._status = 'error';
            this._error = 'AuthStack.configure() has not been called.';
            return;
        }

        const urlNonce = new URLSearchParams(window.location.search).get('state')
            ?? (() =>
            {
                const h = window.location.hash.slice(1);
                const q = h.indexOf('?');
                return new URLSearchParams(q >= 0 ? h.slice(q + 1) : h).get('state');
            })();

        if (window.location.search.includes('state='))
        {
            const params = new URLSearchParams(window.location.search);
            params.delete('state');
            const qs = params.toString();
            history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : ''));
        }
        else if (window.location.hash.includes('state='))
        {
            const hashContent = window.location.hash.slice(1);
            const q = hashContent.indexOf('?');
            if (q >= 0)
            {
                const hashParams = new URLSearchParams(hashContent.slice(q + 1));
                hashParams.delete('state');
                const newHash = hashContent.slice(0, q) + (hashParams.toString() ? '?' + hashParams.toString() : '');
                history.replaceState(null, '', window.location.pathname + window.location.search + '#' + newHash);
            }
        }

        // On a page refresh the URL nonce is gone (stripped above on first load).
        // Fall back to the nonce saved in sessionStorage so the form survives a refresh.
        const nonce = urlNonce ?? sessionStorage.getItem('authstack_reg_nonce');

        if (!nonce)
        {
            navigate(config.redirects.signedOut ?? '/', config.mode);
            return;
        }

        this._state = nonce;

        // Persist the nonce so a page refresh can recover it.
        if (urlNonce) sessionStorage.setItem('authstack_reg_nonce', nonce);

        // authstack-callback stores email+name here before navigating — the server only
        // returns them on the first /exchange call, so we consume the cache instead of
        // making a second call that would come back with no email.
        const cached = sessionStorage.getItem(`authstack_reg:${nonce}`);
        sessionStorage.removeItem(`authstack_reg:${nonce}`);
        if (cached)
        {
            try
            {
                const info = JSON.parse(cached) as RegistrationInfo;
                this._email = info.email;
                this._displayName = info.name ?? '';
                // Persist email+name so a page refresh can restore the form.
                sessionStorage.setItem('authstack_reg_info', cached);
                this._status = 'ready';
                return;
            }
            catch { /* malformed entry — fall through */ }
        }

        // On a page refresh the one-time cache above is gone; use the persisted copy.
        const persisted = sessionStorage.getItem('authstack_reg_info');
        if (persisted)
        {
            try
            {
                const info = JSON.parse(persisted) as RegistrationInfo;
                this._email = info.email;
                this._displayName = info.name ?? '';
                this._status = 'ready';
                return;
            }
            catch { /* malformed — fall through to server call */ }
        }

        try
        {
            const info = await authManager.getRegistrationInfo(nonce);
            this._email = info.email;
            this._displayName = info.name ?? '';
            sessionStorage.setItem('authstack_reg_info', JSON.stringify(info));
            this._status = 'ready';
        }
        catch (err)
        {
            this._status = 'error';
            this._error = err instanceof Error ? err.message : 'Registration link has expired. Please sign in again.';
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
            sessionStorage.removeItem('authstack_reg_nonce');
            sessionStorage.removeItem('authstack_reg_info');
            navigate(config.redirects.registered, config.mode);
        }
        catch (err)
        {
            this._status = 'ready';
            this._error = err instanceof Error ? err.message : 'Registration failed. Please try again.';
        }
    }

    override render()
    {
        if (this._status === 'loading')
        {
            return html`
                <div class="authstack-register authstack-register--loading" aria-live="polite" aria-busy="true">
                    <span>Loading…</span>
                </div>
            `;
        }

        if (this._status === 'error')
        {
            return html`
                <div class="authstack-register authstack-register--error" role="alert">
                    <span>${this._error}</span>
                    <a class="authstack-register__back" href="/">Back to sign in</a>
                </div>
            `;
        }

        const isSubmitting = this._status === 'submitting';

        // Resolve labels from registerItems config, falling back to the built-in defaults
        const items      = getConfig()?.registerItems;
        const labelEmail  = items?.find(i => i.id === 'email' )?.label ?? 'Email';
        const labelName   = items?.find(i => i.id === 'name'  )?.label ?? 'Display name';
        const labelSubmit = items?.find(i => i.id === 'submit')?.label ?? 'Create account';

        return html`
            <form class="authstack-register" @submit=${this.handleSubmit} novalidate>
                <div class="authstack-register__field">
                    <label class="authstack-register__label" for="authstack-register-email">${labelEmail}</label>
                    <input
                        id="authstack-register-email"
                        class="authstack-register__input authstack-register__input--email"
                        type="email"
                        .value=${this._email}
                        disabled
                        aria-readonly="true" />
                </div>
                <div class="authstack-register__field">
                    <label class="authstack-register__label" for="authstack-register-name">${labelName}</label>
                    <input
                        id="authstack-register-name"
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
