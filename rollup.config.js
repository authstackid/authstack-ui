import resolve from '@rollup/plugin-node-resolve';
import terser from '@rollup/plugin-terser';
import typescript from '@rollup/plugin-typescript';

// Treat all peer deps and their sub-paths as external so they are never
// bundled into the ESM output. Using a function covers sub-path imports
// like @reduxjs/toolkit/dist/query/... that a plain string array would miss.
const esmExternal = (id) =>
    /^(lit|@lit|tslib)/.test(id);

/** @type {import('rollup').RollupOptions[]} */
export default [
    // ESM build (npm)
    {
        input: 'src/index.ts',
        external: esmExternal,
        output: {
            dir: 'dist/esm',
            format: 'esm',
            sourcemap: true,
            preserveModules: true,
        },
        plugins: [
            resolve(),
            // tsconfig.esm.json starts from the entry points, so the declarations cover what this build ships and
            // nothing else: not the admin pages, which are a bundle of their own (build:admin), nor browser.ts.
            typescript({ tsconfig: './tsconfig.esm.json', declaration: true, declarationDir: 'dist/esm' }),
        ],
    },
    // IIFE build (CDN/browser) — window.AuthStack is the flat public API object
    {
        input: 'src/browser.ts',
        output: {
            file: 'dist/umd/authstack-ui.js',
            format: 'iife',
            sourcemap: true,
        },
        plugins: [
            resolve(),
            typescript({ tsconfig: './tsconfig.json', declaration: false, declarationMap: false }),
            terser({ ecma: 2020, format: { comments: false } }),
        ],
    },
];
