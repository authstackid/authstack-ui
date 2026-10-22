// Builds the admin bundle (Lit inlined — the page stands alone) and assembles dist/admin/: the JS,
// a copy of relayout's CSS and the AuthStack favicon (refreshed from their own repos, not
// duplicated by hand), the hand-authored shell stylesheet and page, and a version stamp. Then
// copies the whole folder into the sibling authstack-dotnet repo, the frozen artifact it embeds
// and serves — same hazard as api/vendor/README.md there: a change made here does nothing until
// this script is rerun and the copy is committed.
import { rollup } from 'rollup';
import resolve from '@rollup/plugin-node-resolve';
import typescript from '@rollup/plugin-typescript';
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, rmSync, cpSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const outDir = join(root, 'dist', 'admin');
const assetsDir = join(outDir, 'assets');

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

rmSync(outDir, { recursive: true, force: true });
mkdirSync(assetsDir, { recursive: true });

// ── JS bundle ────────────────────────────────────────────────────────────────────────────────
const bundle = await rollup({
    input: join(root, 'src', 'admin', 'index.ts'),
    plugins: [
        resolve(),
        typescript({ tsconfig: join(root, 'tsconfig.json'), declaration: false, declarationMap: false }),
    ],
});
await bundle.write({
    file: join(assetsDir, 'admin.js'),
    format: 'iife',
    name: 'AuthStackAdmin',
    sourcemap: true,
});
await bundle.close();

// ── Copied from sibling repos ───────────────────────────────────────────────────────────────────
// authstack-ui sits at authstack/repos/authstack-ui, so three levels up is the folder holding
// relayout and codesense.
const siblings = join(root, '..', '..', '..');
copyFileSync(join(siblings, 'relayout', 'repos', 'relayout', 'dist', 'css', 'relayout.css'), join(assetsDir, 'relayout.css'));
copyFileSync(join(siblings, 'codesense', 'logos', 'dist', 'authstack-favicon.ico'), join(assetsDir, 'authstack-favicon.ico'));

// ── Hand-authored ────────────────────────────────────────────────────────────────────────────
copyFileSync(join(here, 'admin-assets', 'admin.css'), join(assetsDir, 'admin.css'));
copyFileSync(join(here, 'admin-assets', 'index.html'), join(outDir, 'index.html'));

// ── Version stamp ────────────────────────────────────────────────────────────────────────────
// Lets AdminAssetsTests on the authstack-dotnet side notice a forgotten refresh after this
// package's version changes without the copy below being rerun.
writeFileSync(join(outDir, 'version.txt'), `${pkg.version}\n`);

console.log(`Built dist/admin (@authstackid/authstack-ui ${pkg.version})`);

// ── Copy into authstack-dotnet ───────────────────────────────────────────────────────────────
const dotnetTarget = join(root, '..', 'authstack-dotnet', 'src', 'AuthStackId.AuthStack', 'Admin', 'wwwroot');
rmSync(dotnetTarget, { recursive: true, force: true });
mkdirSync(dotnetTarget, { recursive: true });
cpSync(outDir, dotnetTarget, { recursive: true });

console.log(`Copied dist/admin -> ${dotnetTarget}`);
