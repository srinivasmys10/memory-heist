# Deploying Memory Heist

Memory Heist is a static site: `npm run build` writes everything to `dist/`. No server code, no
environment secrets, no runtime network calls (the security policy in `public/_headers` enforces
`connect-src 'self'`).

> **Saves are per browser and per origin.** localStorage belongs to one exact origin
> (scheme + host + port). Moving the game to another domain, or changing the GitHub Pages
> repository name, starts players with an empty save. Pick the final domain before you share the
> game, and point players to **Profile > Export save / Import save** to move progress between
> devices, browsers or domains. Service-worker updates never touch saves.

## Cloudflare Pages (recommended)

1. Push the repository to GitHub or GitLab.
2. Cloudflare dashboard > **Workers & Pages** > **Create** > **Pages** > **Connect to Git**, and pick
   the repository.
3. Build settings:
   - Framework preset: **None** (or Vite)
   - Build command: `npm run build`
   - Build output directory: `dist`
   - Environment variable: `NODE_VERSION` = `24` (the build image also reads `.nvmrc`)
4. Save and deploy. Every push to the production branch redeploys; pull requests get preview URLs.
5. Optional: **Custom domains** > add your domain. Do this before players build up saves (see
   above).

`public/_headers` is copied into `dist/` and applied by Cloudflare:

- `index.html`, `sw.js`, `workbox-*.js` and the manifest are revalidated on every load, so updates
  arrive promptly; content-hashed files in `assets/` are cached for a year.
- Content-Security-Policy allows only same-origin scripts, workers and connections. If a
  browser console ever shows a CSP violation after a dependency upgrade, change the header name to
  `Content-Security-Policy-Report-Only` temporarily and report the violation.

Deploying from your machine instead (optional):

```bash
npm run build
npx wrangler pages deploy dist --project-name memory-heist
```

## GitHub Pages (alternative)

Project sites are served from `https://<user>.github.io/<repo>/`, so the build needs that base
path. `vite.config.ts` reads it from `BASE_PATH`:

```bash
BASE_PATH=/memory-heist/ npm run build   # replace memory-heist with the repository name
```

With the included workflow:

1. Repository **Settings > Pages > Build and deployment > Source: GitHub Actions**.
2. **Actions > Deploy to GitHub Pages > Run workflow** (or uncomment `push:` in
   `.github/workflows/deploy-github-pages.yml` to deploy on every push to `main`).
3. The workflow sets `BASE_PATH=/<repo>/` automatically. For a custom domain, set it to `/`.

Notes:

- `_headers` is ignored by GitHub Pages (it can't set custom headers), so there is no CSP there and
  caching uses GitHub's defaults (10 minutes). The service worker still makes the game work
  offline and picks up updates.
- Renaming the repository changes the origin path. Players keep their saves only if the origin
  (`<user>.github.io`) stays the same, but the app's scope changes, so they would reinstall it.

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request:
`npm ci`, `npm run lint`, `npm run format:check`, `npm test`, `npm run build`,
`npm run check:dist`. Locally, `npm run verify` runs the same sequence.

`npm run check:dist` (scripts/check-dist.mjs) fails the build if:

- the manifest is missing `standalone`, `orientation: any`, or the 192, 512 and maskable icons;
- any built file is missing from the service worker precache (it would not work offline);
- `index.html` references anything on another origin;
- the total gzipped size exceeds 1.5 MB.

## Icons

`public/icon.svg` is the source. `npm run icons` regenerates the PNG icons in `public/` with
`@vite-pwa/assets-generator` (config in `pwa-assets.config.mjs`). The generated files are
committed, so builds do not depend on the generator.
