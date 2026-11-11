import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { adminApi } from './admin-api.js';
import { adminHref, adminLinkClick } from './admin-router.js';

interface IdentityRow
{
    provider:    string;
    firstSeenAt: string;
    lastSeenAt:  string;
}

interface SessionRow
{
    fingerprint: string;
    provider:    string;
    loginAt:     string;
    expiresAt:   string;
}

interface AuditRow
{
    actorId:   string;
    action:    string;
    detail:    string | null;
    createdAt: string;
}

interface UserDetailResponse
{
    userId:      string;
    email:       string;
    name:        string;
    createdAt:   string;
    lastLoginAt: string;
    lockedAt:    string | null;
    lockedBy:    string | null;
    lockReason:  string | null;
    identities:  IdentityRow[];
    sessions:    SessionRow[];
    auditHistory: AuditRow[];
}

const ACTION_LABELS: Record<string, string> = {
    lock: 'Locked',
    unlock: 'Unlocked',
    sign_out_everywhere: 'Signed out everywhere',
    revoke_session: 'Revoked a session',
};

@customElement('admin-user-detail-page')
export class AdminUserDetailPage extends LitElement
{
    @property({ type: String }) accessor userId = '';

    @state() private accessor _user: UserDetailResponse | null = null;
    @state() private accessor _loading = true;
    @state() private accessor _error: string | null = null;
    @state() private accessor _notFound = false;
    @state() private accessor _working = false;

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    // The next user's page starts empty: the previous user's data and actions must not show, and
    // none of it be acted on, while the next one loads.
    override willUpdate(changed: Map<string, unknown>): void
    {
        if (changed.has('userId')) this._user = null;
    }

    // The only place a load starts from: the first render has `userId` among its changes, so a load
    // in connectedCallback as well would ask for the same user twice.
    override updated(changed: Map<string, unknown>): void
    {
        if (changed.has('userId')) void this._load();
    }

    private async _load(): Promise<void>
    {
        const userId = this.userId;
        if (!userId) return;
        this._loading = true;
        this._error = null;
        this._notFound = false;

        const result = await adminApi.getJson<UserDetailResponse>(`/admin/api/users/${encodeURIComponent(userId)}`);
        // The page moved on to another user while this answer was on its way.
        if (userId !== this.userId) return;
        this._loading = false;

        if (!result.ok)
        {
            if (result.status === 404) this._notFound = true;
            else this._error = `Could not load this user (${result.status}).`;
            return;
        }

        this._user = result.data;
    }

    private async _onLock(): Promise<void>
    {
        if (this._working) return;
        const reason = window.prompt('Reason (optional, shown to admins only):');
        // Cancel is a refusal to lock, not an empty reason: only OK goes ahead.
        if (reason === null) return;

        this._working = true;
        const result = await adminApi.postJson(`/admin/api/users/${encodeURIComponent(this.userId)}/lock`, { reason });
        this._working = false;

        if (result.ok) { void this._load(); return; }
        this._error = result.status === 400
            ? "You can't lock your own account."
            : `Could not lock this user (${result.status}).`;
    }

    private async _onUnlock(): Promise<void>
    {
        if (this._working) return;
        this._working = true;
        const result = await adminApi.postJson(`/admin/api/users/${encodeURIComponent(this.userId)}/unlock`);
        this._working = false;

        if (result.ok) { void this._load(); return; }
        this._error = `Could not unlock this user (${result.status}).`;
    }

    private async _onSignOutEverywhere(): Promise<void>
    {
        if (this._working) return;
        if (!window.confirm(`Sign ${this._user?.email ?? 'this user'} out of every session? They will have to sign in again.`)) return;

        this._working = true;
        const result = await adminApi.postJson(
            `/admin/api/users/${encodeURIComponent(this.userId)}/sessions/sign-out-everywhere`);
        this._working = false;

        if (result.ok) { void this._load(); return; }
        this._error = `Could not sign this user out (${result.status}).`;
    }

    private async _onRevokeSession(fingerprint: string): Promise<void>
    {
        if (this._working) return;
        if (!window.confirm(`Revoke session ${fingerprint}? Whoever is using it will be signed out.`)) return;

        this._working = true;
        const result = await adminApi.deleteJson(
            `/admin/api/users/${encodeURIComponent(this.userId)}/sessions/${fingerprint}`);
        this._working = false;

        if (result.ok) { void this._load(); return; }
        this._error = `Could not revoke this session (${result.status}).`;
    }

    private static _formatDate(iso: string): string
    {
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
    }

    private _backToUsers(e: MouseEvent): void
    {
        adminLinkClick(e, '/users');
    }

    override render()
    {
        return html`
            <a href=${adminHref('/users')} @click=${this._backToUsers}>&larr; Users</a>

            ${this._loading ? html`<p>Loading…</p>` : nothing}
            ${this._notFound ? html`<p>No such user.</p>` : nothing}
            ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}

            ${this._user ? html`
                <h1>${this._user.name || this._user.email}</h1>
                <dl class="admin-profile">
                    <dt>Email</dt><dd>${this._user.email}</dd>
                    <dt>Created</dt><dd>${AdminUserDetailPage._formatDate(this._user.createdAt)}</dd>
                    <dt>Last sign-in</dt><dd>${AdminUserDetailPage._formatDate(this._user.lastLoginAt)}</dd>
                    <dt>Status</dt>
                    <dd>
                        ${this._user.lockedAt
                            ? html`Locked ${AdminUserDetailPage._formatDate(this._user.lockedAt)}${
                                this._user.lockReason ? html` — ${this._user.lockReason}` : nothing}`
                            : 'Active'}
                    </dd>
                </dl>

                <div class="rl-row rl-gap-s">
                    ${this._user.lockedAt
                        ? html`<button class="admin-btn" ?disabled=${this._working} @click=${this._onUnlock}>Unlock</button>`
                        : html`<button class="admin-btn admin-btn--danger" ?disabled=${this._working} @click=${this._onLock}>Lock account</button>`}
                    <button class="admin-btn admin-btn--danger" ?disabled=${this._working} @click=${this._onSignOutEverywhere}>Sign out everywhere</button>
                </div>

                <h2>Provider identities</h2>
                ${this._user.identities.length === 0 ? html`<p>None — signed in by magic link only.</p>` : html`
                    <table class="admin-table">
                        <thead><tr><th>Provider</th><th>First seen</th><th>Last seen</th></tr></thead>
                        <tbody>
                            ${this._user.identities.map(i => html`
                                <tr>
                                    <td>${i.provider}</td>
                                    <td>${AdminUserDetailPage._formatDate(i.firstSeenAt)}</td>
                                    <td>${AdminUserDetailPage._formatDate(i.lastSeenAt)}</td>
                                </tr>
                            `)}
                        </tbody>
                    </table>
                `}

                <h2>Active sessions</h2>
                ${this._user.sessions.length === 0 ? html`<p>No active sessions.</p>` : html`
                    <table class="admin-table">
                        <thead><tr><th>Session</th><th>Signed in via</th><th>Signed in at</th><th>Expires</th><th></th></tr></thead>
                        <tbody>
                            ${this._user.sessions.map(s => html`
                                <tr>
                                    <td><code>${s.fingerprint}</code></td>
                                    <td>${s.provider}</td>
                                    <td>${AdminUserDetailPage._formatDate(s.loginAt)}</td>
                                    <td>${AdminUserDetailPage._formatDate(s.expiresAt)}</td>
                                    <td>
                                        <button
                                            class="admin-btn admin-btn--danger"
                                            ?disabled=${this._working}
                                            @click=${() => this._onRevokeSession(s.fingerprint)}>
                                            Revoke
                                        </button>
                                    </td>
                                </tr>
                            `)}
                        </tbody>
                    </table>
                `}

                <h2>Admin activity</h2>
                ${this._user.auditHistory.length === 0 ? html`<p>No admin actions recorded for this user.</p>` : html`
                    <table class="admin-table">
                        <thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Detail</th></tr></thead>
                        <tbody>
                            ${this._user.auditHistory.map(a => html`
                                <tr>
                                    <td>${AdminUserDetailPage._formatDate(a.createdAt)}</td>
                                    <td>${a.actorId}</td>
                                    <td>${ACTION_LABELS[a.action] ?? a.action}</td>
                                    <td>${a.action === 'revoke_session' && a.detail
                                        ? html`<code>${a.detail}</code>`
                                        : (a.detail ?? '—')}</td>
                                </tr>
                            `)}
                        </tbody>
                    </table>
                `}
            ` : nothing}
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'admin-user-detail-page': AdminUserDetailPage;
    }
}
