import { describe, it, expect } from 'vitest';
import { autofillRestartDelay, autofillRestartsAfter } from '../src/autofill-policy.js';
import { BrowserPasskeyError, PasskeyError } from '../src/ceremony.js';

describe('autofillRestartsAfter', () =>
{
    it.each(['challenge_invalid', 'passkey_invalid', 'passkey_unknown'])(
        'restarts after the backend answers %s to a passkey the person picked',
        code =>
        {
            expect(autofillRestartsAfter(new PasskeyError(code, 'refused'))).toBe(true);
        },
    );

    it.each(['cancelled', 'security', 'not_supported', 'request_pending', 'already_registered'])(
        'does not restart after the browser reports %s',
        code =>
        {
            expect(autofillRestartsAfter(new BrowserPasskeyError(code, 'browser'))).toBe(false);
        },
    );

    it('does not restart after passkey_invalid from the browser, where nothing was picked', () =>
    {
        expect(autofillRestartsAfter(new BrowserPasskeyError('passkey_invalid', 'unknown failure'))).toBe(false);
    });

    it.each(['server_error', 'rate_limited', 'user_locked', 'passkey_failed'])(
        'does not restart after the backend answers %s',
        code =>
        {
            expect(autofillRestartsAfter(new PasskeyError(code, 'failed'))).toBe(false);
        },
    );

    it('does not restart after a network error', () =>
    {
        expect(autofillRestartsAfter(new TypeError('Failed to fetch'))).toBe(false);
    });
});

describe('autofillRestartDelay', () =>
{
    it('waits longer after each failure in a row', () =>
    {
        const [first, second, third] = [1, 2, 3].map(autofillRestartDelay);

        expect(first).toBeGreaterThan(0);
        expect(second).toBeGreaterThan(first!);
        expect(third).toBeGreaterThan(second!);
    });

    it('allows a restart after the third failure in a row, and none after the fourth', () =>
    {
        expect(autofillRestartDelay(3)).toBeDefined();
        expect(autofillRestartDelay(4)).toBeUndefined();
    });
});
