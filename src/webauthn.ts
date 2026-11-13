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
    extensions?:             ExtensionInputsJson;
}

export interface RequestOptionsJson {
    challenge:         string;
    timeout?:          number;
    rpId?:             string;
    allowCredentials?: CredentialDescriptorJson[];
    userVerification?: UserVerificationRequirement;
    extensions?:       ExtensionInputsJson;
}

/** The extensions the backend asks for. Only PRF, whose salt travels as base64url like every other binary field. */
export interface ExtensionInputsJson {
    prf?: { eval?: { first: string } };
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

function toExtensions(json: ExtensionInputsJson | undefined): AuthenticationExtensionsClientInputs | undefined
{
    const salt = json?.prf?.eval?.first;
    return salt === undefined ? undefined : { prf: { eval: { first: base64UrlToBytes(salt) } } };
}

/** The PRF salt the backend asked for, or undefined when it didn't ask for PRF. */
export function prfSaltOf(options: { extensions?: ExtensionInputsJson }): Uint8Array<ArrayBuffer> | undefined
{
    const salt = options.extensions?.prf?.eval?.first;
    return salt === undefined ? undefined : base64UrlToBytes(salt);
}

// The PRF output stays in the browser: the backend gets `prf.enabled` and no `results`.
function extensionResultsToJson(credential: PublicKeyCredential): AuthenticationExtensionsClientOutputs
{
    const { prf, ...others } = credential.getClientExtensionResults();
    return prf ? { ...others, prf: { enabled: prf.enabled } } : others;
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
        extensions:             toExtensions(json.extensions),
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
        extensions:       toExtensions(json.extensions),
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
        clientExtensionResults: extensionResultsToJson(credential),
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
        clientExtensionResults: extensionResultsToJson(credential),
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

// The WebAuthn signal API tells the browser what the backend knows of its passkeys, so the browser
// stops offering one that was removed. TypeScript's DOM types don't have it yet, and a browser may not.
interface SignalApi
{
    signalUnknownCredential?:      (options: { rpId: string; credentialId: string }) => Promise<void>;
    signalAllAcceptedCredentials?: (options: { rpId: string; userId: string; allAcceptedCredentialIds: string[] }) => Promise<void>;
}

function signalApi(): SignalApi | undefined
{
    return typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function'
        ? window.PublicKeyCredential as unknown as SignalApi
        : undefined;
}

// A signal is a hint: nothing waits for it and nothing fails because of it. A call that throws, and a
// promise that rejects (a browser refuses a signal from an origin it doesn't trust), leave the page as it was.
function sendSignal(send: () => Promise<void>): void
{
    try
    {
        void Promise.resolve(send()).catch(() => undefined);
    }
    catch
    {
        // Thrown at once rather than rejected: the same.
    }
}

/**
 * Tells the browser that the backend does not know a passkey it offered, so it stops offering it.
 * Does nothing in a browser without the signal API. Never throws and never waits.
 */
export function signalUnknownCredential(rpId: string, credentialId: string): void
{
    const api = signalApi();
    if (typeof api?.signalUnknownCredential !== 'function') return;
    sendSignal(() => api.signalUnknownCredential!({ rpId, credentialId }));
}

/**
 * Tells the browser which passkeys the backend holds for a user, so it drops the others. An empty list
 * is a signal too: it is how the browser forgets the last one. Returns whether it was sent: not in a
 * browser without the signal API, and not for a backend that sent no `rpId` or `userId` (an older one).
 * Never throws and never waits.
 */
export function signalAcceptedCredentials(rpId: string | undefined, userId: string | undefined, credentialIds: string[]): boolean
{
    const api = signalApi();
    if (!rpId || !userId || typeof api?.signalAllAcceptedCredentials !== 'function') return false;
    sendSignal(() => api.signalAllAcceptedCredentials!({ rpId, userId, allAcceptedCredentialIds: credentialIds }));
    return true;
}
