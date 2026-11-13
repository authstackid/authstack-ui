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
    // The test framework imports the test file only after its own setup, so the hook below is in
    // place for every file.
    testRunnerHtml: testFramework => `<html>
    <body>
        <script type="module" src="${testFramework}"></script>
        <script type="module">(${reportElementsAsHtml})();</script>
    </body>
</html>`,
    // Every file finishes in seconds. A runner stuck on a failure it can't report would otherwise
    // wait out the default two minutes before it says so.
    testsFinishTimeout: 30_000,
    browsers: [playwrightLauncher({ product: 'chromium', launchOptions: chromiumLaunchOptions() })],
};

// Runs in the browser. A failed assertion on an element, such as chai-dom's
// `expect(el).to.not.exist`, keeps the element as the error's `actual`, and the runner hangs
// trying to send it back, so the run times out without naming the test. A root hook swaps
// elements for their HTML before the results are collected.
function reportElementsAsHtml()
{
    const reportable = value => value instanceof Element ? value.outerHTML
        : value instanceof Node ? value.textContent
        : Array.isArray(value) || value instanceof NodeList ? Array.from(value, reportable)
        : value;

    window.mocha.rootHooks({
        afterEach()
        {
            const error = this.currentTest?.err;
            if (!error) return;
            error.actual = reportable(error.actual);
            error.expected = reportable(error.expected);
        },
    });
}

// Playwright launches its own Chromium build, which `npx playwright install chromium` downloads.
// Where that build isn't installed but another Chromium is, CHROMIUM_EXECUTABLE_PATH names it.
function chromiumLaunchOptions()
{
    const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH;
    return executablePath ? { executablePath } : {};
}
