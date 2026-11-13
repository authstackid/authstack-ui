import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { authManager, MagicLinkError } from '../auth-manager.js';
import { getConfig, type ProviderConfig } from '../config.js';
import type { ErrorCode } from '../contract.js';
import { REGISTRATION_INFO_KEY } from '../registration-info.js';
import { navigate } from '../navigate.js';
import { signedInDestination } from '../redirect.js';
import { takeUrlParam, withFragmentParam } from '../url-param.js';

// The neutral wording: a broken flow worth retrying, and any code this version doesn't know.
const TRY_AGAIN = 'Sign-in could not be completed. Please try again.';

/**
 * Wording for a failed sign-in, keyed by the code the backend puts on the callback URL, or answers a
 * magic link's token with.
 *
 * The backend deliberately sends no message text — free text in a query string that this page then
 * renders would let anyone put their own words on the application's own domain, and a sign-in
 * failure screen is where that would be most convincing. So the code carries the meaning and the
 * copy lives here. `spec/openapi.yaml` in the authstack repo holds the canonical wording for both sides.
 */
const FAILURE_COPY: Partial<Record<ErrorCode, string>> = {
    // The identity could not be proven. Nothing is wrong technically, and retrying the same
    // provider refuses again.
    email_unverified:
        'Seems we are not able to verify your email. Try a different provider or email identity.',
    email_unverified_action_required:
        'We could not confirm a verified email address on that account. '
        + 'Add and verify a primary email address there, then try again — or use a different provider.',

    // The flow itself broke. Starting over is the right move, and usually works.
    token_invalid:
        'This sign-in link has expired. Please start again.',
    state_replayed:
        'This sign-in link has already been used. Please start again.',
    csrf_missing:
        'We could not confirm this sign-in started in this browser. Please start again.',
    csrf_invalid:
        'We could not confirm this sign-in started in this browser. Please start again.',
    provider_unknown:
        'That sign-in option is no longer available. Please choose another.',
    provider_error: TRY_AGAIN,
    // The person cancelled at the provider, or the provider refused. Every option is offered again,
    // that provider included.
    provider_denied:
        'Sign-in was cancelled or refused at the provider. Choose how to sign in.',
    // A magic link the backend no longer takes: used, expired or unknown. Only a new email helps.
    link_expired:
        'This sign-in link has expired or was already used. Please request a new one.',

    // The account exists and the identity is proven, but an admin has locked it. Retrying does
    // not help — this reads like a refusal, not a broken flow.
    user_locked:
        'This account has been locked. Contact support for help.',
};

/** Codes where the identity was refused rather than the flow breaking. They read differently and
 *  hosts style them differently, so they carry their own modifier class. */
const REFUSAL_CODES = new Set<string>(['email_unverified', 'email_unverified_action_required', 'user_locked'] satisfies ErrorCode[]);

/** What the callback needs of the configuration, which `handleCallback` has checked is there. */
type CallbackConfig = NonNullable<ReturnType<typeof getConfig>>;

type SignInItem = CallbackConfig['signInItems'][number];

/**
 * An OAuth provider, which a button here can start. Dividers are layout hints, and the magic-link and
 * passkey items each need a form this screen does not host: the way back to sign-in covers them.
 */
function isOAuthProvider(item: SignInItem): item is ProviderConfig
{
    return !('type' in item) && item.id !== 'magic-link' && item.id !== 'passkey';
}

// Any code a newer backend adds still reaches a sensible screen rather than a blank one.
const UNKNOWN_FAILURE = TRY_AGAIN;

@customElement('authstack-callback')
export class AuthStackCallback extends LitElement
{
    @state() private accessor _status: 'pending' | 'success' | 'error' | 'failed' = 'pending';
    @state() private accessor _error: string | null = null;
    @state() private accessor _failureCode: string | null = null;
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
                this._error = 'No authentication nonce or link token found in URL.';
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
                : 'Authentication failed. Please try again.';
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

    /**
     * The sign-in did not complete. Deliberately not the error state: for a refusal nothing went
     * wrong technically, and for the rest a reload of this page would only replay a spent token.
     * Either way the way forward is to start again, so this offers the configured providers.
     */
    private renderFailure(): TemplateResult
    {
        const config = getConfig()!;
        const message = (this._failureCode && FAILURE_COPY[this._failureCode as ErrorCode]) ?? UNKNOWN_FAILURE;
        // A refusal and a broken flow read differently, so hosts get separate hooks for them.
        const modifier = this._failureCode && REFUSAL_CODES.has(this._failureCode)
            ? 'authstack-callback--refused'
            : 'authstack-callback--failed';

        // The provider that failed is left out, except after a cancel: the person may well want it.
        const oauthProviders = config.signInItems.filter(isOAuthProvider);
        const offersFailedProvider = this._failureCode === 'provider_denied';
        const providers = oauthProviders.filter(p => offersFailedProvider || p.id !== this._failedProvider);

        const retryable = this._failureCode === 'email_unverified_action_required';
        const refused = retryable
            ? oauthProviders.find(p => p.id === this._failedProvider)
            : undefined;

        // These buttons carry authstack-sign-in__btn as well as their own hook: they start the same
        // flow as the ones on the sign-in page, so a host stylesheet already describes them and
        // does not have to describe them twice. The same reasoning as the magic-link submit button.
        const providerButton = (p: ProviderConfig, label: string, extra = ''): TemplateResult => html`
            <button
                class="authstack-sign-in__btn authstack-callback__provider ${extra}"
                data-provider=${p.id}
                @click=${this.handleProviderClick}>
                <span class="authstack-sign-in__label">${label}</span>
            </button>
        `;

        return html`
            <div class="authstack-callback ${modifier}" role="alert">
                <p class="authstack-callback__message">${message}</p>
                ${refused
                    ? providerButton(refused, `Try ${refused.label} again`, 'authstack-callback__provider--retry')
                    : nothing
                }
                ${providers.length > 0
                    ? html`
                        <div class="authstack-callback__alternatives">
                            ${providers.map(p => providerButton(p, p.label))}
                        </div>
                    `
                    : nothing
                }
                <a class="authstack-callback__back" href=${config.redirects.signedOut ?? '/'}>
                    Back to sign in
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
                    <span>Completing sign in…</span>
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
