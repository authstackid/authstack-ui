import { playwrightLauncher } from '@web/test-runner-playwright';

export default {
    files: 'test/components/**/*.test.ts',
    nodeResolve: true,
    browsers: [playwrightLauncher({ product: 'chromium' })],
};
