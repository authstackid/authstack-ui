import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';

@customElement('authstack-sign-in')
export class AuthStackSignIn extends LitElement
{
    /** OAuth provider key, e.g. "google", "microsoft", "github". */
    @property({ type: String }) accessor provider: string = '';

    /** Button label text. */
    @property({ type: String }) accessor label: string = 'Sign in';

    /**
     * Base URL for the auth API, e.g. "https://api.example.com/api/v1/auth".
     * Set from a build-time constant — never from a URL parameter or user input.
     */
    @property({ type: String, attribute: 'api-base' }) accessor apiBase: string = '';

    /** Whether the button is in a loading state. Reflected automatically on click. */
    @property({ type: Boolean, reflect: true }) accessor loading: boolean = false;

    /** Explicitly disable the button independent of loading state. */
    @property({ type: Boolean, reflect: true }) accessor disabled: boolean = false;

    @state() private accessor _hasDefaultSlot: boolean = false;

    // Use Light DOM so external CSS applies without any ceremony.
    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override connectedCallback(): void
    {
        super.connectedCallback();
        if (!this.apiBase)
        {
            console.warn('<authstack-sign-in>: "api-base" attribute is required. Set it from a build-time constant.');
        }
        if (!this.provider)
        {
            console.warn('<authstack-sign-in>: "provider" attribute is required.');
        }
    }

    private handleSlotChange(e: Event): void
    {
        const slot = e.target as HTMLSlotElement;
        this._hasDefaultSlot = slot.assignedNodes({ flatten: true }).length > 0;
    }

    private async handleClick(): Promise<void>
    {
        if (this.disabled || this.loading) return;
        if (!this.apiBase || !this.provider) return;

        this.loading = true;
        window.location.href = `${this.apiBase}/login?provider=${encodeURIComponent(this.provider)}`;
    }

    override render()
    {
        const isDisabled = this.disabled || this.loading;

        return html`
            <button
                class=${classMap({
                    'ak-sign-in-btn': true,
                    'ak-sign-in-btn--loading': this.loading,
                    'ak-sign-in-btn--disabled': isDisabled,
                })}
                ?disabled=${isDisabled}
                aria-busy=${this.loading ? 'true' : 'false'}
                aria-label=${this.loading ? 'Signing in…' : this.label}
                @click=${this.handleClick}>
                ${this._hasDefaultSlot
                    ? html`<slot @slotchange=${this.handleSlotChange}></slot>`
                    : html`
                        <span class="ak-sign-in-btn__icon">
                            <slot name="icon"></slot>
                        </span>
                        ${this.loading
                            ? html`<span class="ak-sign-in-btn__spinner" aria-hidden="true"></span>`
                            : nothing
                        }
                        <span class="ak-sign-in-btn__label">${this.label}</span>
                    `
                }
            </button>
            <slot @slotchange=${this.handleSlotChange} style="display:none"></slot>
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
