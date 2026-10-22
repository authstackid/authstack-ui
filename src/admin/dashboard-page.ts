import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { adminApi } from './admin-api.js';
import { type DashboardRange, RANGE_LABELS, periodPhrase, resolveRange } from './dashboard-periods.js';

interface StatsSummary
{
    signUps: number;
    activeUsers: number;
}

interface StatsResponse
{
    period: string;
    current: StatsSummary;
    allTime: StatsSummary;
    // A live gauge (currently locked), not a period figure — top-level, not split across
    // current/allTime like the flow counters in StatsSummary.
    lockedUsers: number;
    needsSetup: boolean;
}

const RANGES = Object.keys(RANGE_LABELS) as DashboardRange[];

function fmtNum(n: number): string
{
    return n.toLocaleString();
}

@customElement('admin-dashboard-page')
export class AdminDashboardPage extends LitElement
{
    @state() private accessor _stats: StatsResponse | null = null;
    @state() private accessor _range: DashboardRange = 'today';
    @state() private accessor _loading = true;
    @state() private accessor _error: string | null = null;
    @state() private accessor _backfilling = false;

    override createRenderRoot(): HTMLElement
    {
        return this;
    }

    override connectedCallback(): void
    {
        super.connectedCallback();
        void this._load();
    }

    private async _load(): Promise<void>
    {
        this._loading = true;
        this._error = null;

        const result = await adminApi.getJson<StatsResponse>(`/admin/api/stats?period=${resolveRange(this._range)}`);
        this._loading = false;

        if (!result.ok)
        {
            this._error = `Could not load stats (${result.status}).`;
            return;
        }

        this._stats = result.data;
    }

    private _onRange(e: Event): void
    {
        this._range = (e.target as HTMLSelectElement).value as DashboardRange;
        void this._load();
    }

    private async _onBackfill(): Promise<void>
    {
        this._backfilling = true;
        await adminApi.getJson('/admin/api/setup/backfill', { method: 'POST' });
        this._backfilling = false;
        void this._load();
    }

    override render()
    {
        return html`
            <div class="rl-column rl-gap-2xl">
                <div class="admin-dashboard-head rl-row rl-justify-between rl-align-center rl-gap-l">
                    <h1>Dashboard</h1>
                    <select class="admin-select" @change=${this._onRange}>
                        ${RANGES.map(r => html`
                            <option value=${r} ?selected=${this._range === r}>${RANGE_LABELS[r]}</option>
                        `)}
                    </select>
                </div>

                ${this._loading ? html`<p>Loading…</p>` : nothing}
                ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}

                ${this._stats?.needsSetup ? this._setupBanner() : nothing}

                ${this._stats && !this._loading ? this._cards(this._stats) : nothing}
            </div>
        `;
    }

    private _setupBanner()
    {
        return html`
            <div class="admin-setup-banner rl-row rl-justify-between rl-align-center rl-gap-m">
                <span>No sign-up history yet — rebuild it from existing users' sign-up dates.</span>
                <button type="button" ?disabled=${this._backfilling} @click=${this._onBackfill}>
                    ${this._backfilling ? 'Rebuilding…' : 'Rebuild sign-up history'}
                </button>
            </div>
        `;
    }

    private _cards(stats: StatsResponse)
    {
        const { current, allTime, lockedUsers } = stats;
        const phrase = periodPhrase(this._range);

        return html`
            <div class="admin-stat-grid rl-grid rl-grid-fill-m rl-gap-m">
                <div class="admin-stat-card">
                    <div class="admin-stat-card__label">Total Users</div>
                    <div class="admin-stat-card__value">${fmtNum(allTime.signUps)}</div>
                    ${current.signUps > 0
                        ? html`<div class="admin-stat-card__delta">+${fmtNum(current.signUps)} new ${phrase}</div>`
                        : nothing}
                </div>

                <div class="admin-stat-card">
                    <div class="admin-stat-card__label">Active Users${phrase ? ` (${phrase})` : ' (all time)'}</div>
                    <div class="admin-stat-card__value">${fmtNum(current.activeUsers)}</div>
                </div>

                <div class="admin-stat-card ${lockedUsers > 0 ? 'admin-stat-card--danger' : ''}">
                    <div class="admin-stat-card__label">Locked Users</div>
                    <div class="admin-stat-card__value">${fmtNum(lockedUsers)}</div>
                </div>
            </div>
        `;
    }
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'admin-dashboard-page': AdminDashboardPage;
    }
}
