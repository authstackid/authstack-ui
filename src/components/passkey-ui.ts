import { html } from 'lit';
import { PasskeyError } from '../auth-manager.js';

/**
 * Wording for a failed passkey step, keyed by PasskeyError's code: the backend's error codes, and
 * the browser outcomes AuthManager names. `spec/openapi.yaml` in the authstack repo lists the
 * backend's.
 */
const PASSKEY_COPY: Record<string, string> = {
    invalid_email:         'Enter a valid email address.',
    rate_limited:          'Too many codes for this address. Try again later.',
    code_invalid:          'That code is wrong or has expired. Check it, or send a new one.',
    challenge_invalid:     'That took too long. Please try again.',
    passkey_invalid:       'That passkey could not be verified. Please try again.',
    passkey_unknown:       'That passkey is not registered here. Sign in another way, then add a new one.',
    registration_conflict: 'Something changed while you were signing up. Please start again.',
    sign_in_required:      'Sign in first.',
    passkey_not_found:     'That passkey was already removed.',
    invalid_name:          'Use 1 to 64 characters for the name.',
    user_locked:           'This account has been locked. Contact support for help.',
    already_registered:    'This device already has a passkey for your account.',
    not_supported:         'This browser cannot use passkeys.',
    security:              'Passkeys are not available on this address.',
    request_pending:       'Another passkey prompt is already open. Close it, then try again.',
    prf_unavailable:       'This passkey cannot unlock here on this device.',
    wrong_passkey:         'That is not the passkey this page was signed in with. Use the same one, or sign in again.',
};

const UNKNOWN_FAILURE = 'Something went wrong. Please try again.';

/** The message to show for a failed step, or null when there is nothing to say — a dismissed
 *  prompt is the person's own choice, not an error. */
export function passkeyFailureMessage(err: unknown): string | null
{
    if (err instanceof PasskeyError)
        return err.code === 'cancelled' ? null : PASSKEY_COPY[err.code] ?? UNKNOWN_FAILURE;
    return UNKNOWN_FAILURE;
}

// The passkey mark: a key, drawn in currentColor like the mail icon, since it is AuthStack's own
// control rather than a provider's brand.
export const PASSKEY_ICON = html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/>
    <circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>
</svg>`;
