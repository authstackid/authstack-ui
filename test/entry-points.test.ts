import { describe, it, expect } from 'vitest';
import packageJson from '../package.json';

// What each import of the package registers, so an app ships only the components it imports. Vitest gives
// this file a page of its own, so nothing is registered before the first import below.

const TAGS = [
    'authstack-sign-in',
    'authstack-callback',
    'authstack-register',
    'authstack-admin-open',
    'authstack-passkey-sign-in',
    'authstack-passkey-register',
    'authstack-device-manager',
];

// The elements each subpath registers: its own, and the ones it draws.
const REGISTERS: Record<string, string[]> = {
    './sign-in': ['authstack-sign-in', 'authstack-passkey-sign-in'],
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

function registered(): string[]
{
    return TAGS.filter(tag => customElements.get(tag) !== undefined);
}

describe('the package imports', () =>
{
    it('register no element through the main import', async () =>
    {
        await import('../src/index.js');

        expect(registered()).toEqual([]);
    });

    it('register, through each subpath, its component and what it draws, and nothing else', async () =>
    {
        // Imported one after another into the same page, so each import may only add its own elements to
        // what the ones before it registered.
        const expected = new Set<string>();
        for (const subpath of Object.keys(REGISTERS))
        {
            await import(/* @vite-ignore */ sourceOf(subpath));
            REGISTERS[subpath].forEach(tag => expected.add(tag));

            expect(registered(), `after importing ${subpath}`).toEqual(TAGS.filter(tag => expected.has(tag)));
        }
    });
});
