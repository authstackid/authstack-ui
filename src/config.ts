import { authManager } from './auth-manager.js';
import { setMessages, type Messages } from './messages.js';
import { navigate } from './navigate.js';
import type { PrfOutputHandler } from './prf.js';
import { stopWatchingResume, watchResume } from './resume.js';

export interface ProviderConfig {
    id:    string;
    label: string;
    icon?: string | false;
}

// Purely a rendering hint — ignored by auth logic
export interface DividerConfig {
    type:   'divider';
    label?: string;
}

// Mirrors signInItems: id selects the field/button, label overrides its text
export interface RegisterItemConfig {
    id:    'email' | 'name' | 'submit';
    label: string;
}

// When added to signInItems, renders as an inline email form instead of a redirect button.
// label = email input label, placeholder = input placeholder, submitLabel = button text.
export interface MagicLinkConfig {
    id:           'magic-link';
    label?:       string;
    placeholder?: string;
    submitLabel?: string;
}

/**
 * "Sign in with SSO": the person types their address, and the SAML provider whose email domain it is in
 * signs them in. One item for every SAML provider of the app, however many customers it has.
 */
export interface SsoConfig {
    id:           'sso';
    /** The text of the button that opens the address field beside a magic-link item, and the form's accessible name. */
    label?:       string;
    placeholder?: string;
    submitLabel?: string;
}

// When added to signInItems, renders <authstack-passkey-sign-in>: a "Sign in with a passkey" button
// for the browser's own prompt, which can also use a phone's passkey by QR code. It goes beside
// another sign-in method, which proves the address before the person adds a passkey. With a
// magic-link item, the link's email field also offers the passkeys this device holds in its autofill.
// label = the button text.
// prfOutputHandler = called with a passkey's WebAuthn PRF output after a sign-in, when the backend
// has EnablePrf on; it never reaches the backend.
export interface PasskeyConfig {
    id:                'passkey';
    label?:            string;
    prfOutputHandler?: PrfOutputHandler;
}

export interface AuthStackConfig {
    baseUrl:   string;
    mode?:     'spa' | 'hash' | 'mpa';
    redirects: {
        signedIn:   string;
        register:   string;
        registered: string;
        signedOut?: string;
    };
    signInItems:    (ProviderConfig | DividerConfig | MagicLinkConfig | SsoConfig | PasskeyConfig)[];
    registerItems?: RegisterItemConfig[];
    // The wording of the components, by key, in place of the English: one flat map of failure codes
    // (`link_expired`) and `<component>.<what>` keys (`callback.back`). A key left out keeps its
    // English, and a label set on an item above wins over its key. Read when a component renders, so
    // it belongs in the configure() call at start-up.
    messages?: Messages;
    // Check the session when the app comes back to the foreground, for apps that should lock when
    // the user leaves. An expired session opens the passkey prompt for a passkey user and the
    // signedOut page for everyone else. How long a session lasts is the backend's
    // SessionIdleMinutes and SessionAbsoluteMinutes, for every sign-in method.
    reauthOnResume?: boolean;
}

type ResolvedConfig = AuthStackConfig & { mode: 'spa' | 'hash' | 'mpa' };

let _config: ResolvedConfig | null = null;

/**
 * Sets up the components and `authManager`. Call it once when the app starts.
 *
 * @throws {TypeError} When `baseUrl` is missing or not a string, or `messages` is not a flat map of
 *   strings. A plain JS or UMD caller gets no compile error for a misspelled or renamed setting, so
 *   the message names it.
 */
export function configure(config: AuthStackConfig): void
{
    if (typeof config?.baseUrl !== 'string')
    {
        throw new TypeError('AuthStack.configure: baseUrl is required. Give the route prefix the backend maps its AuthStack endpoints to, such as { baseUrl: "/authstack" }.');
    }
    checkMessages(config.messages);

    _config = {
        ...config,
        baseUrl: config.baseUrl.replace(/\/$/, ''),
        mode: config.mode ?? 'spa',
    };
    authManager.configure({ baseUrl: _config.baseUrl });
    setMessages(config.messages);

    if (config.reauthOnResume) watchResume(showSignInScreen, unlockPrfHandler(config));
    else stopWatchingResume();
}

// Keys are flat (`'callback.back'`), and a nested object, which most wording files use, would be read
// as no wording at all and leave the English in place without a word. So a plain JS or UMD caller
// who nests gets told here.
function checkMessages(messages: unknown): void
{
    if (messages === undefined) return;

    if (typeof messages !== 'object' || messages === null || Array.isArray(messages))
    {
        throw new TypeError('AuthStack.configure: messages must be an object of wording by key, such as { link_expired: "This link has expired." }.');
    }

    for (const [key, value] of Object.entries(messages))
    {
        if (value !== undefined && typeof value !== 'string')
        {
            throw new TypeError(`AuthStack.configure: messages.${key} must be a string. The keys are flat, such as "callback.back", not nested objects.`);
        }
    }
}

// The unlock is a passkey sign-in like the one on the page, so the handler the passkey item has for
// that one gets this one's output too.
function unlockPrfHandler(config: AuthStackConfig): PrfOutputHandler | undefined
{
    const passkey = config.signInItems?.find((item): item is PasskeyConfig => 'id' in item && item.id === 'passkey');
    return passkey?.prfOutputHandler;
}

export function getConfig(): ResolvedConfig | null
{
    return _config;
}

// Where a lost session lands: the page signOut() goes to, which is where an app puts its sign-in.
function showSignInScreen(): void
{
    const config = getConfig();
    if (config) navigate(config.redirects.signedOut ?? '/', config.mode);
}

export function getUser() { return authManager.user; }

export function redirectIfSignedIn(): void
{
    const config = getConfig();
    // isAuthenticated, not user: in cookie mode the page holds no access token to read a user from,
    // and only the state knows the session is there.
    if (!config || !authManager.isAuthenticated) return;
    // Replaced, not added: the sign-in page is only passed through, and Back to it would bounce forward again.
    navigate(config.redirects.signedIn, config.mode, { replace: true });
}

/**
 * For a page the browser brought back from its back/forward cache, which has the state it was frozen
 * with: another tab may have signed the person in since, and nothing else asks. Refreshes the session,
 * then sends a signed-in person on. No session, or none the backend could answer for, leaves the
 * person where they are.
 */
export async function redirectIfSignedInAfterRestore(): Promise<void>
{
    try
    {
        await authManager.refreshTokens();
    }
    catch { /* nobody is signed in, or the backend can't say: this page stays */ }
    redirectIfSignedIn();
}

export async function signOut(): Promise<void>
{
    const config = getConfig();
    await authManager.logout();
    navigate(config?.redirects?.signedOut ?? '/', config?.mode ?? 'mpa');
}
