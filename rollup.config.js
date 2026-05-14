import resolve from '@rollup/plugin-node-resolve';
import typescript from '@rollup/plugin-typescript';

// Treat all peer deps and their sub-paths as external so they are never
// bundled into the ESM output. Using a function covers sub-path imports
// like @reduxjs/toolkit/dist/query/... that a plain string array would miss.
const esmExternal = (id) =>
    /^(lit|@lit|@reduxjs\/toolkit|redux|immer|reselect|tslib)/.test(id);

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
            typescript({ tsconfig: './tsconfig.json', declaration: true, declarationDir: 'dist/esm' }),
        ],
    },
    // UMD build (CDN) — bundles everything including lit and RTK
    {
        input: 'src/index.ts',
        output: {
            file: 'dist/umd/authstack-ui.js',
            format: 'umd',
            name: 'AuthStackUI',
            sourcemap: true,
        },
        plugins: [
            resolve(),
            typescript({ tsconfig: './tsconfig.json', declaration: false, declarationMap: false }),
        ],
    },
];
