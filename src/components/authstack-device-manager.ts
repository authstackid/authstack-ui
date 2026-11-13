import { LitElement, html, nothing, type PropertyValues } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import { authManager, PasskeyError, type PasskeyDevice } from '../auth-manager.js';
import { message } from '../messages.js';
import { passkeyFailureMessage } from './passkey-ui.js';

const MAX_NAME_LENGTH = 64;

/**
 * The signed-in user's passkeys: each one's name and when it was added and last used, with rename
 * and remove. Removing a passkey is how a lost or stolen device loses access — it can't sign in
 * again, and every device it signed in is signed out. Place it on an account page. It reloads
 * itself when an <authstack-passkey-register> on the page adds a passkey, and dispatches
 * `authstack-passkey-removed` (detail: the credential ID) after a removal.
 */
@customElement('authstack-device-manager')
export class AuthStackDeviceManager extends LitElement
{
    @state() private accessor _devices: PasskeyDevice[] | null = null;
    @state() private accessor _error: string | null = null;
    @state() private accessor _renaming: string | null = null;
    @state() private accessor _draft = '';
    @state() private accessor _confirming: string | null = null;
    @state() private accessor _busy: string | null = null;
    // What the last rename or removal did, said in a live region: the control that was pressed is gone.
    @state() private accessor _status: string | null = null;
    @query('input[data-action="draft"]') private accessor _draftField!: HTMLInputElement | null;
    @query('[data-focus]') private accessor _focusTarget!: HTMLElement | null;

    // Where focus goes after the next render, by `action:credentialId` or `list`. The control that was
    // pressed leaves the page with it, and focus would otherwise fall back to the top of the document.
    // Not state: it is set just before the change that renders, and read once, in updated().
    private _focus: string | null = null;

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override connectedCallback(): void
    {
        super.connectedCallback();
        document.addEventListener('authstack-passkey-added', this.handleAdded);
        void this.load();
    }

    override disconnectedCallback(): void
    {
        super.disconnectedCallback();
        document.removeEventListener('authstack-passkey-added', this.handleAdded);
    }

    // An arrow function: it is the listener, so it must keep `this` and be the same function to remove.
    private readonly handleAdded = (): void =>
    {
        void this.load();
    };

    // After the render that shows the name field, so renaming starts with the cursor in it. Not at
    // render time: the field isn't in the page yet.
    protected override updated(changed: PropertyValues): void
    {
        if (changed.has('_renaming') && this._renaming !== null)
        {
            this._draftField?.focus();
            this._draftField?.select();
        }

        if (this._focus !== null)
        {
            this._focusTarget?.focus();
            this._focus = null;
        }
    }

    private async load(): Promise<void>
    {
        // The page's silent refresh decides whether there is a session at all.
        await authManager.ready;
        try
        {
            this._devices = await authManager.listPasskeys();
            this._error = null;
        }
        catch (err)
        {
            this._error = passkeyFailureMessage(err);
        }
    }

    // One listener each on the list, not a closure per button: a button names its action in
    // data-action, and its row names the passkey in data-credential-id.
    private handleClick(e: Event): void
    {
        const button = (e.target as Element).closest<HTMLButtonElement>('button[data-action]');
        const device = this.deviceOf(button);
        if (!button || !device) return;

        switch (button.dataset.action)
        {
            case 'rename':  this.startRename(device); break;
            case 'save':    void this.saveRename(device); break;
            case 'cancel':  this.endRename(device); break;
            case 'remove':  this.startRemove(device); break;
            case 'confirm': void this.confirmRemove(device); break;
            case 'keep':    this.endRemove(device); break;
        }
    }

    private handleKeydown(e: KeyboardEvent): void
    {
        const input = (e.target as Element).closest<HTMLInputElement>('input[data-action="draft"]');
        const device = this.deviceOf(input);
        if (!input || !device) return;

        if (e.key === 'Escape') this.endRename(device);
        else if (e.key === 'Enter') void this.saveRename(device);
    }

    private handleInput(e: Event): void
    {
        const input = (e.target as Element).closest<HTMLInputElement>('input[data-action="draft"]');
        if (input) this._draft = input.value;
    }

    private deviceOf(control: Element | null): PasskeyDevice | undefined
    {
        const id = control?.closest<HTMLElement>('[data-credential-id]')?.dataset.credentialId;
        return this._devices?.find(d => d.credentialId === id);
    }

    private startRename(device: PasskeyDevice): void
    {
        this._confirming = null;
        this._renaming = device.credentialId;
        this._draft = device.name;
        this._error = null;
        this._status = null;
    }

    // Back to the row's own buttons, with focus on the one that started it.
    private endRename(device: PasskeyDevice): void
    {
        this._focus = `rename:${device.credentialId}`;
        this._renaming = null;
    }

    private endRemove(device: PasskeyDevice): void
    {
        this._focus = `remove:${device.credentialId}`;
        this._confirming = null;
    }

    private async saveRename(device: PasskeyDevice): Promise<void>
    {
        const name = this._draft.trim();
        if (!name || name.length > MAX_NAME_LENGTH)
        {
            this._error = passkeyFailureMessage(new PasskeyError('invalid_name', ''));
            return;
        }

        this._busy = device.credentialId;
        this._error = null;
        try
        {
            const renamed = await authManager.renamePasskey(device.credentialId, name);
            this._devices = this._devices?.map(d => d.credentialId === renamed.credentialId ? renamed : d) ?? null;
            this._status = message('device_manager.renamed', { name: AuthStackDeviceManager.label(renamed) });
            this.endRename(device);
        }
        catch (err)
        {
            await this.handleFailure(err);
        }
        finally
        {
            this._busy = null;
        }
    }

    private startRemove(device: PasskeyDevice): void
    {
        this._renaming = null;
        // On "Keep", not "Remove": the safe answer is the one a stray Enter gives.
        this._focus = `keep:${device.credentialId}`;
        this._confirming = device.credentialId;
        this._error = null;
        this._status = null;
    }

    private async confirmRemove(device: PasskeyDevice): Promise<void>
    {
        this._busy = device.credentialId;
        this._error = null;
        try
        {
            await authManager.removePasskey(device.credentialId);
            this._devices = this._devices?.filter(d => d.credentialId !== device.credentialId) ?? null;
            this._status = message('device_manager.removed', { name: AuthStackDeviceManager.label(device) });
            this._focus = 'list';
            this._confirming = null;
            this.dispatchEvent(new CustomEvent('authstack-passkey-removed', {
                bubbles:  true,
                composed: true,
                detail:   device.credentialId,
            }));
        }
        catch (err)
        {
            await this.handleFailure(err);
        }
        finally
        {
            this._busy = null;
        }
    }

    // A passkey that is already gone (removed on another device) leaves a stale row: reload.
    private async handleFailure(err: unknown): Promise<void>
    {
        this._error = passkeyFailureMessage(err);
        if (err instanceof PasskeyError && err.code === 'passkey_not_found')
        {
            this._focus = 'list';
            this._renaming = null;
            this._confirming = null;
            await this.load();
            this._error = passkeyFailureMessage(err);
        }
    }

    private static label(device: PasskeyDevice): string
    {
        return device.name || message('device_manager.default_name');
    }

    private static date(iso: string): string
    {
        const date = new Date(iso);
        return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString(undefined, { dateStyle: 'medium' });
    }

    private renderRename(device: PasskeyDevice)
    {
        const busy = this._busy === device.credentialId;
        return html`
            <div class="authstack-device-manager__edit">
                <input
                    class="authstack-passkey__input authstack-device-manager__input"
                    type="text"
                    data-action="draft"
                    maxlength=${MAX_NAME_LENGTH}
                    aria-label=${message('device_manager.name_label')}
                    placeholder=${message('device_manager.name_placeholder')}
                    .value=${this._draft}
                    ?disabled=${busy}>
                <button class="authstack-device-manager__btn authstack-device-manager__btn--primary" type="button"
                    data-action="save" ?disabled=${busy}>${message('device_manager.save')}</button>
                <button class="authstack-device-manager__btn" type="button"
                    data-action="cancel" ?disabled=${busy}>${message('device_manager.cancel')}</button>
            </div>
        `;
    }

    private renderConfirm(device: PasskeyDevice)
    {
        const busy = this._busy === device.credentialId;
        return html`
            <div class="authstack-device-manager__confirm" role="group" aria-label=${message('device_manager.confirm_label')}>
                <span class="authstack-device-manager__warning">
                    ${message('device_manager.confirm_warning')}
                </span>
                <button class="authstack-device-manager__btn authstack-device-manager__btn--danger" type="button"
                    data-action="confirm" ?disabled=${busy}>${message('device_manager.remove')}</button>
                <button class="authstack-device-manager__btn" type="button"
                    data-action="keep" ?data-focus=${this._focus === `keep:${device.credentialId}`} ?disabled=${busy}>${message('device_manager.keep')}</button>
            </div>
        `;
    }

    private renderActions(device: PasskeyDevice)
    {
        const name = AuthStackDeviceManager.label(device);
        return html`
            <div class="authstack-device-manager__actions">
                <button class="authstack-device-manager__btn" type="button"
                    data-action="rename" ?data-focus=${this._focus === `rename:${device.credentialId}`}
                    aria-label=${message('device_manager.rename_label', { name })}>${message('device_manager.rename')}</button>
                <button class="authstack-device-manager__btn" type="button"
                    data-action="remove" ?data-focus=${this._focus === `remove:${device.credentialId}`}
                    aria-label=${message('device_manager.remove_label', { name })}>${message('device_manager.remove')}</button>
            </div>
        `;
    }

    private renderDevice(device: PasskeyDevice)
    {
        return html`
            <li class="authstack-device-manager__item" data-credential-id=${device.credentialId}>
                <div class="authstack-device-manager__info">
                    <span class="authstack-device-manager__name">${AuthStackDeviceManager.label(device)}</span>
                    <span class="authstack-device-manager__meta">
                        ${message('device_manager.meta', {
                            added:    AuthStackDeviceManager.date(device.createdAt),
                            lastUsed: AuthStackDeviceManager.date(device.lastUsedAt),
                        })}
                    </span>
                </div>
                ${this._renaming === device.credentialId
                    ? this.renderRename(device)
                    : this._confirming === device.credentialId
                        ? this.renderConfirm(device)
                        : this.renderActions(device)
                }
            </li>
        `;
    }

    override render()
    {
        const devices = this._devices;
        return html`
            ${this._error ? html`<div class="authstack-passkey__error" role="alert">${this._error}</div>` : nothing}
            <div class="authstack-device-manager__status" role="status">${this._status ?? nothing}</div>
            ${devices === null
                ? this._error ? nothing : html`<p class="authstack-device-manager__loading" role="status">${message('device_manager.loading')}</p>`
                : devices.length === 0
                    ? html`<p class="authstack-device-manager__empty" tabindex="-1" ?data-focus=${this._focus === 'list'}>${message('device_manager.empty')}</p>`
                    : html`
                        <ul class="authstack-device-manager__list" aria-label=${message('device_manager.list_label')} tabindex="-1"
                            ?data-focus=${this._focus === 'list'}
                            @click=${this.handleClick} @keydown=${this.handleKeydown} @input=${this.handleInput}>
                            ${repeat(devices, d => d.credentialId, d => this.renderDevice(d))}
                        </ul>
                    `
            }
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'authstack-device-manager': AuthStackDeviceManager;
    }
}
