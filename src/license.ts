/**
 * License state the backend reports in the `X-AuthStack` response header.
 * `unregistered` means no valid key is configured; `expired` means a key whose grace period has
 * run out. Both require attribution in the sign-in view.
 */
export type LicenseStatus = 'ok' | 'unregistered' | 'expired';

// Every AuthStack endpoint sets this header, and the backend exposes it through CORS so
// cross-origin apps can read it.
const LICENSE_HEADER = 'X-AuthStack';

/** The license state the backend's answers report, for AuthManager. */
export class LicenseTracker
{
    // Undefined until a response reports it. Unknown is deliberately not treated as unregistered,
    // so a licensed site never shows attribution for the moment before the first response arrives.
    private _status: LicenseStatus | undefined = undefined;
    // Shared by concurrent callers so several components mounting together cost one request.
    private _probe: Promise<LicenseStatus | undefined> | undefined = undefined;

    /**
     * @param _baseUrl the backend's base URL, read when a probe starts
     * @param _onChange called each time the status changes
     */
    constructor(private readonly _baseUrl: () => string, private readonly _onChange: () => void)
    {
    }

    get status(): LicenseStatus | undefined { return this._status; }

    /** The status, probing GET {baseUrl}/providers when no answer has reported it. See AuthManager.resolveLicenseStatus. */
    resolve(): Promise<LicenseStatus | undefined>
    {
        if (this._status) return Promise.resolve(this._status);
        if (!this._probe)
        {
            // Cleared in finally (which runs after this assignment) so a failed probe is retried
            // rather than cached as a permanent unknown.
            this._probe = this._probeProviders().finally(() => { this._probe = undefined; });
        }
        return this._probe;
    }

    private async _probeProviders(): Promise<LicenseStatus | undefined>
    {
        try
        {
            const res = await fetch(`${this._baseUrl()}/providers`);
            this.record(res);
        }
        catch
        {
            // An unreachable backend says nothing about the license. Leave the status unknown so
            // no attribution is shown for a failure that is not a licensing problem.
        }
        return this._status;
    }

    /**
     * Records the license state carried on an AuthStack response.
     * A missing or unrecognised header counts as unregistered only on a successful response. The
     * backend sets the header itself, so a 2xx without it was either never licensed or had the
     * header stripped on the way, while an error page from a proxy or load balancer says nothing
     * about the license and must not put attribution on a licensed site during an outage.
     */
    record(res: Response): void
    {
        const reported = res.headers?.get(LICENSE_HEADER)?.trim().toLowerCase();
        let next: LicenseStatus | undefined;
        if (reported === 'ok' || reported === 'unregistered' || reported === 'expired')
            next = reported;
        else if (res.ok)
            next = 'unregistered';

        if (!next || next === this._status) return;
        this._status = next;
        this._onChange();
    }
}
