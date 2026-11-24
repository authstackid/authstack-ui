import { LitElement, html, nothing, type PropertyValues } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { authManager } from '../auth-manager.js';
import { autofillRestartDelay, autofillRestartsAfter } from '../autofill-policy.js';
import { getConfig, type PasskeyConfig } from '../config.js';
import { message } from '../messages.js';
import { navigate } from '../navigate.js';
import type { PrfOutputHandler } from '../prf.js';
import { signedInDestination } from '../redirect.js';
import { conditionalMediationSupported } from '../webauthn.js';
import { messageWithStrong } from './message-html.js';
import { PASSKEY_ICON, passkeyFailureMessage } from './passkey-ui.js';
import { uniqueId } from './unique-id.js';

/**
 * Passkey sign-in and sign-up. Rendered by <authstack-sign-in> for a `{ id: 'passkey' }` item, or
 * on its own.
 *
 * - The email field's autofill offers the passkeys this device holds (conditional UI): one tap and
 *   a biometric sign the user in, with nothing typed.
 * - "Sign in with a passkey" opens the browser's own prompt, for when autofill doesn't appear. It
 *   can also use a passkey on a phone, by QR code.
 * - An email and "Continue with email" send a 6-digit code; entering it creates a passkey on this
 *   device. That is sign-up for a new address, and the way back in for a known one whose devices
 *   are gone.
 *
 * With `EnablePrf` on the backend, `prfOutputHandler` gets the passkey's PRF output after each sign-in
 * and sign-up, before the page moves on. It can also be set as `prfOutputHandler` on the item in
 * `signInItems`, for the element <authstack-sign-in> renders.
 */
@customElement('authstack-passkey-sign-in')
export class AuthStackPasskeySignIn extends LitElement
{
    @property({ attribute: false }) accessor config: PasskeyConfig = { id: 'passkey' };
    @property({ type: Boolean, attribute: 'no-redirect' }) accessor noRedirect = false;
    @property({ attribute: false }) accessor prfOutputHandler: PrfOutputHandler | undefined;
    @state() private accessor _step: 'email' | 'code' = 'email';
    @state() private accessor _busy = false;
    @state() private accessor _email = '';
    @state() private accessor _code = '';
    @state() private accessor _error: string | null = null;
    @query('input[type="email"]') private accessor _emailField!: HTMLInputElement | null;
    @query('.authstack-passkey__input--code') private accessor _codeField!: HTMLInputElement | null;

    // Per instance, so a page with two of these keeps each label on its own field.
    private readonly _emailId = uniqueId('authstack-passkey-email');
    private readonly _codeId = uniqueId('authstack-passkey-code');
    private readonly _hintId = uniqueId('authstack-passkey-hint');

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
        // After the first render, so the field the autofill attaches to is already in the page.
        void this.startAutofill();
    }

    // The step replaces the form the person was in, so focus follows to the field of the new one, and
    // a screen reader reads its label. Not on the first render: that is the page loading, and the page
    // keeps its focus.
    protected override updated(changed: PropertyValues): void
    {
        if (!changed.has('_step') || changed.get('_step') === undefined) return;

        if (this._step === 'code') this._codeField?.focus();
        else this._emailField?.focus();
    }

    override disconnectedCallback(): void
    {
        super.disconnectedCallback();
        this.stopAutofill();
    }

    // `failuresInARow` counts the failures of the starts before this one, when this start is a
    // restart. A start the person makes, or the first one, counts none.
    private async startAutofill(failuresInARow = 0): Promise<void>
    {
        this.stopAutofill();
        if (this._step !== 'email' || !getConfig()) return;

        // Created before the await below, so that the element going away during it aborts this start
        // instead of leaving a request that nothing can abort.
        const controller = new AbortController();
        this._autofill = controller;
        const supported = await conditionalMediationSupported();
        if (!supported || controller.signal.aborted || !this.isConnected || this._step !== 'email') return;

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

    private async handleSendCode(e?: Event): Promise<void>
    {
        e?.preventDefault();
        const email = this._email.trim();
        if (!email) return;

        this._busy = true;
        this._error = null;
        try
        {
            await authManager.requestPasskeyCode(email);
            this.stopAutofill();
            this._code = '';
            this._step = 'code';
        }
        catch (err)
        {
            this._error = passkeyFailureMessage(err);
        }
        finally
        {
            this._busy = false;
        }
    }

    private async handleCreate(e: Event): Promise<void>
    {
        e.preventDefault();
        if (!this._code.trim()) return;

        this._busy = true;
        this._error = null;
        try
        {
            await authManager.registerPasskey({ email: this._email.trim(), code: this._code }, { prfOutputHandler: this._resolvedPrfOutputHandler });
            this.signedIn();
        }
        catch (err)
        {
            this._error = passkeyFailureMessage(err);
        }
        finally
        {
            this._busy = false;
        }
    }

    private handleChangeEmail(): void
    {
        this._step = 'email';
        this._error = null;
        // Back to the field the autofill attaches to, once it has rendered again.
        void this.updateComplete.then(() => this.startAutofill());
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
        const error = this._error
            ? html`<div class="authstack-passkey__error" role="alert">${this._error}</div>`
            : nothing;

        if (this._step === 'code')
        {
            return html`
                <form class="authstack-passkey" @submit=${this.handleCreate} novalidate>
                    <p class="authstack-passkey__sent" id=${this._hintId}>
                        ${messageWithStrong('passkey.code_sent', 'email', this._email.trim())}
                    </p>
                    <div class="authstack-passkey__field">
                        <label class="authstack-passkey__label" for=${this._codeId}>${message('passkey.code_label')}</label>
                        <input
                            id=${this._codeId}
                            aria-describedby=${this._hintId}
                            class="authstack-passkey__input authstack-passkey__input--code"
                            type="text"
                            inputmode="numeric"
                            autocomplete="one-time-code"
                            maxlength="7"
                            .value=${this._code}
                            @input=${(e: InputEvent) => { this._code = (e.target as HTMLInputElement).value; }}
                            ?disabled=${this._busy}
                            required />
                    </div>
                    ${error}
                    <button
                        class="authstack-passkey__submit"
                        type="submit"
                        ?disabled=${this._busy || !this._code.trim()}
                        aria-busy=${this._busy ? 'true' : 'false'}>
                        ${this._busy ? html`<span class="authstack-sign-in__spinner" aria-hidden="true"></span>` : nothing}
                        ${message('passkey.create')}
                    </button>
                    <div class="authstack-passkey__actions">
                        <button class="authstack-passkey__link" type="button" ?disabled=${this._busy} @click=${() => this.handleSendCode()}>
                            ${message('passkey.send_new_code')}
                        </button>
                        <button class="authstack-passkey__link" type="button" ?disabled=${this._busy} @click=${this.handleChangeEmail}>
                            ${message('passkey.change_email')}
                        </button>
                    </div>
                </form>
            `;
        }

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
            <form class="authstack-passkey" @submit=${this.handleSendCode} novalidate>
                <div class="authstack-passkey__field">
                    <label class="authstack-passkey__label" for=${this._emailId}>
                        ${this.config.emailLabel ?? message('passkey.email_label')}
                    </label>
                    <!-- "webauthn" is what lets the browser offer passkeys in this field's autofill. -->
                    <input
                        id=${this._emailId}
                        class="authstack-passkey__input"
                        type="email"
                        name="email"
                        autocomplete="username webauthn"
                        .value=${this._email}
                        @input=${(e: InputEvent) => { this._email = (e.target as HTMLInputElement).value; }}
                        ?disabled=${this._busy}
                        placeholder=${this.config.placeholder ?? message('passkey.email_placeholder')} />
                </div>
                ${error}
                <button
                    class="authstack-passkey__submit"
                    type="submit"
                    ?disabled=${this._busy || !this._email.trim()}>
                    ${this.config.continueLabel ?? message('passkey.continue')}
                </button>
            </form>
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
