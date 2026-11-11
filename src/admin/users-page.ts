import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { adminApi } from './admin-api.js';
import { adminHref, adminLinkClick, adminNavigate } from './admin-router.js';

interface UserRow
{
    userId:      string;
    email:       string;
    name:        string;
    createdAt:   string;
    lastLoginAt: string;
    lockedAt:    string | null;
}

interface UsersPageResponse
{
    users:      UserRow[];
    nextCursor: string | null;
}

@customElement('admin-users-page')
export class AdminUsersPage extends LitElement
{
    @state() private accessor _rows: UserRow[] = [];
    @state() private accessor _loading = true;
    @state() private accessor _error: string | null = null;
    @state() private accessor _searchInput = '';
    // Non-null while showing a search result rather than a paginated listing — Next/Previous are
    // meaningless against an exact-match result, which is always a single page.
    @state() private accessor _activeSearch: string | null = null;
    @state() private accessor _nextCursor: string | null = null;
    @state() private accessor _pageIndex = 0;

    // Cursors used to reach each page so far, so "Previous" can go back through a cursor that
    // only ever points forward — index 0 is always the first page's null cursor.
    private _cursorHistory: (string | null)[] = [null];

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override connectedCallback(): void
    {
        super.connectedCallback();
        void this._load(null);
    }

    private async _load(cursor: string | null, search?: string): Promise<void>
    {
        this._loading = true;
        this._error = null;

        const params = new URLSearchParams();
        if (search)
        {
            if (search.includes('@')) params.set('email', search);
            else params.set('userId', search);
        }
        else if (cursor)
        {
            params.set('cursor', cursor);
        }
        const qs = params.toString();

        const result = await adminApi.getJson<UsersPageResponse>(`/admin/api/users${qs ? `?${qs}` : ''}`);
        this._loading = false;

        if (!result.ok)
        {
            this._error = `Could not load users (${result.status}).`;
            return;
        }

        this._rows = result.data.users;
        this._nextCursor = search ? null : result.data.nextCursor;
    }

    private _next(): void
    {
        if (this._nextCursor === null) return;
        this._cursorHistory.push(this._nextCursor);
        this._pageIndex++;
        void this._load(this._nextCursor);
    }

    private _previous(): void
    {
        if (this._pageIndex === 0) return;
        this._pageIndex--;
        void this._load(this._cursorHistory[this._pageIndex]);
    }

    private _onSearchSubmit(e: Event): void
    {
        e.preventDefault();
        const term = this._searchInput.trim();
        if (!term) return;
        this._activeSearch = term;
        this._pageIndex = 0;
        this._cursorHistory = [null];
        void this._load(null, term);
    }

    private _clearSearch(): void
    {
        this._searchInput = '';
        this._activeSearch = null;
        this._pageIndex = 0;
        this._cursorHistory = [null];
        void this._load(null);
    }

    private static _userPath(userId: string): string
    {
        return `/users/${encodeURIComponent(userId)}`;
    }

    // A click anywhere on the row opens the user, for a mouse. The email link inside it is what a
    // keyboard or a screen reader reaches, and it handles its own click, so the row leaves that one alone.
    private _onRowClick(e: MouseEvent): void
    {
        if ((e.target as Element).closest('a')) return;
        adminNavigate(AdminUsersPage._userPath((e.currentTarget as HTMLElement).dataset.userId!));
    }

    private _onUserLinkClick(e: MouseEvent): void
    {
        adminLinkClick(e, AdminUsersPage._userPath((e.currentTarget as HTMLElement).dataset.userId!));
    }

    private static _formatDate(iso: string): string
    {
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
    }

    override render()
    {
        return html`
            <h1>Users</h1>
            <form class="admin-search rl-row rl-gap-s" @submit=${this._onSearchSubmit}>
                <input
                    type="text"
                    aria-label="Search by exact email or user id"
                    placeholder="Exact email or user id"
                    .value=${this._searchInput}
                    @input=${(e: InputEvent) => { this._searchInput = (e.target as HTMLInputElement).value; }} />
                <button type="submit">Search</button>
                ${this._activeSearch ? html`<button type="button" @click=${this._clearSearch}>Clear</button>` : nothing}
            </form>

            ${this._loading ? html`<p>Loading…</p>` : nothing}
            ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}

            ${!this._loading && !this._error ? html`
                ${this._rows.length === 0 ? html`<p>No users found.</p>` : html`
                    <table class="admin-table">
                        <thead>
                            <tr>
                                <th>Email</th>
                                <th>Name</th>
                                <th>Created</th>
                                <th>Last sign-in</th>
                                <th>Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${this._rows.map(row => html`
                                <tr class="admin-table__row" data-user-id=${row.userId} @click=${this._onRowClick}>
                                    <td>
                                        <a href=${adminHref(AdminUsersPage._userPath(row.userId))}
                                           data-user-id=${row.userId}
                                           @click=${this._onUserLinkClick}>${row.email}</a>
                                    </td>
                                    <td>${row.name}</td>
                                    <td>${AdminUsersPage._formatDate(row.createdAt)}</td>
                                    <td>${AdminUsersPage._formatDate(row.lastLoginAt)}</td>
                                    <td>${row.lockedAt
                                        ? html`<span class="admin-status admin-status--locked">Locked</span>`
                                        : html`<span class="admin-status">Active</span>`}</td>
                                </tr>
                            `)}
                        </tbody>
                    </table>
                `}
                ${!this._activeSearch ? html`
                    <div class="admin-pagination rl-row rl-gap-s">
                        <button type="button" ?disabled=${this._pageIndex === 0} @click=${this._previous}>Previous</button>
                        <button type="button" ?disabled=${this._nextCursor === null} @click=${this._next}>Next</button>
                    </div>
                ` : nothing}
            ` : nothing}
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'admin-users-page': AdminUsersPage;
    }
}
