import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { authManager } from '../auth-manager.js';
import { getConfig } from '../config.js';
import { navigate } from '../navigate.js';

@customElement('authstack-callback')
export class AuthStackCallback extends LitElement
{
    @state() private accessor _status: 'pending' | 'success' | 'error' = 'pending';
    @state() private accessor _error: string | null = null;

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override async connectedCallback(): Promise<void>
    {
        super.connectedCallback();
        await this.handleCallback();
    }

    private async handleCallback(): Promise<void>
    {
        const config = getConfig();
        if (!config)
        {
            this._status = 'error';
            this._error = 'AuthStack.configure() has not been called.';
            return;
        }

        const nonce = new URLSearchParams(window.location.search).get('nonce')
            ?? (() =>
            {
                const h = window.location.hash.slice(1);
                const q = h.indexOf('?');
                return new URLSearchParams(q >= 0 ? h.slice(q + 1) : h).get('nonce');
            })();

        // Strip the nonce from the URL as early as possible to limit its exposure window.
        // The nonce is still briefly visible in browser history and any analytics fired
        // before connectedCallback runs (e.g. page-view beacons), but it cannot be
        // replayed: the server marks it consumed on the first /exchange call, so any
        // observer who captures the URL only sees a one-time token that is already spent.
        if (window.location.search.includes('nonce='))
        {
            const params = new URLSearchParams(window.location.search);
            params.delete('nonce');
            const qs = params.toString();
            history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : ''));
        }
        else if (window.location.hash)
        {
            history.replaceState(null, '', window.location.pathname + window.location.search);
        }

        if (!nonce)
        {
            this._status = 'error';
            this._error = 'No authentication nonce found in URL.';
            return;
        }

        try
        {
            const result = await authManager.exchangeNonce(nonce);

            if (result.status === 'registration_required')
            {
                // The server only returns email+name once — hand them to the register page via
                // sessionStorage so it doesn't need to call /exchange again (which would find
                // no email and throw). The register component consumes and deletes this entry.
                sessionStorage.setItem(`authstack_reg:${nonce}`, JSON.stringify(result.info));
                const regBase = config.redirects.register;
                const regPath = regBase.includes('?')
                    ? `${regBase}&state=${encodeURIComponent(nonce)}`
                    : `${regBase}?state=${encodeURIComponent(nonce)}`;
                navigate(regPath, config.mode);
                return;
            }

            this._status = 'success';
            navigate(config.redirects.signedIn, config.mode);
        }
        catch (err)
        {
            this._status = 'error';
            this._error = err instanceof Error
                ? err.message
                : 'Authentication failed. Please try again.';
        }
    }

    override render()
    {
        if (this._status === 'pending')
        {
            return html`
                <div class="authstack-callback authstack-callback--pending" aria-live="polite" aria-busy="true">
                    <span>Completing sign in…</span>
                </div>
            `;
        }

        if (this._status === 'error')
        {
            return html`
                <div class="authstack-callback authstack-callback--error" role="alert">
                    <span>${this._error}</span>
                </div>
            `;
        }

        return nothing;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'authstack-callback': AuthStackCallback;
    }
}
