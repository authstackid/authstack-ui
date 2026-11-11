import { describe, it, expect } from 'vitest';
import * as esm from '../src/index.js';
import '../src/browser.js';

type Exports = Record<string, unknown>;

const browserGlobal = (globalThis as unknown as { AuthStack: Exports }).AuthStack;
const esmExports = esm as unknown as Exports;

// The browser build registers the components as custom elements, so only the rest is on window.AuthStack.
function isComponent(value: unknown): boolean
{
    return typeof value === 'function' && value.prototype instanceof HTMLElement;
}

const apiNames = Object.keys(esmExports).filter(name => name !== 'AuthStack' && !isComponent(esmExports[name]));

describe('the browser build and the ESM exports', () =>
{
    it('put the same names on window.AuthStack as the ESM build exports apart from the components', () =>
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
