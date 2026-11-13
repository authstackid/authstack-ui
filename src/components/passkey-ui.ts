import { html } from 'lit';
import { PasskeyError } from '../auth-manager.js';
import { message, type MessageKey } from '../messages.js';

/**
 * The codes a failed passkey step has wording for: PasskeyError's code, which is one of the
 * backend's error codes (`spec/openapi.yaml` in the authstack repo lists them) or a browser outcome
 * AuthManager names. The wording is the code's own message (`messages.ts`).
 */
const PASSKEY_CODES: readonly MessageKey[] = [
    'invalid_email',
    'rate_limited',
    'code_invalid',
    'challenge_invalid',
    'passkey_invalid',
    'passkey_unknown',
    'registration_conflict',
    'sign_in_required',
    'passkey_not_found',
    'invalid_name',
    'user_locked',
    'already_registered',
    'not_supported',
    'security',
    'request_pending',
    'prf_unavailable',
    'wrong_passkey',
];

/** The message to show for a failed step, or null when there is nothing to say — a dismissed
 *  prompt is the person's own choice, not an error. */
export function passkeyFailureMessage(err: unknown): string | null
{
    if (err instanceof PasskeyError)
    {
        if (err.code === 'cancelled') return null;
        return message(PASSKEY_CODES.find(known => known === err.code) ?? 'passkey.failed');
    }
    return message('passkey.failed');
}

// The passkey mark: a key, drawn in currentColor like the mail icon, since it is AuthStack's own
// control rather than a provider's brand.
export const PASSKEY_ICON = html`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/>
    <circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>
</svg>`;
