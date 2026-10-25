// The browser passkey prompt, shared by passkey sign-in and the PRF helper, so both report the same
// outcomes the same way.

/**
 * A passkey step that failed. `code` is the backend's error code (`code_invalid`,
 * `passkey_unknown`, …) or one of the browser's outcomes: `cancelled` when the person dismissed
 * the prompt or it timed out, `already_registered` when this authenticator already holds a passkey
 * for the account, `not_supported` and `security` when the browser or the page's address can't
 * use passkeys.
 */
export class PasskeyError extends Error
{
    constructor(readonly code: string, message: string)
    {
        super(message);
        this.name = 'PasskeyError';
    }
}

/**
 * Runs one browser passkey prompt and returns its credential. Throws PasskeyError for every way it
 * can end: `cancelled`, `already_registered`, `security`, `not_supported` or `passkey_invalid`.
 */
export async function runCeremony(ceremony: () => Promise<Credential | null>): Promise<PublicKeyCredential>
{
    try
    {
        const credential = await ceremony();
        if (!credential) throw new PasskeyError('cancelled', 'No passkey was chosen.');
        return credential as PublicKeyCredential;
    }
    catch (err)
    {
        if (err instanceof PasskeyError) throw err;
        // The browser reports every outcome as a DOMException; its name is the only signal.
        // NotAllowedError covers both a dismissed prompt and a timeout, which read the same.
        const name = err instanceof DOMException ? err.name : '';
        const code = name === 'NotAllowedError' || name === 'AbortError' ? 'cancelled'
            : name === 'InvalidStateError' ? 'already_registered'
            : name === 'SecurityError' ? 'security'
            : name === 'NotSupportedError' ? 'not_supported'
            : 'passkey_invalid';
        throw new PasskeyError(code, err instanceof Error ? err.message : 'The passkey prompt failed.');
    }
}
