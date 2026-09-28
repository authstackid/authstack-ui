// Date-range resolution for the admin dashboard's period dropdown. Mirrors the portal's own
// dashboard-periods.ts key format exactly, so a key resolved here matches one the backend's
// Statistics/StatsPeriods.cs computes for the same moment — both derive it in UTC for that reason.

export type DashboardRange = 'today' | 'week' | 'month' | 'year' | 'all-time';

export const RANGE_LABELS: Record<DashboardRange, string> = {
    today: 'Today',
    week: 'This week',
    month: 'This month',
    year: 'This year',
    'all-time': 'All time',
};

const pad = (n: number): string => String(n).padStart(2, '0');

const dayKey = (d: Date): string =>
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

const monthKey = (d: Date): string =>
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;

/** ISO-8601 week key ("YYYY-Www") for the UTC calendar day of {@link d}. Mirrors .NET's
 *  System.Globalization.ISOWeek, which StatsPeriods.cs uses on the backend. */
export function isoWeekKey(d: Date): string
{
    const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const dayNum = (date.getUTCDay() + 6) % 7;          // Mon=0 … Sun=6
    date.setUTCDate(date.getUTCDate() - dayNum + 3);    // Thursday of this ISO week
    const isoYear = date.getUTCFullYear();

    const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
    const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
    firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);

    const week = 1 + Math.round((date.getTime() - firstThursday.getTime()) / (7 * 24 * 60 * 60 * 1000));
    return `${isoYear}-W${pad(week)}`;
}

/** The range as a phrase to append to a figure — "+3 new **this week**". Empty for all-time, where
 *  the counter already covers everything and a suffix would only add noise. */
export function periodPhrase(range: DashboardRange): string
{
    return range === 'all-time' ? '' : RANGE_LABELS[range].toLowerCase();
}

/** Resolves a dropdown selection to the stats bucket key to request. */
export function resolveRange(range: DashboardRange, now: Date = new Date()): string
{
    switch (range)
    {
        case 'today': return dayKey(now);
        case 'week': return isoWeekKey(now);
        case 'month': return monthKey(now);
        case 'year': return String(now.getUTCFullYear());
        case 'all-time': return 'all-time';
    }
}
