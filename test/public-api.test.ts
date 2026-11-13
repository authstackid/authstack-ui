import { describe, it, expect } from 'vitest';
import * as esm from '../src/index.js';
import '../src/browser.js';
import packageJson from '../package.json';

type Exports = Record<string, unknown>;

const browserGlobal = (globalThis as unknown as { AuthStack: Exports }).AuthStack;
const esmExports = esm as unknown as Exports;

const apiNames = Object.keys(esmExports).filter(name => name !== 'AuthStack');

const packageExports = packageJson.exports as Record<string, { import: string }>;

// The source file behind a subpath of the package, from the built file package.json points it at.
function sourceOf(subpath: string): string
{
    return packageExports[subpath].import.replace(/^\.\/dist\/esm\//, '../src/');
}

describe('the browser build and the ESM exports', () =>
{
    it('put the same names on window.AuthStack as the ESM build exports', () =>
    {
        expect(Object.keys(browserGlobal).sort()).toEqual([...apiNames].sort());
    });

    it.each(apiNames)('share %s', (name) =>
    {
        expect(browserGlobal[name]).toBe(esmExports[name]);
    });

    it('share the AuthStack object itself', () =>
    {
        expect(browserGlobal).toBe(esmExports.AuthStack);
    });

    it.each([
        'configure',
        'getConfig',
        'getUser',
        'redirectIfSignedIn',
        'signOut',
        'authManager',
        'AuthManager',
        'createAuthenticatedFetch',
        'RefreshError',
        'MagicLinkError',
        'PasskeyError',
        'passkeysSupported',
        'conditionalMediationSupported',
        'prfSupported',
        'createPrfCredential',
        'getPrfOutput',
    ])('have %s, which the docs tell people to use', (name) =>
    {
        expect(apiNames).toContain(name);
    });
});

describe('the messages option', () =>
{
    // The wording of the components is one option of configure(), so it reaches an app through the
    // main import and the browser build alike, and no function of its own joins the API.
    const messages = { link_expired: 'Dieser Anmeldelink ist abgelaufen.', 'callback.back': 'Zurück zur Anmeldung' };
    const config = {
        baseUrl: '/authstack',
        redirects: { signedIn: '/', register: '/register', registered: '/' },
        signInItems: [],
        messages,
    };

    it('is taken by configure() of the main import and kept on the configuration', () =>
    {
        esm.configure(config);

        expect(esm.getConfig()?.messages).toEqual(messages);
    });

    it('is taken by configure() of window.AuthStack too', () =>
    {
        (browserGlobal.configure as typeof esm.configure)(config);

        expect((browserGlobal.getConfig as typeof esm.getConfig)()?.messages).toEqual(messages);
    });

    it('adds no function to the API: the names are the ones the docs list', () =>
    {
        expect(apiNames).not.toContain('message');
        expect(apiNames).not.toContain('setMessages');
        expect(apiNames).not.toContain('messages');
    });
});

describe('the components', () =>
{
    it('are not exported by the main import', () =>
    {
        const components = Object.keys(esmExports).filter(name => typeof esmExports[name] === 'function' && (esmExports[name] as { prototype: unknown }).prototype instanceof HTMLElement);

        expect(components).toEqual([]);
    });

    it('each have a subpath, and nothing else does', () =>
    {
        expect(Object.keys(packageExports).sort()).toEqual([
            '.',
            './admin-open',
            './callback',
            './device-manager',
            './passkey-register',
            './passkey-sign-in',
            './register',
            './sign-in',
        ]);
    });

    it.each([
        ['./sign-in', 'AuthStackSignIn', 'authstack-sign-in'],
        ['./callback', 'AuthStackCallback', 'authstack-callback'],
        ['./register', 'AuthStackRegister', 'authstack-register'],
        ['./admin-open', 'AuthStackAdminOpen', 'authstack-admin-open'],
        ['./passkey-sign-in', 'AuthStackPasskeySignIn', 'authstack-passkey-sign-in'],
        ['./passkey-register', 'AuthStackPasskeyRegister', 'authstack-passkey-register'],
        ['./device-manager', 'AuthStackDeviceManager', 'authstack-device-manager'],
    ])('%s exports %s and registers it as <%s>, which the docs tell people to import', async (subpath, className, tag) =>
    {
        const module = await import(/* @vite-ignore */ sourceOf(subpath)) as Exports;

        expect(module[className]).toBeTypeOf('function');
        expect(customElements.get(tag)).toBe(module[className]);
    });
});
