import { describe, it, expect, vi, afterEach } from 'vitest';
import packageJson from '../package.json';

// What each import of the package registers, so an app ships only the components it imports. Each case loads its
// import into a fresh module graph and records the elements it defines.

// The elements each subpath registers: its own, and the ones it draws.
const REGISTERS: Record<string, string[]> = {
    './sign-in': ['authstack-passkey-sign-in', 'authstack-sign-in'],
    './callback': ['authstack-callback'],
    './register': ['authstack-register'],
    './admin-open': ['authstack-admin-open'],
    './passkey-sign-in': ['authstack-passkey-sign-in'],
    './passkey-register': ['authstack-passkey-register'],
    './device-manager': ['authstack-device-manager'],
};

const packageExports = packageJson.exports as Record<string, { import: string }>;

function sourceOf(subpath: string): string
{
    return packageExports[subpath].import.replace(/^\.\/dist\/esm\//, '../src/');
}

// Loads the module afresh, with customElements.define recording the tags in place of defining them, so an element
// an earlier case loaded is counted again.
async function definedBy(source: string): Promise<string[]>
{
    vi.resetModules();
    const defined: string[] = [];
    vi.spyOn(customElements, 'define').mockImplementation(name => { defined.push(name); });
    await import(/* @vite-ignore */ source);
    return defined.sort();
}

describe('the package imports', () =>
{
    afterEach(() =>
    {
        vi.restoreAllMocks();
    });

    it('register no element through the main import', async () =>
    {
        expect(await definedBy('../src/index.js')).toEqual([]);
    });

    it('have a case below for each subpath', () =>
    {
        expect(Object.keys(packageExports).filter(subpath => subpath !== '.').sort()).toEqual(Object.keys(REGISTERS).sort());
    });

    it.each(Object.entries(REGISTERS))('register, through %s, %j and nothing else', async (subpath, tags) =>
    {
        expect(await definedBy(sourceOf(subpath))).toEqual(tags);
    });
});
