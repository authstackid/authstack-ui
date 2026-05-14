import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Store, ThunkDispatch, UnknownAction } from '@reduxjs/toolkit';
import { exchangeNonce } from '../store/auth-slice.js';
import type { AuthState } from '../store/auth-slice.js';

type AppDispatch = ThunkDispatch<{ auth: AuthState }, unknown, UnknownAction>;
type AppStore = Store<{ auth: AuthState }> & { dispatch: AppDispatch };

@customElement('authstack-callback')
export class AuthStackCallback extends LitElement
{
    /**
     * The Redux store. Must be set as a property (not an attribute).
     * Set this before the element connects to the DOM.
     */
    @property({ attribute: false }) accessor store: AppStore | null = null;

    /** Path to navigate to after a successful token exchange. */
    @property({ type: String, attribute: 'redirect-to' }) accessor redirectTo: string = '/';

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
        // Step 1: extract nonce — try search params (History API) first, then hash (hash routing).
        const nonce = new URLSearchParams(window.location.search).get('nonce')
            ?? (() =>
            {
                const h = window.location.hash.slice(1);
                const q = h.indexOf('?');
                return new URLSearchParams(q >= 0 ? h.slice(q + 1) : h).get('nonce');
            })();

        // Step 2: strip the nonce from the URL before any async work.
        if (window.location.search.includes('nonce='))
        {
            history.replaceState(null, '', window.location.pathname);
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

        if (!this.store)
        {
            this._status = 'error';
            this._error = 'AuthStack callback: store property is required.';
            console.error('<authstack-callback>: "store" property must be set.');
            return;
        }

        const action = await this.store.dispatch(exchangeNonce(nonce));

        if (exchangeNonce.fulfilled.match(action))
        {
            this._status = 'success';
            if (this.redirectTo.startsWith('#') || this.redirectTo.startsWith('/#'))
            {
                history.pushState(null, '', this.redirectTo);
                window.dispatchEvent(new HashChangeEvent('hashchange'));
            }
            else
            {
                history.pushState(null, '', this.redirectTo);
                window.dispatchEvent(new PopStateEvent('popstate'));
            }
        }
        else
        {
            this._status = 'error';
            this._error = (action.payload as string | undefined) ?? 'Authentication failed. Please try again.';
        }
    }

    override render()
    {
        if (this._status === 'pending')
        {
            return html`
                <div class="ak-callback ak-callback--pending" aria-live="polite" aria-busy="true">
                    <slot name="pending">
                        <span>Completing sign in…</span>
                    </slot>
                </div>
            `;
        }

        if (this._status === 'error')
        {
            return html`
                <div class="ak-callback ak-callback--error" role="alert">
                    <slot name="error">
                        <span>${this._error}</span>
                    </slot>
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
