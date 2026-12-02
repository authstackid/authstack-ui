/**
 * Every piece of text the components write themselves, in English, by key. `configure({ messages })`
 * replaces any of them, so an app can speak another language or another tone without a fork.
 *
 * Two kinds of key share the one map. A key without a dot is a code, the wording for a failure:
 * the backend's error codes, and the outcomes the browser reports for a passkey. Any other text has
 * a key of its own, `<component>.<what>`; a dot never appears in a code, so the two cannot meet.
 *
 * A `{name}` in a text stands for a value only the component has, such as the email address a link
 * was sent to. Texts are plain text, never HTML.
 */
export const DEFAULT_MESSAGES = {
    // ── A failed sign-in, by the code on the callback URL (<authstack-callback>) ──

    // The identity could not be proven. Nothing is wrong technically, and retrying the same
    // provider refuses again.
    email_unverified: 'Seems we are not able to verify your email. Try a different provider or email identity.',
    email_unverified_action_required:
        'We could not confirm a verified email address on that account. '
        + 'Add and verify a primary email address there, then try again — or use a different provider.',

    // The flow itself broke. Starting over is the right move, and usually works.
    token_invalid: 'This sign-in link has expired. Please start again.',
    state_replayed: 'This sign-in link has already been used. Please start again.',
    csrf_missing: 'We could not confirm this sign-in started in this browser. Please start again.',
    csrf_invalid: 'We could not confirm this sign-in started in this browser. Please start again.',
    provider_unknown: 'That sign-in option is no longer available. Please choose another.',
    provider_error: 'Sign-in could not be completed. Please try again.',
    // The person cancelled at the provider, or the provider refused. The sign-in page behind the link
    // back offers every option, that provider included.
    provider_denied: 'Sign-in was cancelled or refused at the provider. Choose how to sign in.',
    // A SAML provider's setup and the app's disagree. The callback shows the wording of the check that
    // failed (callback.setup_*, by the backend's `reason`); this one stands in for a reason it has none for.
    provider_setup_error: 'Single sign-on is not set up correctly, so sign-in could not be completed.',
    // A magic link the backend no longer takes: used, expired or unknown. Only a new email helps.
    link_expired: 'This sign-in link has expired or was already used. Please request a new one.',

    // ── A magic link the backend refused to send, or an address "Sign in with SSO" can't use (<authstack-sign-in>) ──
    invalid_email: 'Enter a valid email address.',
    // No SAML provider has the address's domain.
    sso_not_found: 'Single sign-on is not set up for this email address. Sign in another way.',

    // ── A failed passkey step, by PasskeyError's code (the passkey components) ──

    challenge_invalid: 'That took too long. Please try again.',
    passkey_invalid: 'That passkey could not be verified. Please try again.',
    passkey_unknown: 'That passkey is not registered here. Sign in another way, then add a new one.',
    sign_in_required: 'Sign in first.',
    passkey_not_found: 'That passkey was already removed.',
    invalid_name: 'Use 1 to 64 characters for the name.',
    already_registered: 'This device already has a passkey for your account.',
    not_supported: 'This browser cannot use passkeys.',
    security: 'Passkeys are not available on this address.',
    request_pending: 'Another passkey prompt is already open. Close it, then try again.',
    prf_unavailable: 'This passkey cannot unlock here on this device.',
    wrong_passkey: 'That is not the passkey this page was signed in with. Use the same one, or sign in again.',

    // Both the callback and the passkey components use this code. The account exists and the identity
    // is proven, but an admin has locked it. Retrying does not help: it reads like a refusal.
    user_locked: 'This account has been locked. Contact support for help.',

    // ── <authstack-callback> ──
    'callback.pending': 'Completing sign in…',
    // Any code this version has no wording for, so a code a newer backend adds still reaches a
    // sensible screen rather than a blank one.
    'callback.failed': 'Sign-in could not be completed. Please try again.',
    'callback.try_again': 'Try {provider} again',
    'callback.back': 'Back to sign in',
    'callback.no_token': 'No authentication nonce or link token found in URL.',
    'callback.error': 'Authentication failed. Please try again.',
    // provider_setup_error, by its `reason`: one line naming the check, for the IT admin trying the setup,
    // who can't read the app's log. Never a value from the response.
    'callback.setup_audience': 'Single sign-on is not set up correctly: the identity provider names another audience (entity ID) than this app.',
    'callback.setup_recipient': 'Single sign-on is not set up correctly: the identity provider sent the response to another address than the callback URL of this app.',
    'callback.setup_issuer': 'Single sign-on is not set up correctly: the response came from another identity provider than the one this app trusts.',
    'callback.setup_signature': 'Single sign-on is not set up correctly: the response is not signed with a certificate and an algorithm this app trusts (SHA-256 or stronger).',
    'callback.setup_clock': 'Single sign-on is not set up correctly: the response is outside its time window. Check the clocks of both servers.',
    'callback.setup_name_id': 'Single sign-on is not set up correctly: the identity provider sent no usable email address. Send the EmailAddress NameID format, or a persistent NameID with an email attribute.',
    'callback.setup_request': 'Single sign-on is not set up correctly: the identity provider ignored the sign-in request of this app. Allow sign-ins started from the app.',
    // A setup error's reference, which finds the attempt in the app's admin area.
    'callback.reference': 'Reference: {ref}. The administrator of this app can find this sign-in by it.',

    // ── <authstack-sign-in> ──
    'sign_in.signing_in': 'Signing in…',
    'magic_link.label': 'Email',
    'magic_link.placeholder': 'you@example.com',
    'magic_link.submit': 'Send sign-in link',
    'magic_link.rate_limited': 'Too many sign-in links for this address. Try again later.',
    'magic_link.failed': 'Something went wrong. Please try again.',
    'magic_link.sent_title': 'Check your inbox',
    'magic_link.sent_body': 'We sent a sign-in link to {email}.',
    'magic_link.send_again': 'Send again',
    'sso.label': 'Sign in with SSO',
    'sso.email_label': 'Work email',
    'sso.placeholder': 'you@company.com',
    'sso.submit': 'Continue with SSO',
    // The lookup failed for any other reason, or never arrived.
    'sso.failed': 'Something went wrong. Please try again.',

    // ── <authstack-register> ──
    'register.loading': 'Loading…',
    'register.back': 'Back to sign in',
    'register.email_label': 'Email',
    'register.name_label': 'Display name',
    'register.submit': 'Create account',
    'register.failed': 'Registration failed. Please try again.',
    'register.expired': 'Registration link has expired. Please sign in again.',
    'register.not_found': 'Registration state not found or expired.',
    'register.refreshed': 'Registration page was refreshed. Please sign in again to continue.',

    // ── <authstack-passkey-sign-in> ──
    'passkey.sign_in': 'Sign in with a passkey',
    // Any code the list above has no wording for, and any failure that is not a PasskeyError.
    'passkey.failed': 'Something went wrong. Please try again.',

    // ── <authstack-passkey-register> ──
    'passkey_register.label': 'Add a passkey',
    'passkey_register.added': 'Passkey added. Next time, sign in with it.',

    // ── <authstack-device-manager> ──
    'device_manager.default_name': 'Passkey',
    'device_manager.list_label': 'Your passkeys',
    'device_manager.loading': 'Loading your passkeys…',
    'device_manager.empty': 'You have no passkeys yet.',
    'device_manager.meta': 'Added {added} · Last used {lastUsed}',
    'device_manager.rename': 'Rename',
    'device_manager.rename_label': 'Rename {name}',
    'device_manager.remove': 'Remove',
    'device_manager.remove_label': 'Remove {name}',
    'device_manager.name_label': 'Name for this passkey',
    'device_manager.name_placeholder': 'For example, Work laptop',
    'device_manager.save': 'Save',
    'device_manager.cancel': 'Cancel',
    'device_manager.confirm_label': 'Confirm removing this passkey',
    'device_manager.confirm_warning': 'Remove it? Every device it signed in is signed out.',
    'device_manager.keep': 'Keep',
    'device_manager.renamed': 'Renamed to {name}.',
    'device_manager.removed': 'Removed {name}.',

    // ── The auth manager's errors (the callback's error state, <authstack-register>) ──
    // What it says of a step the backend refused with no message of its own, such as a proxy's 502, or
    // answered with something that is no sign-in. A message the backend does send is shown as the backend
    // worded it, and is no key. `{status}` is the HTTP status.
    'server.incomplete': 'The server did not complete the sign-in.',
    'server.exchange_failed': 'Exchange failed ({status})',
    'server.link_failed': 'Sign-in failed ({status})',
    'server.registration_failed': 'Registration failed ({status})',

    // ── <authstack-admin-open> ──
    // The button only. The admin pages it opens stay English.
    'admin_open.label': 'AuthStack Admin',
} satisfies Record<string, string>;

/** A key of the `messages` option: a failure code, or `<component>.<what>`. */
export type MessageKey = keyof typeof DEFAULT_MESSAGES;

/** The `messages` option of `configure()`: the wording to use in place of the English, by key. A key left out keeps its English. */
export type Messages = Partial<Record<MessageKey, string>>;

// The app's wording, from configure(). This module imports nothing, so the auth manager, which
// configure() imports, can word the errors it throws too without an import cycle.
let _custom: Messages = {};

/** Sets the app's wording, from `configure({ messages })`. Called with nothing, it goes back to the English. */
export function setMessages(messages: Messages | undefined): void
{
    _custom = messages ?? {};
}

/**
 * The text for `key`: the app's own from `configure({ messages })`, or the English when the app gave
 * none. `values` fill the `{name}` placeholders. They go in as plain text, and are not read for
 * placeholders themselves, so an email address that holds braces stays as it is.
 */
export function message(key: MessageKey, values?: Readonly<Record<string, string>>): string
{
    const custom = _custom[key];
    const template = typeof custom === 'string' ? custom : DEFAULT_MESSAGES[key];
    return values ? fillIn(template, values) : template;
}

// A placeholder the values don't name is left as written, so a translation's typo shows on the screen
// instead of an empty gap. hasOwnProperty, not `in`: `{toString}` is not a value.
function fillIn(template: string, values: Readonly<Record<string, string>>): string
{
    return template.replace(/\{(\w+)\}/g, (placeholder: string, name: string) =>
        Object.prototype.hasOwnProperty.call(values, name) ? values[name] : placeholder);
}
