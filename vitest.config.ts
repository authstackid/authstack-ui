import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        environment: 'jsdom',
        include: ['test/auth-manager.test.ts'],
        globals: false,
    },
});
