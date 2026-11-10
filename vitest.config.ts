import { defineConfig } from 'vitest/config';

export default defineConfig({
    // Importing the package entry points loads the Lit components, whose `accessor` fields the
    // parser behind vitest reads only once esbuild has lowered them, as web-test-runner.config.js does.
    esbuild: {
        target: 'es2020',
    },
    test: {
        environment: 'jsdom',
        include: ['test/*.test.ts'],
        globals: false,
    },
});
