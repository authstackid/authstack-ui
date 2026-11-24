import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { authManager } from '../auth-manager.js';
import { message } from '../messages.js';
import type { PrfOutputHandler } from '../prf.js';
import { passkeysSupported } from '../webauthn.js';
import { PASSKEY_ICON, passkeyFailureMessage } from './passkey-ui.js';

/**
 * "Add a passkey" for a user who is already signed in, with Google, GitHub, a magic link or
 * anything else. The passkey joins their account, so from then on they can sign in either way and
 * land in the same place. Place it wherever the app offers it, such as right after sign-in or on
 * an account page. Renders nothing in a browser that can't use passkeys.
 *
 * With `EnablePrf` on the backend, `prfOutputHandler` gets the new passkey's PRF output once it is added.
 */
@customElement('authstack-passkey-register')
export class AuthStackPasskeyRegister extends LitElement
{
    // Left unset, the button says what `passkey_register.label` says (`configure({ messages })`).
    @property() accessor label: string | undefined;
    @property({ attribute: false }) accessor prfOutputHandler: PrfOutputHandler | undefined;
    @state() private accessor _status: 'idle' | 'busy' | 'added' = 'idle';
    @state() private accessor _error: string | null = null;

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    private async handleAdd(): Promise<void>
    {
        this._status = 'busy';
        this._error = null;
        try
        {
            await authManager.registerPasskey(undefined, { prfOutputHandler: this.prfOutputHandler });
            this._status = 'added';
            this.dispatchEvent(new CustomEvent('authstack-passkey-added', { bubbles: true, composed: true }));
        }
        catch (err)
        {
            this._status = 'idle';
            this._error = passkeyFailureMessage(err);
        }
    }

    override render()
    {
        if (!passkeysSupported()) return nothing;

        if (this._status === 'added')
        {
            return html`
                <p class="authstack-passkey-register__added" role="status">
                    ${message('passkey_register.added')}
                </p>
            `;
        }

        const busy = this._status === 'busy';
        return html`
            <button
                class="authstack-sign-in__btn authstack-passkey-register__btn"
                type="button"
                ?disabled=${busy}
                aria-busy=${busy ? 'true' : 'false'}
                @click=${this.handleAdd}>
                ${busy
                    ? html`<span class="authstack-sign-in__spinner" aria-hidden="true"></span>`
                    : html`<span class="authstack-sign-in__icon" aria-hidden="true">${PASSKEY_ICON}</span>`
                }
                <span class="authstack-sign-in__label">${this.label ?? message('passkey_register.label')}</span>
            </button>
            ${this._error ? html`<div class="authstack-passkey__error" role="alert">${this._error}</div>` : nothing}
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'authstack-passkey-register': AuthStackPasskeyRegister;
    }
}
