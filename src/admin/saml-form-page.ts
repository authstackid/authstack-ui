import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { adminApi, type AdminRefusal } from './admin-api.js';
import { adminHref, adminLinkClick, adminNavigate } from './admin-router.js';
import { samlPath, type SamlListResponse } from './saml-list-page.js';
import type { SamlPageResponse, StoredSamlProvider } from './saml-page.js';

/** What the form holds, as typed. */
interface Fields
{
    id:                           string;
    name:                         string;
    enabled:                      boolean;
    idpSource:                    'metadata' | 'manual';
    metadataUrl:                  string;
    idpEntityId:                  string;
    ssoUrl:                       string;
    idpCertificate:               string;
    emailDomains:                 string;
    nameIdFormat:                 'emailAddress' | 'persistent';
    signRequests:                 boolean;
    forceAuthn:                   boolean;
    metadataRefreshIntervalHours: string;
    httpTimeoutSeconds:           string;
}

type TextField = 'id' | 'name' | 'metadataUrl' | 'idpEntityId' | 'ssoUrl' | 'idpCertificate' | 'emailDomains'
    | 'metadataRefreshIntervalHours' | 'httpTimeoutSeconds';

/** The values to give the IdP, as the backend gives them: with `{id}` where a new provider's id goes. */
interface GiveToIdp
{
    spEntityId:   string | null;
    callbackUrls: string[];
    metadataUrls: string[];
}

const EMPTY: Fields = {
    id: '',
    name: '',
    enabled: true,
    idpSource: 'metadata',
    metadataUrl: '',
    idpEntityId: '',
    ssoUrl: '',
    idpCertificate: '',
    emailDomains: '',
    nameIdFormat: 'emailAddress',
    signRequests: false,
    forceAuthn: false,
    metadataRefreshIntervalHours: '12',
    httpTimeoutSeconds: '60',
};

/** The form's fields from a stored provider, for an edit. */
function fieldsOf(stored: StoredSamlProvider): Fields
{
    return {
        id: stored.id,
        name: stored.name,
        enabled: stored.enabled,
        idpSource: stored.metadataUrl ? 'metadata' : 'manual',
        metadataUrl: stored.metadataUrl ?? '',
        idpEntityId: stored.idpEntityId ?? '',
        ssoUrl: stored.ssoUrl ?? '',
        idpCertificate: stored.idpCertificate ?? '',
        emailDomains: stored.emailDomains.join(', '),
        nameIdFormat: stored.nameIdFormat === 'persistent' ? 'persistent' : 'emailAddress',
        signRequests: stored.signRequests,
        forceAuthn: stored.forceAuthn,
        metadataRefreshIntervalHours: String(stored.metadataRefreshIntervalHours),
        httpTimeoutSeconds: String(stored.httpTimeoutSeconds),
    };
}

/** The fields of the Advanced section, which opens when one of them is refused. */
const ADVANCED: readonly string[] = ['metadataRefreshIntervalHours', 'httpTimeoutSeconds'];

/**
 * A number field as the backend reads it: null when empty, which takes its default. Text that isn't
 * the number the field takes is undefined, for the form to refuse: sent, `NaN` would go as `null` and
 * the backend would save its default in place of what was typed.
 */
function numberOf(value: string, whole: boolean): number | null | undefined
{
    const trimmed = value.trim();
    if (trimmed === '') return null;
    const number = Number(trimmed);
    return Number.isFinite(number) && (!whole || Number.isInteger(number)) ? number : undefined;
}

/**
 * Adds a SAML provider, or edits one added here. The values to give the IdP come first, so the admin sets
 * up both sides in one sitting: for a new provider, they follow the id as it is typed. The backend checks
 * a save in full, fetching the IdP's metadata, and each refusal shows by the field it names.
 */
@customElement('admin-saml-form-page')
export class AdminSamlFormPage extends LitElement
{
    /** The provider to edit; empty to add one. */
    @property({ type: String }) accessor providerId = '';

    @state() private accessor _fields: Fields = { ...EMPTY };
    @state() private accessor _version: number | null = null;
    @state() private accessor _giveToIdp: GiveToIdp | null = null;
    @state() private accessor _canSignRequests = false;
    @state() private accessor _loadError: string | null = null;
    @state() private accessor _fromSettings = false;
    @state() private accessor _saving = false;
    @state() private accessor _errors: string[] = [];
    @state() private accessor _fieldErrors: Record<string, string[]> = {};

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    private get _isEdit(): boolean
    {
        return this.providerId !== '';
    }

    override updated(changed: Map<string, unknown>): void
    {
        if (changed.has('providerId')) void this._load();
    }

    private async _load(): Promise<void>
    {
        this._loadError = null;
        this._errors = [];
        this._fieldErrors = {};

        if (!this._isEdit)
        {
            this._fields = { ...EMPTY };
            const result = await adminApi.getJson<SamlListResponse>('/admin/api/saml/providers');
            if (!result.ok)
            {
                this._loadError = `Could not load the SAML settings (${result.status}).`;
                return;
            }
            if (!result.data.canAdd)
            {
                this._loadError = result.data.cannotAddReason;
                return;
            }
            this._giveToIdp = result.data.giveToIdp;
            this._canSignRequests = result.data.canSignRequests;
            return;
        }

        const providerId = this.providerId;
        const result = await adminApi.getJson<SamlPageResponse>(`/admin/api/saml/providers/${encodeURIComponent(providerId)}`);
        if (providerId !== this.providerId) return;
        if (!result.ok)
        {
            this._loadError = result.status === 404 ? 'No SAML provider with this id.' : `Could not load this provider (${result.status}).`;
            return;
        }
        if (!result.data.stored)
        {
            this._fromSettings = true;
            return;
        }
        this._fields = fieldsOf(result.data.stored);
        this._version = result.data.stored.version;
        this._giveToIdp = result.data.giveToIdp;
        this._canSignRequests = result.data.canSignRequests;
    }

    private _set<K extends keyof Fields>(field: K, value: Fields[K]): void
    {
        this._fields = { ...this._fields, [field]: value };
    }

    private _onText(e: InputEvent): void
    {
        const input = e.target as HTMLInputElement | HTMLTextAreaElement;
        this._set(input.name as TextField, input.value);
    }

    private _onCheck(e: Event): void
    {
        const input = e.target as HTMLInputElement;
        this._set(input.name as 'enabled' | 'signRequests' | 'forceAuthn', input.checked);
    }

    private _onSource(e: Event): void
    {
        this._set('idpSource', (e.target as HTMLInputElement).value as Fields['idpSource']);
    }

    private _onNameIdFormat(e: Event): void
    {
        this._set('nameIdFormat', (e.target as HTMLSelectElement).value as Fields['nameIdFormat']);
    }

    private async _onSubmit(e: SubmitEvent): Promise<void>
    {
        e.preventDefault();
        if (this._saving) return;

        const f = this._fields;
        const hours = numberOf(f.metadataRefreshIntervalHours, false);
        const seconds = numberOf(f.httpTimeoutSeconds, true);
        const typos: Record<string, string[]> = {};
        if (hours === undefined)
            typos.metadataRefreshIntervalHours = ['Metadata refresh interval must be a number of hours, such as 12.'];
        if (seconds === undefined)
            typos.httpTimeoutSeconds = ['HTTP timeout must be a whole number of seconds, such as 60.'];
        if (Object.keys(typos).length > 0)
        {
            this._fieldErrors = typos;
            this._errors = [`${Object.keys(typos).length === 1 ? 'One field needs' : `${Object.keys(typos).length} fields need`} a change.`];
            return;
        }

        const fromMetadata = f.idpSource === 'metadata';
        const body = {
            id: this._isEdit ? undefined : f.id.trim(),
            name: f.name,
            enabled: f.enabled,
            metadataUrl: fromMetadata ? f.metadataUrl : null,
            idpEntityId: fromMetadata ? null : f.idpEntityId,
            ssoUrl: fromMetadata ? null : f.ssoUrl,
            idpCertificate: fromMetadata ? null : f.idpCertificate,
            emailDomains: f.emailDomains.split(/[\s,;]+/).filter(Boolean),
            nameIdFormat: f.nameIdFormat,
            signRequests: f.signRequests,
            forceAuthn: f.forceAuthn,
            metadataRefreshIntervalHours: hours,
            httpTimeoutSeconds: seconds,
            version: this._version ?? undefined,
        };

        this._saving = true;
        this._errors = [];
        this._fieldErrors = {};
        const result = this._isEdit
            ? await adminApi.sendJson<StoredSamlProvider>('PUT', `/admin/api/saml/providers/${encodeURIComponent(this.providerId)}`, body)
            : await adminApi.sendJson<StoredSamlProvider>('POST', '/admin/api/saml/providers', body);
        this._saving = false;

        if (result.ok)
        {
            adminNavigate(samlPath(result.data.id));
            return;
        }
        this._showRefusal(result.status, result.refusal);
    }

    /** Each refusal by the field it names; one that names none, or a field this form has no place for, at the top. */
    private _showRefusal(status: number, refusal: AdminRefusal | null): void
    {
        if (!refusal)
        {
            this._errors = [`Could not save this provider (${status}).`];
            return;
        }

        const byField: Record<string, string[]> = {};
        const general: string[] = [];
        for (const error of refusal.errors ?? [{ field: null, message: refusal.message }])
        {
            // "Set the metadata URL or the three" names the metadata URL; with the three shown, it goes by the first.
            const field = error.field === 'metadataUrl' && this._fields.idpSource === 'manual' ? 'idpEntityId' : error.field;
            if (field && this._hasField(field)) (byField[field] ??= []).push(error.message);
            else general.push(error.message);
        }
        this._fieldErrors = byField;
        // The top of the form says what to fix, so the refusals by a field are counted there too.
        const shown = Object.values(byField).flat().length;
        this._errors = [...general, ...(shown > 0 ? [`${shown === 1 ? 'One field needs' : `${shown} fields need`} a change.`] : [])];
    }

    private _hasField(field: string): boolean
    {
        if (field === 'id') return !this._isEdit;
        return field in EMPTY;
    }

    private _onCancel(e: MouseEvent): void
    {
        adminLinkClick(e, this._isEdit ? samlPath(this.providerId) : '/saml');
    }

    override render()
    {
        const back = this._isEdit ? samlPath(this.providerId) : '/saml';
        return html`
            <a href=${adminHref(back)} @click=${this._onCancel}>&larr; ${this._isEdit ? this.providerId : 'SAML'}</a>
            <h1>${this._isEdit ? `Edit ${this._fields.name || this.providerId}` : 'Add a SAML provider'}</h1>
            ${this._loadError ? html`<p role="alert">${this._loadError}</p>` : nothing}
            ${this._fromSettings ? html`<p>This provider is in the app's settings, and is changed there.</p>` : nothing}
            ${this._giveToIdp && !this._loadError && !this._fromSettings ? this._form(this._giveToIdp) : nothing}
        `;
    }

    private _form(give: GiveToIdp)
    {
        const f = this._fields;
        // For a new provider the URLs follow the id as it is typed.
        const id = this._isEdit ? this.providerId : f.id.trim();
        const withId = (url: string) => url.replace(/\{id\}/g, id || '{id}');

        return html`
            <section class="rl-column rl-gap-s">
                <h2>1. Give these to the IdP</h2>
                <p class="rl-color-text-muted">
                    Set up the app at the IdP with these values${this._isEdit ? '' : ', which follow the id you choose below'}.
                    The IdP can also import them from the SP metadata URL, once the provider is saved.
                </p>
                <dl class="admin-profile">
                    <dt>Entity ID</dt><dd><code>${give.spEntityId}</code></dd>
                    <dt>Callback URL</dt><dd>${give.callbackUrls.map(url => html`<div><code>${withId(url)}</code></div>`)}</dd>
                    <dt>SP metadata</dt><dd>${give.metadataUrls.map(url => html`<div><code>${withId(url)}</code></div>`)}</dd>
                </dl>
            </section>

            <form class="admin-form rl-column rl-gap-m rl-width-m" novalidate @submit=${this._onSubmit}>
                <h2>2. The provider</h2>
                ${this._errors.length > 0 ? html`
                    <div class="admin-form__errors" role="alert">
                        ${this._errors.map(error => html`<p>${error}</p>`)}
                    </div>
                ` : nothing}

                ${this._isEdit ? nothing : this._text('id', 'Id', 'Lower-case letters, digits and hyphens, such as acme. It is part of the URLs above and never changes.')}
                ${this._text('name', 'Name', 'The name this list shows, such as the customer\'s.')}

                <fieldset class="admin-fieldset rl-column rl-gap-s">
                    <legend>The IdP</legend>
                    <label class="rl-row rl-gap-s rl-align-center">
                        <input type="radio" name="idpSource" value="metadata" .checked=${f.idpSource === 'metadata'} @change=${this._onSource}>
                        From its metadata URL
                    </label>
                    <label class="rl-row rl-gap-s rl-align-center">
                        <input type="radio" name="idpSource" value="manual" .checked=${f.idpSource === 'manual'} @change=${this._onSource}>
                        Typed in, for an IdP without a metadata URL
                    </label>
                    ${f.idpSource === 'metadata'
                        ? this._text('metadataUrl', 'Metadata URL', 'The URL the IdP gives for its SAML metadata. It is fetched when you save.')
                        : html`
                            ${this._text('idpEntityId', 'IdP entity ID', 'The IdP\'s issuer.')}
                            ${this._text('ssoUrl', 'IdP sign-in URL', 'Where the IdP takes sign-in requests (HTTP-Redirect binding).')}
                            ${this._text('idpCertificate', 'IdP certificate', 'The IdP\'s signing certificate, PEM or the base64 the IdP shows.', true)}
                        `}
                </fieldset>

                ${this._text('emailDomains', 'Email domains', 'The address domains this IdP signs in, separated by commas, such as acme.com. People type their address to sign in, and its domain picks the provider, so a domain belongs to one provider.')}

                ${this._field('nameIdFormat', 'NameID format', html`
                    <select id="saml-form-nameIdFormat" class="admin-select" .value=${f.nameIdFormat} @change=${this._onNameIdFormat}
                        aria-describedby=${this._describedBy('nameIdFormat')}>
                        <option value="emailAddress" ?selected=${f.nameIdFormat === 'emailAddress'}>Email address</option>
                        <option value="persistent" ?selected=${f.nameIdFormat === 'persistent'}>Persistent, with the address in an attribute</option>
                    </select>
                `, 'How the IdP names the person. Most send their email address.')}

                ${this._check('signRequests', 'Sign requests', this._canSignRequests
                    ? 'Signs each sign-in request with the app\'s certificate. Only if the IdP asks for it.'
                    : 'The app has no signing certificate and key in its settings (AuthStack:Saml), so it can\'t sign requests.',
                    !this._canSignRequests && !f.signRequests)}
                ${this._check('forceAuthn', 'Ask the IdP to sign in again', 'Even when the person has a session there.')}
                ${this._check('enabled', 'On', 'People may sign in with it. Off, it refuses sign-in and isn\'t found by its domain.')}

                <details ?open=${ADVANCED.some(field => this._fieldErrors[field])}>
                    <summary>Advanced</summary>
                    <div class="rl-column rl-gap-m">
                        ${this._text('metadataRefreshIntervalHours', 'Metadata refresh interval, in hours', 'How long the IdP\'s metadata is kept before it is fetched again.')}
                        ${this._text('httpTimeoutSeconds', 'HTTP timeout, in seconds', 'How long a request to the IdP may take.')}
                    </div>
                </details>

                <div class="rl-row rl-gap-m rl-align-center">
                    <button type="submit" class="admin-btn admin-btn--primary" ?disabled=${this._saving}>
                        ${this._saving ? 'Saving…' : this._isEdit ? 'Save changes' : 'Add provider'}
                    </button>
                    <a href=${adminHref(this._isEdit ? samlPath(this.providerId) : '/saml')} @click=${this._onCancel}>Cancel</a>
                </div>
            </form>
        `;
    }

    private _describedBy(field: string): string
    {
        return `saml-form-${field}-hint${this._fieldErrors[field] ? ` saml-form-${field}-error` : ''}`;
    }

    private _field(field: string, label: string, control: unknown, hint?: string)
    {
        const errors = this._fieldErrors[field];
        return html`
            <div class="admin-field rl-column rl-gap-xs">
                <label for=${`saml-form-${field}`}>${label}</label>
                ${control}
                ${hint ? html`<p class="admin-field__hint" id=${`saml-form-${field}-hint`}>${hint}</p>` : nothing}
                ${errors ? html`
                    <div class="admin-field__error" id=${`saml-form-${field}-error`}>
                        ${errors.map(error => html`<p>${error}</p>`)}
                    </div>
                ` : nothing}
            </div>
        `;
    }

    private _text(field: TextField, label: string, hint: string, multiline = false)
    {
        const value = this._fields[field];
        const invalid = this._fieldErrors[field] ? 'true' : 'false';
        const control = multiline
            ? html`<textarea id=${`saml-form-${field}`} name=${field} class="admin-input" rows="6" .value=${value}
                    aria-invalid=${invalid} aria-describedby=${this._describedBy(field)} @input=${this._onText}></textarea>`
            : html`<input id=${`saml-form-${field}`} name=${field} class="admin-input" type="text" .value=${value}
                    aria-invalid=${invalid} aria-describedby=${this._describedBy(field)} @input=${this._onText}>`;
        return this._field(field, label, control, hint);
    }

    private _check(field: 'enabled' | 'signRequests' | 'forceAuthn', label: string, hint: string, disabled = false)
    {
        const errors = this._fieldErrors[field];
        return html`
            <div class="admin-field rl-column rl-gap-xs">
                <label class="rl-row rl-gap-s rl-align-center">
                    <input type="checkbox" id=${`saml-form-${field}`} name=${field} .checked=${this._fields[field]} ?disabled=${disabled}
                        aria-describedby=${this._describedBy(field)} @change=${this._onCheck}>
                    ${label}
                </label>
                <p class="admin-field__hint" id=${`saml-form-${field}-hint`}>${hint}</p>
                ${errors ? html`
                    <div class="admin-field__error" id=${`saml-form-${field}-error`}>
                        ${errors.map(error => html`<p>${error}</p>`)}
                    </div>
                ` : nothing}
            </div>
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'admin-saml-form-page': AdminSamlFormPage;
    }
}
