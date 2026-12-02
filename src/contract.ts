/**
 * The response bodies of the endpoint contract, `spec/openapi.yaml` in the authstack repo, by the
 * names its schemas have there. Any backend that satisfies the contract answers in these shapes, so
 * a field renamed there is renamed here, under the same name.
 */

/** The codes `ErrorResponse.error` allows: in an error body, or as `?error=` on the callback route. */
export type ErrorCode =
    | 'token_invalid'
    | 'validation_error'
    | 'invalid_email'
    | 'email_unverified'
    | 'email_unverified_action_required'
    | 'state_replayed'
    | 'csrf_missing'
    | 'csrf_invalid'
    | 'provider_unknown'
    | 'provider_error'
    | 'provider_denied'
    | 'provider_setup_error'
    | 'sso_not_found'
    | 'link_expired'
    | 'session_revoked'
    | 'registration_conflict'
    | 'rate_limited'
    | 'user_locked'
    | 'challenge_invalid'
    | 'passkey_invalid'
    | 'passkey_unknown'
    | 'passkey_not_found'
    | 'invalid_name'
    | 'sign_in_required'
    | 'server_error';

/**
 * The `reason` a `provider_setup_error` carries on the callback route: the check of a SAML response that
 * failed, named for the IT admin trying the setup.
 */
export type ProviderSetupReason = 'audience' | 'recipient' | 'issuer' | 'signature' | 'clock' | 'name_id' | 'request';

/** Every error body. A proxy in front of the backend can answer without one, so read it as `Partial`. */
export interface ErrorResponse
{
    error:   ErrorCode;
    message: string;
}

/**
 * Where the access token went: in the body, or, when the backend keeps it in an HttpOnly cookie,
 * that cookie, with `accessTokenInCookie: true` in the body instead. Exactly one of the two.
 */
export type AccessTokenDelivery =
    | { accessToken: string; accessTokenInCookie?: never }
    | { accessTokenInCookie: true; accessToken?: never };

/** A sign-in: `/register` and the passkey sign-ins. */
export type TokenResponse = AccessTokenDelivery & { redirectUrl?: string };

/** A rotated session: `/refresh`. */
export type RefreshResponse = AccessTokenDelivery;

/**
 * `/exchange`: signed in, or a new user to register. `email` and `name` come with the first answer
 * for a nonce only.
 */
export type ExchangeResponse =
    | ({ status: 'ok'; redirectUrl?: string } & AccessTokenDelivery)
    | { status: 'registration_required'; email?: string; name?: string };

/**
 * `/passkey/register/begin` and `/passkey/login/begin`: the options for `navigator.credentials`,
 * in their WebAuthn JSON form, and the challenge id to send back with the result.
 */
export interface PasskeyOptionsResponse<Options>
{
    challengeId: string;
    options:     Options;
}

/** One of the signed-in user's passkeys, as the list shows it. `name` is empty until they name it. */
export interface PasskeyDevice
{
    credentialId: string;
    name:         string;
    createdAt:    string;
    lastUsedAt:   string;
}

/**
 * `/passkey/devices`: the signed-in user's passkeys, oldest first, with what a browser needs to be
 * told which of them the backend still holds. A backend from before that sends neither `rpId` nor
 * `userId`, and the browser is then told nothing.
 */
export interface PasskeyDeviceList
{
    devices: PasskeyDevice[];
    /** The relying party ID the passkeys are bound to. */
    rpId?:   string;
    /** The user handle the passkeys were registered with, base64url. */
    userId?: string;
}
