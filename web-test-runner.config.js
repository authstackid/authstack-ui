import { esbuildPlugin } from '@web/dev-server-esbuild';
import { playwrightLauncher } from '@web/test-runner-playwright';

export default {
    files: 'test/components/**/*.test.ts',
    nodeResolve: true,
    // The tests and the components they import are TypeScript, and the browser cannot load that.
    // The decorator settings must match tsconfig.json: Lit's @customElement is a legacy decorator,
    // and useDefineForClassFields would overwrite accessor state on construction.
    plugins: [
        esbuildPlugin({
            ts: true,
            target: 'es2020',
            tsconfig: 'tsconfig.json',
        }),
    ],
    // Every file finishes in seconds. A runner stuck on a failure it can't report would otherwise
    // wait out the default two minutes before it says so.
    testsFinishTimeout: 30_000,
    browsers: [playwrightLauncher({ product: 'chromium', launchOptions: chromiumLaunchOptions() })],
};

// Playwright launches its own Chromium build, which `npx playwright install chromium` downloads.
// Where that build isn't installed but another Chromium is, CHROMIUM_EXECUTABLE_PATH names it.
function chromiumLaunchOptions()
{
    const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH;
    return executablePath ? { executablePath } : {};
}
