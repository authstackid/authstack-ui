import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { authManager, MagicLinkError } from '../auth-manager.js';
import { getConfig, type ProviderConfig } from '../config.js';
import type { ErrorCode, ProviderSetupReason } from '../contract.js';
import { message, type MessageKey } from '../messages.js';
import { REGISTRATION_INFO_KEY } from '../registration-info.js';
import { followRouteLink, navigate, routeHref } from '../navigate.js';
import { signedInDestination } from '../redirect.js';
import { takeUrlParam, withFragmentParam } from '../url-param.js';

/**
 * The codes this screen has wording for, which the backend puts on the callback URL or answers a magic
 * link's token with. The wording is the code's own message (`messages.ts`), so an app replaces it in
 * `configure({ messages })` under the code, such as `link_expired`.
 *
 * The backend deliberately sends no message text — free text in a query string that this page then
 * renders would let anyone put their own words on the application's own domain, and a sign-in
 * failure screen is where that would be most convincing. So the code carries the meaning and the
 * copy lives here. `spec/openapi.yaml` in the authstack repo holds the canonical wording for both sides.
 */
const FAILURE_CODES = [
    'email_unverified',
    'email_unverified_action_required',
    'token_invalid',
    'state_replayed',
    'csrf_missing',
    'csrf_invalid',
    'provider_unknown',
    'provider_error',
    'provider_denied',
    'provider_setup_error',
    'link_expired',
    'user_locked',
] as const satisfies readonly (ErrorCode & MessageKey)[];

/**
 * The wording of each check a `provider_setup_error` can name in `reason`. The person who sees it is
 * usually the IT admin trying a SAML setup, who can't read the app's log, so the screen names the check.
 */
const SETUP_REASONS = {
    audience: 'callback.setup_audience',
    recipient: 'callback.setup_recipient',
    issuer: 'callback.setup_issuer',
    signature: 'callback.setup_signature',
    clock: 'callback.setup_clock',
    name_id: 'callback.setup_name_id',
    request: 'callback.setup_request',
} as const satisfies Record<ProviderSetupReason, MessageKey>;

/** The reference of a SAML attempt, as the backend writes it: 8 letters, digits, `-` or `_`. */
const ATTEMPT_REFERENCE = /^[A-Za-z0-9_-]{8}$/;

/** Codes where the identity was refused rather than the flow breaking. They read differently and
 *  hosts style them differently, so they carry their own modifier class. */
const REFUSAL_CODES = new Set<string>(['email_unverified', 'email_unverified_action_required', 'user_locked'] satisfies ErrorCode[]);

/** What the callback needs of the configuration, which `handleCallback` has checked is there. */
type CallbackConfig = NonNullable<ReturnType<typeof getConfig>>;

type SignInItem = CallbackConfig['signInItems'][number];

/**
 * A provider item, which the retry here can start. Dividers are layout hints, the magic-link item
 * needs a form this screen does not host, and the passkey item its own element and prompt.
 */
function isOAuthProvider(item: SignInItem): item is ProviderConfig
{
    return !('type' in item) && item.id !== 'magic-link' && item.id !== 'passkey';
}

@customElement('authstack-callback')
export class AuthStackCallback extends LitElement
{
    @state() private accessor _status: 'pending' | 'success' | 'error' | 'failed' = 'pending';
    @state() private accessor _error: string | null = null;
    @state() private accessor _failureCode: string | null = null;
    @state() private accessor _failureReason: string | null = null;
    @state() private accessor _failureReference: string | null = null;
    @state() private accessor _failedProvider: string | null = null;

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override async connectedCallback(): Promise<void>
    {
        super.connectedCallback();
        await this.handleCallback();
    }

    /** Reads a callback parameter from the query string, falling back to the hash for hash routing. */
    private static readParam(name: string): string | null
    {
        const fromSearch = new URLSearchParams(window.location.search).get(name);
        if (fromSearch !== null) return fromSearch;

        const h = window.location.hash.slice(1);
        const q = h.indexOf('?');
        return new URLSearchParams(q >= 0 ? h.slice(q + 1) : h).get(name);
    }

    private async handleCallback(): Promise<void>
    {
        const config = getConfig();
        if (!config)
        {
            // English on purpose: the wording comes from configure(), which has not run.
            this._status = 'error';
            this._error = 'AuthStack.configure() has not been called.';
            return;
        }

        // A failure arrives in place of the nonce or token, so it is read first. These parameters
        // stay in the URL on purpose: the code names nothing secret, and keeping it means a refresh
        // re-renders the same screen instead of falling through to "no authentication nonce found".
        const failure = AuthStackCallback.readParam('error');
        if (failure)
        {
            this._status = 'failed';
            this._failureCode = failure;
            this._failedProvider = AuthStackCallback.readParam('provider');
            this._failureReason = AuthStackCallback.readParam('reason');
            this._failureReference = AuthStackCallback.readParam('ref');
            return;
        }

        // The nonce, or the token of a magic link, is a secret the backend put in the URL fragment,
        // which no server receives. It is taken out of the address bar as early as possible, so it
        // is not in the history entry, a bookmark or a shared link, and a refresh doesn't offer it
        // again. A nonce or token that signs in is spent by the first request that carries it. The
        // state of a registration is not: it stays valid until the person confirms, and only the
        // browser that signed in can use it (the backend's registration cookie).
        const token = takeUrlParam('token');
        const nonce = takeUrlParam('nonce');

        try
        {
            if (token)
            {
                await this.signInWithLink(token, config);
            }
            else if (nonce)
            {
                await this.redeemNonce(nonce, config);
            }
            else
            {
                this._status = 'error';
                this._error = message('callback.no_token');
            }
        }
        catch (err)
        {
            if (err instanceof MagicLinkError && err.code)
            {
                // The backend refused the link with a code, which has wording of its own.
                this._status = 'failed';
                this._failureCode = err.code;
                return;
            }

            this._status = 'error';
            this._error = err instanceof Error
                ? err.message
                : message('callback.error');
        }
    }

    /** A magic link: the backend signs in with the token, with no nonce to redeem after. */
    private async signInWithLink(token: string, config: CallbackConfig): Promise<void>
    {
        await authManager.verifyMagicLink(token);
        this._status = 'success';
        navigate(signedInDestination(config.redirects.signedIn), config.mode, { replace: true });
    }

    /** An OAuth redirect: the nonce is redeemed for a session, or for a new person to register. */
    private async redeemNonce(nonce: string, config: CallbackConfig): Promise<void>
    {
        const result = await authManager.exchangeNonce(nonce);

        if (result.status === 'registration_required')
        {
            // The server only returns email+name once — hand them to the register page via
            // sessionStorage so it doesn't need to call /exchange again (which would find
            // no email and throw). The register component consumes and deletes this entry. Only
            // the address and name are kept: the state is a credential for finishing the
            // registration, and it goes only in the fragment of the next URL.
            sessionStorage.setItem(REGISTRATION_INFO_KEY, JSON.stringify(result.info));
            navigate(withFragmentParam(config.redirects.register, 'state', nonce, config.mode), config.mode, { replace: true });
            return;
        }

        this._status = 'success';
        navigate(signedInDestination(config.redirects.signedIn), config.mode, { replace: true });
    }

    private handleProviderClick(e: Event): void
    {
        const config = getConfig();
        const providerId = (e.currentTarget as HTMLElement).dataset.provider;
        if (!config || !providerId) return;

        window.location.href = `${config.baseUrl}/oauth/login?provider=${encodeURIComponent(providerId)}`;
    }

    private handleBackClick(e: MouseEvent): void
    {
        const config = getConfig();
        if (!config) return;

        followRouteLink(e, config.redirects.signedOut ?? '/', config.mode);
    }

    /**
     * The sign-in did not complete. Deliberately not the error state: for a refusal nothing went
     * wrong technically, and for the rest a reload of this page would only replay a spent token.
     * Either way the way forward is to start again, from the sign-in page, which has every option:
     * this screen links back to it rather than repeating them. The one button is the retry of a
     * refusal the person can act on, which is the next step rather than another option.
     */
    private renderFailure(): TemplateResult
    {
        const config = getConfig()!;
        // A code this version has no wording for still reaches a sensible screen rather than a blank one,
        // and so does a setup error whose reason it has none for.
        const reason = this._failureCode === 'provider_setup_error' && this._failureReason
            && Object.prototype.hasOwnProperty.call(SETUP_REASONS, this._failureReason)
            ? SETUP_REASONS[this._failureReason as ProviderSetupReason]
            : undefined;
        const wording = message(reason ?? FAILURE_CODES.find(known => known === this._failureCode) ?? 'callback.failed');
        // A setup error's reference to the attempt, which the IT admin quotes to the app's admin. Shown
        // only in the form the backend writes it: free text from a link is never put on the page.
        const reference = this._failureCode === 'provider_setup_error' && this._failureReference
            && ATTEMPT_REFERENCE.test(this._failureReference)
            ? this._failureReference
            : undefined;
        // A refusal and a broken flow read differently, so hosts get separate hooks for them.
        const modifier = this._failureCode && REFUSAL_CODES.has(this._failureCode)
            ? 'authstack-callback--refused'
            : 'authstack-callback--failed';

        const retryable = this._failureCode === 'email_unverified_action_required';
        const refused = retryable
            ? config.signInItems.filter(isOAuthProvider).find(p => p.id === this._failedProvider)
            : undefined;

        // The retry carries authstack-sign-in__btn as well as its own hooks: it starts the same flow
        // as the buttons on the sign-in page, so a host stylesheet already describes it and does not
        // have to describe it twice. The same reasoning as the magic-link submit button.
        return html`
            <div class="authstack-callback ${modifier}" role="alert">
                <p class="authstack-callback__message">${wording}</p>
                ${reference
                    ? html`<p class="authstack-callback__reference">${message('callback.reference', { ref: reference })}</p>`
                    : nothing
                }
                ${refused
                    ? html`
                        <button
                            class="authstack-sign-in__btn authstack-callback__provider authstack-callback__provider--retry"
                            data-provider=${refused.id}
                            @click=${this.handleProviderClick}>
                            <span class="authstack-sign-in__label">${message('callback.try_again', { provider: refused.label })}</span>
                        </button>
                    `
                    : nothing
                }
                <a class="authstack-callback__back"
                    href=${routeHref(config.redirects.signedOut ?? '/', config.mode)}
                    @click=${this.handleBackClick}>
                    ${message('callback.back')}
                </a>
            </div>
        `;
    }

    override render()
    {
        if (this._status === 'pending')
        {
            return html`
                <div class="authstack-callback authstack-callback--pending" aria-live="polite" aria-busy="true">
                    <span>${message('callback.pending')}</span>
                </div>
            `;
        }

        if (this._status === 'failed')
        {
            return this.renderFailure();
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
