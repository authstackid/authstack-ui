import { BrowserPasskeyError, PasskeyError } from './ceremony.js';

// When the passkey autofill starts again after its request failed. Each start is a
// `POST /passkey/login/begin`, which writes a challenge on the backend, so a start that follows
// its own failure at once is a loop that floods it.

/**
 * The wait before each restart, one per failure in a row. A failure after the last one leaves the
 * autofill stopped until something starts it again: the person's button, or `restartAutofill()`,
 * which <authstack-sign-in> calls when its magic link's field comes back.
 */
export const AUTOFILL_RESTART_DELAYS_MS: readonly number[] = [1000, 2000, 4000];

/**
 * Whether a failed autofill request is worth another one. Only the backend's refusal of a passkey
 * the person picked is: a challenge that expired while the page sat open, a response that didn't
 * verify, a passkey the server no longer knows. The browser's own failures, a network error and a
 * 5xx answer say nothing that a fresh request would change, and an address the browser refuses
 * (`security`) or a browser without passkeys (`not_supported`) never will.
 */
export function autofillRestartsAfter(err: unknown): boolean
{
    // `passkey_invalid` is also what the browser's prompt reports for a failure it can't name, with
    // nothing picked: told apart by where the error came from.
    if (!(err instanceof PasskeyError) || err instanceof BrowserPasskeyError) return false;
    return err.code === 'challenge_invalid' || err.code === 'passkey_invalid' || err.code === 'passkey_unknown';
}

/**
 * The wait before the restart that follows the `failuresInARow`-th failure, counted from 1, or
 * undefined once the cap is reached.
 */
export function autofillRestartDelay(failuresInARow: number): number | undefined
{
    return AUTOFILL_RESTART_DELAYS_MS[failuresInARow - 1];
}
