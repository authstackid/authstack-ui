import { defineConfig } from 'vitest/config';

export default defineConfig({
    // The component sources use `accessor` fields, which vitest's parser can't read until esbuild has
    // lowered them. Tests that import the package entry points load those sources, so lower them to
    // es2020, as web-test-runner.config.js does.
    esbuild: {
        target: 'es2020',
    },
    test: {
        environment: 'jsdom',
        include: ['test/*.test.ts'],
        globals: false,
    },
});
