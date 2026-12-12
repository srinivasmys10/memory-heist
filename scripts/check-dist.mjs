// Post-build checks for the static site in dist/ (run by CI after `npm run build`):
//   - PWA: manifest (standalone, any orientation, 192/512/maskable icons) and service worker
//   - offline: every built asset is in the service worker's precache list
//   - size: total gzipped size under the budget, with the largest files listed
//   - no external resources referenced from index.html or the manifest
// Usage: node scripts/check-dist.mjs [distDir]
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const BUDGET_BYTES = 1.5 * 1024 * 1024;
const PRECACHED = new Set([
  '.js',
  '.css',
  '.html',
  '.svg',
  '.png',
  '.ico',
  '.webmanifest',
  '.woff2',
]);
// The service worker and its Workbox runtime are installed by the browser, not precached.
const NOT_PRECACHED = [/^sw\.js$/, /^workbox-[\w-]+\.js$/];

export function checkDist(dist) {
  const errors = [];
  const notes = [];
  if (!existsSync(dist)) return { errors: [`${dist}/ not found: run npm run build first`], notes };

  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else files.push(relative(dist, full).split(sep).join('/'));
    }
  };
  walk(dist);
  const read = (file) => readFileSync(join(dist, file));

  for (const required of ['index.html', 'sw.js', 'manifest.webmanifest']) {
    if (!files.includes(required)) errors.push(`missing ${required}`);
  }

  // Manifest.
  if (files.includes('manifest.webmanifest')) {
    let manifest = null;
    try {
      manifest = JSON.parse(read('manifest.webmanifest').toString('utf8'));
    } catch {
      errors.push('manifest.webmanifest is not valid JSON');
    }
    if (manifest !== null) {
      if (manifest.display !== 'standalone') errors.push('manifest: display must be "standalone"');
      if (manifest.orientation !== 'any') errors.push('manifest: orientation must be "any"');
      for (const key of ['name', 'short_name', 'start_url', 'theme_color', 'background_color']) {
        if (typeof manifest[key] !== 'string' || manifest[key] === '')
          errors.push(`manifest: ${key} missing`);
      }
      const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
      const has = (size, purpose) =>
        icons.some(
          (i) =>
            String(i.sizes).split(' ').includes(size) &&
            (purpose === undefined || String(i.purpose ?? 'any').includes(purpose)),
        );
      if (!has('192x192')) errors.push('manifest: 192x192 icon missing');
      if (!has('512x512')) errors.push('manifest: 512x512 icon missing');
      if (!has('512x512', 'maskable')) errors.push('manifest: maskable 512x512 icon missing');
      for (const icon of icons) {
        const src = String(icon.src).replace(/^\.?\//, '');
        if (/^[a-z]+:/i.test(src)) errors.push(`manifest: external icon ${icon.src}`);
        else if (!files.includes(src)) errors.push(`manifest: icon file ${icon.src} not in dist`);
      }
    }
  }

  // Service worker precache coverage.
  if (files.includes('sw.js')) {
    const sw = read('sw.js').toString('utf8');
    const expected = files.filter(
      (f) => PRECACHED.has(extname(f)) && !NOT_PRECACHED.some((re) => re.test(f)),
    );
    const missing = expected.filter((f) => !sw.includes(`"${f}"`) && !sw.includes(`'${f}'`));
    if (missing.length > 0)
      errors.push(`not precached (would not work offline): ${missing.join(', ')}`);
    else notes.push(`precache covers all ${expected.length} assets`);
  }

  // External references from the page itself.
  if (files.includes('index.html')) {
    const html = read('index.html').toString('utf8');
    const external = [...html.matchAll(/\s(?:src|href)="((?:https?:)?\/\/[^"]+)"/g)].map(
      (m) => m[1],
    );
    if (external.length > 0)
      errors.push(`index.html references external resources: ${external.join(', ')}`);
  }

  // Size budget (gzip level 9, roughly what static hosts serve).
  const sizes = files
    .filter((f) => !f.startsWith('_') && f !== '.nojekyll')
    .map((f) => {
      const raw = read(f);
      const compressible = !/\.(png|ico|woff2)$/.test(f);
      return {
        file: f,
        raw: raw.length,
        gz: compressible ? gzipSync(raw, { level: 9 }).length : raw.length,
      };
    })
    .sort((a, b) => b.gz - a.gz);
  const total = sizes.reduce((n, s) => n + s.gz, 0);
  const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
  notes.push(`total ${kb(total)} gzipped (budget ${kb(BUDGET_BYTES)}); largest:`);
  for (const s of sizes.slice(0, 6))
    notes.push(`  ${s.file}  ${kb(s.raw)} raw, ${kb(s.gz)} gzipped`);
  if (total > BUDGET_BYTES)
    errors.push(`bundle is ${kb(total)} gzipped, over the ${kb(BUDGET_BYTES)} budget`);

  return { errors, notes };
}

const isMain =
  process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].split(sep).join('/'));
if (isMain) {
  const { errors, notes } = checkDist(process.argv[2] ?? 'dist');
  for (const n of notes) console.log(n);
  if (errors.length > 0) {
    for (const e of errors) console.error(`✗ ${e}`);
    process.exit(1);
  }
  console.log('✓ dist checks passed');
}
