// WebAuthn's binary fields travel as base64url strings in JSON, in both directions. These convert
// the backend's options into what navigator.credentials takes, and the credential it returns into
// what the backend reads. PublicKeyCredential.parseCreationOptionsFromJSON and toJSON() do the same,
// but Safari only has them from 18.4, so the conversion is done here.

export interface CreationOptionsJson {
    rp:                      { id?: string; name: string };
    user:                    { id: string; name: string; displayName: string };
    challenge:               string;
    pubKeyCredParams:        { type: 'public-key'; alg: number }[];
    timeout?:                number;
    attestation?:            AttestationConveyancePreference;
    authenticatorSelection?: AuthenticatorSelectionCriteria;
    excludeCredentials?:     CredentialDescriptorJson[];
}

export interface RequestOptionsJson {
    challenge:         string;
    timeout?:          number;
    rpId?:             string;
    allowCredentials?: CredentialDescriptorJson[];
    userVerification?: UserVerificationRequirement;
}

export interface CredentialDescriptorJson {
    type:        'public-key';
    id:          string;
    transports?: AuthenticatorTransport[];
}

export interface RegistrationJson {
    id:     string;
    rawId:  string;
    type:   string;
    response: {
        attestationObject: string;
        clientDataJSON:    string;
        transports:        string[];
    };
    clientExtensionResults: AuthenticationExtensionsClientOutputs;
}

export interface AssertionJson {
    id:     string;
    rawId:  string;
    type:   string;
    response: {
        authenticatorData: string;
        clientDataJSON:    string;
        signature:         string;
        userHandle:        string | null;
    };
    clientExtensionResults: AuthenticationExtensionsClientOutputs;
}

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer>
{
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - base64.length % 4) % 4);
    return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

export function bytesToBase64Url(bytes: ArrayBuffer | Uint8Array): string
{
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let binary = '';
    for (const byte of view) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function toDescriptor(json: CredentialDescriptorJson): PublicKeyCredentialDescriptor
{
    return { type: json.type, id: base64UrlToBytes(json.id), transports: json.transports };
}

/** register/begin's options, in the form navigator.credentials.create() takes. */
export function toCreationOptions(json: CreationOptionsJson): PublicKeyCredentialCreationOptions
{
    return {
        rp:                     json.rp,
        user:                   { ...json.user, id: base64UrlToBytes(json.user.id) },
        challenge:              base64UrlToBytes(json.challenge),
        pubKeyCredParams:       json.pubKeyCredParams,
        timeout:                json.timeout,
        attestation:            json.attestation,
        authenticatorSelection: json.authenticatorSelection,
        excludeCredentials:     (json.excludeCredentials ?? []).map(toDescriptor),
    };
}

/** login/begin's options, in the form navigator.credentials.get() takes. */
export function toRequestOptions(json: RequestOptionsJson): PublicKeyCredentialRequestOptions
{
    return {
        challenge:        base64UrlToBytes(json.challenge),
        timeout:          json.timeout,
        rpId:             json.rpId,
        allowCredentials: (json.allowCredentials ?? []).map(toDescriptor),
        userVerification: json.userVerification,
    };
}

/** The credential create() returned, as register/complete reads it. */
export function registrationToJson(credential: PublicKeyCredential): RegistrationJson
{
    const response = credential.response as AuthenticatorAttestationResponse;
    return {
        id:    credential.id,
        rawId: bytesToBase64Url(credential.rawId),
        type:  credential.type,
        response: {
            attestationObject: bytesToBase64Url(response.attestationObject),
            clientDataJSON:    bytesToBase64Url(response.clientDataJSON),
            // Missing in some older browsers; the backend doesn't need it.
            transports:        response.getTransports?.() ?? [],
        },
        clientExtensionResults: credential.getClientExtensionResults(),
    };
}

/** The credential get() returned, as login/complete reads it. */
export function assertionToJson(credential: PublicKeyCredential): AssertionJson
{
    const response = credential.response as AuthenticatorAssertionResponse;
    return {
        id:    credential.id,
        rawId: bytesToBase64Url(credential.rawId),
        type:  credential.type,
        response: {
            authenticatorData: bytesToBase64Url(response.authenticatorData),
            clientDataJSON:    bytesToBase64Url(response.clientDataJSON),
            signature:         bytesToBase64Url(response.signature),
            userHandle:        response.userHandle ? bytesToBase64Url(response.userHandle) : null,
        },
        clientExtensionResults: credential.getClientExtensionResults(),
    };
}

/** Whether this browser can use passkeys at all. */
export function passkeysSupported(): boolean
{
    return typeof window !== 'undefined'
        && typeof window.PublicKeyCredential === 'function'
        && typeof navigator.credentials?.create === 'function';
}

/** Whether this browser can offer passkeys in the autofill of a field marked `autocomplete="… webauthn"`. */
export async function conditionalMediationSupported(): Promise<boolean>
{
    if (!passkeysSupported()) return false;
    const check = (PublicKeyCredential as { isConditionalMediationAvailable?: () => Promise<boolean> })
        .isConditionalMediationAvailable;
    if (!check) return false;
    try
    {
        return await check.call(PublicKeyCredential);
    }
    catch
    {
        // A browser that can't answer can't offer the autofill either.
        return false;
    }
}
