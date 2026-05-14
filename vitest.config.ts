import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        environment: 'jsdom',
        include: ['test/store/**/*.test.ts'],
        globals: false,
    },
});
