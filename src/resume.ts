import { authManager, RefreshError } from './auth-manager.js';
import type { PrfOutputHandler } from './prf.js';

let _stopWatching: (() => void) | undefined;

// A resume can fire again while the last check still waits on the backend or the passkey prompt.
let _checking = false;

/**
 * Checks the session each time the page comes back to the foreground. A live session is renewed
 * and nothing shows. An expired one is answered with the passkey prompt when the last sign-in in
 * this browser was by passkey, limited to that passkey, and with `onSignInRequired` otherwise, or
 * when the prompt fails. With `prfOutputHandler`, the passkey that unlocks the page hands over its PRF
 * output, as it does at a sign-in, so an app that seals a key with it gets the key back.
 * Replaces a watch already running, so configure() can call it again.
 */
export function watchResume(onSignInRequired: () => void, prfOutputHandler?: PrfOutputHandler): void
{
    stopWatchingResume();

    const onVisibilityChange = (): void =>
    {
        if (document.visibilityState === 'visible') void checkSession(onSignInRequired, prfOutputHandler);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    _stopWatching = () => document.removeEventListener('visibilitychange', onVisibilityChange);
}

export function stopWatchingResume(): void
{
    _stopWatching?.();
    _stopWatching = undefined;
}

async function checkSession(onSignInRequired: () => void, prfOutputHandler?: PrfOutputHandler): Promise<void>
{
    // Nobody is signed in on this page, so there is nothing to lock.
    if (_checking || !authManager.isAuthenticated) return;

    _checking = true;
    try
    {
        await authManager.refreshTokens();
    }
    catch (err)
    {
        // Only a refused session is an expired one. An offline phone or a backend fault says nothing
        // about whether the session lasted, so it doesn't send the person to sign in.
        if (err instanceof RefreshError && err.status === 401) await unlock(onSignInRequired, prfOutputHandler);
    }
    finally
    {
        _checking = false;
    }
}

async function unlock(onSignInRequired: () => void, prfOutputHandler?: PrfOutputHandler): Promise<void>
{
    // Only the passkey this page was signed in with: on a shared device another person's passkey would
    // otherwise unlock a page that is still showing the first person's data, signed in as the second.
    const credentialId = authManager.lastPasskeyCredentialId;
    if (credentialId)
    {
        try
        {
            await authManager.signInWithPasskey({ credentialId, prfOutputHandler });
            return;
        }
        catch
        {
            // The sign-in can have completed before the failure, when the app's own PRF handler threw.
            // The page has its session back then, and the sign-in screen would only take it away.
            if (authManager.isAuthenticated) return;
            // A dismissed prompt, a passkey that is gone and a backend that can't be reached all
            // leave the session lost, so the sign-in screen below takes over.
        }
    }
    onSignInRequired();
}
