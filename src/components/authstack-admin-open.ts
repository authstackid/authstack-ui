import { LitElement, css, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { getConfig } from '../config.js';
import { message } from '../messages.js';
import { AUTHSTACK_MARK } from './brand-mark.js';

// A self-contained, self-styled button, unlike <authstack-sign-in> and friends: this is a
// secondary launcher an app drops into its own admin chrome (a sidebar, a settings page), not
// the app's primary UI, so it should not require the host to write CSS for it to look right.
// Colour comes from currentColor and color-mix against it, the same technique the sign-in
// credit uses: it reads correctly whatever the host's text colour is, light or dark, with no
// theme prop to set or detect. The mark keeps its fixed brand blue, as everywhere else it appears.
const styles = css`
    :host {
        display: block;
    }

    .btn {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        width: 100%;
        box-sizing: border-box;
        padding: 0.5rem 0.625rem;
        border-radius: 6px;
        border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
        background: color-mix(in srgb, currentColor 6%, transparent);
        color: inherit;
        font: inherit;
        font-size: 0.8125rem;
        font-weight: 500;
        line-height: 1.2;
        text-decoration: none;
        cursor: pointer;
    }

    .btn:hover {
        background: color-mix(in srgb, currentColor 12%, transparent);
    }

    .btn:focus-visible {
        outline: 2px solid #0393cb;
        outline-offset: 2px;
    }

    .icon {
        flex: none;
        display: flex;
        width: 1rem;
        height: 1rem;
    }

    .icon svg {
        width: 100%;
        height: 100%;
    }

    .label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
`;

/**
 * Opens the AuthStack admin area (`{baseUrl}/admin`) in a new tab. Renders nothing until
 * `configure()` has been called, since there is no `baseUrl` to link to before then.
 */
@customElement('authstack-admin-open')
export class AuthStackAdminOpen extends LitElement
{
    static override styles = styles;

    // Left unset, the button says what `admin_open.label` says (`configure({ messages })`).
    @property({ type: String }) accessor label: string | undefined;

    override render()
    {
        const config = getConfig();
        if (!config) return html``;

        return html`
            <a class="btn" href="${config.baseUrl}/admin" target="_blank" rel="noopener noreferrer">
                <span class="icon">${AUTHSTACK_MARK}</span>
                <span class="label">${this.label ?? message('admin_open.label')}</span>
            </a>
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'authstack-admin-open': AuthStackAdminOpen;
    }
}
