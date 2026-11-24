import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { authManager } from '../auth-manager.js';
import { autofillRestartDelay, autofillRestartsAfter } from '../autofill-policy.js';
import { getConfig, type PasskeyConfig } from '../config.js';
import { message } from '../messages.js';
import { navigate } from '../navigate.js';
import type { PrfOutputHandler } from '../prf.js';
import { signedInDestination } from '../redirect.js';
import { conditionalMediationSupported } from '../webauthn.js';
import { PASSKEY_ICON, passkeyFailureMessage } from './passkey-ui.js';

/**
 * Passkey sign-in. Rendered by <authstack-sign-in> for a `{ id: 'passkey' }` item, or on its own.
 * A person adds a passkey once signed in another way (<authstack-passkey-register>), so this goes
 * beside another sign-in method, never alone.
 *
 * - "Sign in with a passkey" opens the browser's own prompt. It can also use a passkey on a phone,
 *   by QR code.
 * - When the element's document or shadow root has a field marked `autocomplete="… webauthn"` as it
 *   renders, as <authstack-sign-in> marks the magic link's email field, that field's autofill offers
 *   the passkeys this device holds (conditional UI): one tap and a biometric sign the person in, with
 *   nothing typed. A field drawn later needs `restartAutofill()` once it is there.
 *
 * With `EnablePrf` on the backend, `prfOutputHandler` gets the passkey's PRF output after each sign-in,
 * before the page moves on. It can also be set as `prfOutputHandler` on the item in `signInItems`,
 * for the element <authstack-sign-in> renders.
 */
@customElement('authstack-passkey-sign-in')
export class AuthStackPasskeySignIn extends LitElement
{
    @property({ attribute: false }) accessor config: PasskeyConfig = { id: 'passkey' };
    @property({ type: Boolean, attribute: 'no-redirect' }) accessor noRedirect = false;
    @property({ attribute: false }) accessor prfOutputHandler: PrfOutputHandler | undefined;
    @state() private accessor _busy = false;
    @state() private accessor _error: string | null = null;

    // The background request behind the autofill. Only one WebAuthn request can run at a time, so
    // it is aborted before the prompt opens and restarted when the prompt is done.
    private _autofill: AbortController | null = null;
    // The wait before the autofill starts again after a failure (`autofill-policy.ts`).
    private _autofillRestart: ReturnType<typeof setTimeout> | undefined;

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override firstUpdated(): void
    {
        // After the first render, so the field the autofill attaches to is already in the page: the
        // <authstack-sign-in> that drew this element drew its magic link's field in the same pass.
        void this.startAutofill();
    }

    override disconnectedCallback(): void
    {
        super.disconnectedCallback();
        this.stopAutofill();
    }

    /**
     * Starts the background request behind the autofill again, for a field marked
     * `autocomplete="… webauthn"` that the page has drawn since this element rendered, or drawn
     * again: <authstack-sign-in> calls it when its magic link's field comes back after "Send again".
     * The field is looked for only when the request starts, so without this a field that came later
     * offers no passkeys until the next start: a reload, or the button's prompt failing.
     *
     * Does nothing while the button's prompt is open: the browser runs one passkey request at a
     * time, and the button starts the autofill again itself if its prompt fails.
     */
    restartAutofill(): void
    {
        if (this._busy) return;
        void this.startAutofill();
    }

    // `failuresInARow` counts the failures of the starts before this one, when this start is a
    // restart. A start the person makes, or the first one, counts none.
    private async startAutofill(failuresInARow = 0): Promise<void>
    {
        this.stopAutofill();
        if (!getConfig() || !this.hasAutofillField()) return;

        // Created before the await below, so that the element going away during it aborts this start
        // instead of leaving a request that nothing can abort.
        const controller = new AbortController();
        this._autofill = controller;
        const supported = await conditionalMediationSupported();
        if (!supported || controller.signal.aborted || !this.isConnected) return;

        try
        {
            await authManager.signInWithPasskey({ conditional: true, signal: controller.signal, prfOutputHandler: this._resolvedPrfOutputHandler });
            this.signedIn();
        }
        catch (err)
        {
            // Aborted on purpose: the prompt is opening, or the element is gone.
            if (controller.signal.aborted) return;
            this._error = passkeyFailureMessage(err);
            this.restartAutofillAfter(err, failuresInARow + 1);
        }
    }

    // A passkey that didn't verify, or a challenge that expired while the page sat open, shouldn't
    // leave the autofill dead for the next try. Any other failure leaves it stopped, and so does a
    // run of failures past the cap, since each restart is a call to the backend.
    private restartAutofillAfter(err: unknown, failuresInARow: number): void
    {
        const delay = autofillRestartsAfter(err) ? autofillRestartDelay(failuresInARow) : undefined;
        if (delay === undefined) return;

        this._autofillRestart = setTimeout(() => void this.startAutofill(failuresInARow), delay);
    }

    // A field the browser can offer passkeys in. Without one, as on a page with social providers only,
    // a background request would wait for a field that never comes, and the button is the way in.
    private hasAutofillField(): boolean
    {
        const root = this.getRootNode() as Document | ShadowRoot;
        return root.querySelector('input[autocomplete~="webauthn"]') !== null;
    }

    private stopAutofill(): void
    {
        clearTimeout(this._autofillRestart);
        this._autofillRestart = undefined;
        this._autofill?.abort();
        this._autofill = null;
    }

    private async handleSignIn(): Promise<void>
    {
        this.stopAutofill();
        this._busy = true;
        this._error = null;
        try
        {
            await authManager.signInWithPasskey({ prfOutputHandler: this._resolvedPrfOutputHandler });
            this.signedIn();
        }
        catch (err)
        {
            this._error = passkeyFailureMessage(err);
            void this.startAutofill();
        }
        finally
        {
            this._busy = false;
        }
    }

    private get _resolvedPrfOutputHandler(): PrfOutputHandler | undefined
    {
        return this.prfOutputHandler ?? this.config.prfOutputHandler;
    }

    private signedIn(): void
    {
        const config = getConfig();
        if (!config || this.noRedirect) return;
        navigate(signedInDestination(config.redirects.signedIn), config.mode, { replace: true });
    }

    override render()
    {
        return html`
            <button
                class="authstack-sign-in__btn authstack-passkey__sign-in"
                type="button"
                ?disabled=${this._busy}
                aria-busy=${this._busy ? 'true' : 'false'}
                @click=${this.handleSignIn}>
                <span class="authstack-sign-in__icon" aria-hidden="true">${PASSKEY_ICON}</span>
                <span class="authstack-sign-in__label">${this.config.label ?? message('passkey.sign_in')}</span>
            </button>
            ${this._error
                ? html`<div class="authstack-passkey__error" role="alert">${this._error}</div>`
                : nothing
            }
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'authstack-passkey-sign-in': AuthStackPasskeySignIn;
    }
}
