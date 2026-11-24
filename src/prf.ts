import { PasskeyError, runCeremony } from './ceremony.js';
import { base64UrlToBytes, bytesToBase64Url, passkeysSupported } from './webauthn.js';

// The WebAuthn PRF extension gives an app a keyed, deterministic output from a passkey: the same
// credential and salt always give the same bytes, and only after a user-verified gesture. These
// functions run that ceremony on its own, for an app that signs in some other way and wants to unlock
// a key it keeps on the device with a tap. They store nothing and never call the backend.

/** The longest the browser waits for the person at a prompt. */
const PRF_TIMEOUT_MS = 60_000;

/** What createPrfCredential returns. The app keeps `credentialId`; AuthStack keeps nothing. */
export interface PrfCredential
{
    /** The new passkey's ID, base64url, as getPrfOutput takes it. */
    credentialId: string;
    /** The 32 bytes the authenticator gave for the salt. */
    output:       Uint8Array<ArrayBuffer>;
}

/**
 * The signed-in user the new passkey is filed under. Password managers list it next to the user's
 * sign-in passkeys, so name it so they can tell it apart: `you@example.com (unlock)`.
 */
export interface PrfUser
{
    /** The app's own ID for the user. At most 64 bytes as UTF-8. */
    id:          string;
    name:        string;
    displayName: string;
}

export interface PrfOptions
{
    /**
     * The relying party ID. Defaults to the page's host. Set it for one passkey across subdomains:
     * `example.com` from `app.example.com`. Use the same value for the create and for every get.
     */
    rpId?: string;
}

/**
 * What `prfOutputHandler` receives when a passkey signs the user in or is registered: the 32-byte output
 * and the passkey's ID, base64url, as getPrfOutput takes it. The user is already signed in when it
 * runs, and it is awaited before the sign-in call resolves, so an app can finish sealing a key
 * before the page navigates away. Called only when the backend asks for PRF and the authenticator
 * gives an output.
 */
export type PrfOutputHandler = (output: Uint8Array<ArrayBuffer>, credentialId: string) => void | Promise<void>;

/** The parts of PublicKeyCredential that older typings, and some browsers, don't have. */
interface CapabilityApi
{
    getClientCapabilities?:                           () => Promise<Record<string, boolean | undefined>>;
    isUserVerifyingPlatformAuthenticatorAvailable?:   () => Promise<boolean>;
}

/**
 * Whether this browser can do PRF, answered without a prompt. It is the browser's own report
 * (`extension:prf` in getClientCapabilities). A browser that doesn't report it gets a yes only when
 * it has a platform authenticator, which is a guess: createPrfCredential is the authority, and
 * throws `prf_unavailable` when the authenticator can't do it.
 */
export async function prfSupported(): Promise<boolean>
{
    if (!passkeysSupported()) return false;
    const api = PublicKeyCredential as unknown as CapabilityApi;
    try
    {
        const reported = (await api.getClientCapabilities?.())?.['extension:prf'];
        if (reported !== undefined) return reported;
        return (await api.isUserVerifyingPlatformAuthenticatorAvailable?.()) === true;
    }
    catch
    {
        // A browser that can't answer can't be said to do PRF.
        return false;
    }
}

/**
 * Creates a platform passkey for the user with the PRF extension and returns its ID and the output
 * for `salt`. Shows the browser's passkey prompt. Some authenticators return only "PRF is on" at
 * creation; then this runs the follow-up get itself, and the person is prompted a second time. If
 * that second prompt is dismissed the new passkey stays unused and the call throws; call again.
 *
 * Throws PasskeyError: `not_supported`, `cancelled`, `security`, `request_pending`,
 * `passkey_invalid`, or `prf_unavailable` when the authenticator gives no output.
 */
export async function createPrfCredential(
    salt: BufferSource,
    user: PrfUser,
    options: PrfOptions = {},
): Promise<PrfCredential>
{
    requirePasskeys();

    const credential = await runCeremony(() => navigator.credentials.create({
        publicKey: {
            rp:                     { id: options.rpId, name: options.rpId ?? location.hostname },
            user:                   { id: new TextEncoder().encode(user.id), name: user.name, displayName: user.displayName },
            challenge:              randomChallenge(),
            pubKeyCredParams:       [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
            timeout:                PRF_TIMEOUT_MS,
            // 'preferred' lets iCloud Keychain and Google Password Manager sync the passkey, so it
            // gives the same output on the user's other devices.
            authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
            extensions:             { prf: { eval: { first: salt } } },
        },
    }));

    const credentialId = bytesToBase64Url(credential.rawId);
    const output = prfOutputOf(credential);
    if (output) return { credentialId, output };
    if (!credential.getClientExtensionResults().prf?.enabled) throw prfUnavailable();

    return { credentialId, output: await getPrfOutput(credentialId, salt, options) };
}

/**
 * The output for a passkey and a salt, after a user-verified gesture. `credentialId` is the only
 * entry in `allowCredentials`, so the browser goes straight to that passkey with no server
 * involved. The same credential and salt always give the same output.
 *
 * Throws PasskeyError: `not_supported`, `cancelled` (also when the passkey is gone, such as deleted
 * from the password manager or in another browser profile), `security`, `request_pending`,
 * `passkey_invalid`, or `prf_unavailable` when the authenticator gives no output.
 */
export async function getPrfOutput(
    credentialId: string,
    salt: BufferSource,
    options: PrfOptions = {},
): Promise<Uint8Array<ArrayBuffer>>
{
    requirePasskeys();

    const credential = await runCeremony(() => navigator.credentials.get({
        publicKey: {
            rpId:             options.rpId,
            challenge:        randomChallenge(),
            allowCredentials: [{ type: 'public-key', id: base64UrlToBytes(credentialId) }],
            userVerification: 'required',
            timeout:          PRF_TIMEOUT_MS,
            extensions:       { prf: { eval: { first: salt } } },
        },
    }));

    const output = prfOutputOf(credential);
    if (!output) throw prfUnavailable();
    return output;
}

/** The PRF output a credential came back with, or undefined when the authenticator gave none. */
export function prfOutputOf(credential: PublicKeyCredential): Uint8Array<ArrayBuffer> | undefined
{
    const first = credential.getClientExtensionResults().prf?.results?.first;
    return first ? copyBytes(first) : undefined;
}

function requirePasskeys(): void
{
    if (!passkeysSupported())
        throw new PasskeyError('not_supported', 'This browser cannot use passkeys.');
}

function prfUnavailable(): PasskeyError
{
    return new PasskeyError('prf_unavailable', 'This passkey gave no PRF output on this device.');
}

// Nothing checks the challenge: there is no server in this ceremony, and the output is what the
// app wants, not a signature. WebAuthn requires one anyway.
function randomChallenge(): Uint8Array<ArrayBuffer>
{
    return crypto.getRandomValues(new Uint8Array(32));
}

// The browser hands back an ArrayBuffer or a view. A copy keeps the app's bytes its own.
function copyBytes(source: BufferSource): Uint8Array<ArrayBuffer>
{
    return ArrayBuffer.isView(source)
        ? new Uint8Array(source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength))
        : new Uint8Array(source.slice(0));
}
