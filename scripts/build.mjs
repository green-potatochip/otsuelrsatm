import { renderExperiments } from './experiments.mjs';
import { build } from 'vite';
import { mkdir, readFile, writeFile, copyFile, cp, access, readdir, unlink } from 'node:fs/promises';
import { resolve, join, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const data = resolve(root, 'data');
const manifest = JSON.parse(await readFile(join(data, 'manifest.json'), 'utf8'));
const paper = JSON.parse(await readFile(join(root, 'paper-metrics.json'), 'utf8'));

// The archived catalog and its measurements belong to the original 3D runs.
// Verify them in place. The manuscript charts use paper-metrics.json separately.
const hash = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 12);
const catalog = await readFile(join(root, 'source/src/replayCatalog.ts'), 'utf8');
for (const group of ['', ...manifest.sequences.map(entry => entry.name)]) {
  const folder = resolve(data, group);
  if (folder !== data && !folder.startsWith(data + sep)) throw new Error('Invalid replay path');
  const files = group ? ['manifest.json', 'overview.json.gz', 'features.optimized_uwb.json.gz']
    : ['manifest.json', 'results.json'];
  for (const name of files) await access(join(folder, name));
  const prefix = group ? 'replay-' : 'catalog-';
  const bundles = (await readdir(folder)).filter(name => name.startsWith(prefix) && name.endsWith('.js'));
  if (bundles.length !== 1) throw new Error('Expected one replay bundle for ' + (group || 'catalog'));
  const [name] = bundles;
  const path = './data/' + (group ? group + '/' : '') + name;
  if (name !== prefix + hash(await readFile(join(folder, name))) + '.js' || !catalog.includes(JSON.stringify(path))) {
    throw new Error('Replay bundle does not match the catalog: ' + name);
  }
}

const require = createRequire(import.meta.url);
const tsc = join(dirname(require.resolve('typescript/package.json')), 'bin/tsc');
const check = spawnSync(process.execPath, [tsc, '-p', join(root, 'tsconfig.json')], { stdio: 'inherit' });
if (check.status !== 0) process.exit(check.status ?? 1);

const dist = join(root, 'dist');
await build({
  configFile: false, root: join(root, 'source'), base: './', publicDir: false,
  build: { outDir: dist, emptyOutDir: true, chunkSizeWarningLimit: 900, minify: true,
    lib: { entry: join(root, 'source/src/main.ts'), name: 'OurSlam', formats: ['iife'], fileName: () => 'app.js', cssFileName: 'style' },
  },
});
const js = await readFile(join(dist, 'app.js'));
const css = await readFile(join(dist, 'style.css'));
const jsName = 'app-' + hash(js) + '.js', cssName = 'style-' + hash(css) + '.css';
const assets = join(root, 'assets');
await mkdir(assets, { recursive: true });
for (const name of await readdir(assets)) {
  if (/^(?:index-|dataWorker-|favicon-|app-|style-)/.test(name)) await unlink(join(assets, name));
}
await writeFile(join(assets, jsName), js);
await writeFile(join(assets, cssName), css);
let html = await readFile(join(root, 'source/index.html'), 'utf8');
html = renderExperiments(html, paper).replace('</head>', '  <link rel="stylesheet" href="./assets/' + cssName + '">\n</head>')
  .replace(/<script type="module" src="\.\/src\/main\.ts"><\/script>/, '<script defer src="./assets/' + jsName + '"></script>');
await writeFile(join(root, 'index.html'), html);
await cp(data, join(dist, 'data'), { recursive: true });
await cp(assets, join(dist, 'assets'), { recursive: true });
await writeFile(join(dist, 'index.html'), html);
await copyFile(join(root, 'source/favicon.svg'), join(dist, 'favicon.svg'));
await copyFile(join(dist, 'favicon.svg'), join(root, 'favicon.svg'));
console.log('Built ' + manifest.sequences.length + ' sandbox-compatible replay sequences.');
