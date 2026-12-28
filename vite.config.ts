import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';
import { execSync } from 'child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PLACES, EDITION } from './src/voyage/places';

const host = process.env.TAURI_DEV_HOST;
// Zero deliberately keeps saved orbits on offline installations.
const evictHours = Number(process.env.VITE_TLE_CACHE_EVICT_AGE_H?.trim() || 24);

function git(cmd: string): string {
  try { return execSync(`git ${cmd}`, { encoding: 'utf-8' }).trim(); }
  catch { return ''; }
}

const commitHash = git('rev-parse --short HEAD');
const commitDate = git('log -1 --format=%ci');

// Absolute origin for og: tags. On Vercel this resolves to the project's
// production domain automatically, so the tags follow a custom domain when
// one is attached. Falls back to relative URLs locally.
const siteUrl =
  process.env.VITE_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : '');

function buttplugWasmPlugin() {
  const VIRTUAL_ENV = '\0wasm-env';
  const VIRTUAL_WS = '\0stub-ws';
  return {
    name: 'buttplug-wasm-stubs',
    resolveId(id: string) {
      if (id === 'env') return VIRTUAL_ENV;
      if (id === 'ws') return VIRTUAL_WS;
    },
    load(id: string) {
      if (id === VIRTUAL_ENV) return 'export function now() { return performance.now(); }';
      if (id === VIRTUAL_WS) return 'export const WebSocket = globalThis.WebSocket;';
    },
  };
}

// The Moon base (moon/, see its README) is another project taken in whole: a page of its own in this
// build, at /moon/base.html, which the app shows in a frame as the ground under the Moon's pole. /moon is
// the app. It needs a newer three.js than the app, which is installed as three-moon.
const root = import.meta.dirname;
const isMoon = (file: string) => file.startsWith(`${root}/moon/`) || /\/node_modules\/(three-moon|simplex-noise)\//.test(file);
const moonDir = (files: string[]) => (files.some((f) => isMoon(path.resolve(root, f))) ? 'assets/moon' : 'assets');

function moonPage(): Plugin {
  // Match the public routes in vercel.json, including frames in already open tabs.
  const serve = (preview: boolean) => ({ middlewares }: ViteDevServer | PreviewServer) => {
    middlewares.use((req, _res, next) => {
      req.url = req.url
        ?.replace(/^\/moon\/?(?=\?|$)/, preview ? '/moon.html' : '/index.html')
        .replace(/^\/moon\/(?:base|index)\.html(?=\?|$)/, preview ? '/moon/base.html' : '/moon/index.html');
      next();
    });
  };
  return {
    name: 'moon-page',
    enforce: 'pre',
    resolveId(id, importer, options) {
      if (!importer || !isMoon(importer)) return;
      if (/^three(\/|$)/.test(id)) return this.resolve(id.replace('three', 'three-moon'), importer, { ...options, skipSelf: true });
      // Vite's own helpers would go into a file that both pages load. With a copy here, the app's files stay as they were.
      const helper = id.match(/^\0?vite\/(preload-helper|modulepreload-polyfill)/);
      if (helper) return `\0moon/${helper[1]}.js`;
    },
    async load(id) {
      if (id.startsWith('\0moon/')) return (await this.load({ id: id.replace('moon', 'vite') })).code;
    },
    configureServer: serve(false),
    configurePreviewServer: serve(true),
    // A static directory index takes precedence over the /moon and /moon/
    // rewrites on Vercel and would open the base outside the world.
    writeBundle({ dir = 'dist' }) {
      fs.renameSync(path.join(dir, 'moon/index.html'), path.join(dir, 'moon/base.html'));
    },
    // Everybody's licence goes along with what they made.
    generateBundle() {
      const licences = {
        'moon-base-explorer': 'moon/LICENSE',
        three: 'node_modules/three-moon/LICENSE',
        'simplex-noise': 'node_modules/simplex-noise/LICENSE',
        Inter: 'moon/src/fonts/Inter-LICENSE.txt',
        SpaceGrotesk: 'moon/src/fonts/SpaceGrotesk-LICENSE.txt',
      };
      for (const [name, file] of Object.entries(licences)) this.emitFile({ type: 'asset', fileName: `moon/licenses/${name}.txt`, source: fs.readFileSync(path.join(root, file)) });
    },
  };
}

// Match only app documents. Embedded pages, API calls and missing assets
// must never get the app shell as a substitute.
const appNavigation = ({ request, url }: { request: Request; url: URL }) => {
  if (request.mode !== 'navigate' || url.origin !== location.origin) return false;
  const { pathname, searchParams } = url;
  // /s normally redirects to the app. Offline the same design can be decoded in place.
  if (pathname === '/s') return !!searchParams.get('d');
  return /^\/(index\.html|command(?:\.html|\/)?|starship\/?|earth\/?|roman\/?|catch\/?|moon\/?)?$/i.test(pathname)
    || /^\/(sky|found)(?:\/[a-z0-9]+)?\/?$/i.test(pathname);
};

// Workbox serializes the hooks independently. Share a lazy lookup through
// its per-request state so successful navigations never open the precache.
type NavigationState = { state?: { shell?: () => Promise<Response | undefined> } };
const offlinePages = {
  handlerWillStart: async ({ request, state }: NavigationState & { request: Request }) => {
    if (!state) return;
    state.shell = async () => {
      const command = /^\/command/i.test(new URL(request.url).pathname);
      // Limit ignoreSearch to this worker's precache. Workbox stores the
      // revision in the query and removes old revisions on activation.
      const scope = new URL('./', location.href).href;
      const cacheName = (await caches.keys()).find(name =>
        name.startsWith('workbox-precache-') && name.endsWith('-' + scope));
      if (!cacheName) return;
      const shell = command ? '/offline/command.html' : '/offline/index.html';
      return caches.match(shell, { cacheName, ignoreSearch: true });
    };
  },
  // NetworkFirst only falls back for rejected fetches and timeouts. Check
  // the final response too, including the browser's navigation preload.
  handlerWillRespond: async ({ response, state }: NavigationState & { response: Response }) => {
    if (response.status < 500 && response.status !== 408 && response.status !== 429) return response;
    return (await state?.shell?.().catch(() => undefined)) ?? response;
  },
  // A unique design or mission link otherwise stores yet another copy of
  // the same HTML. Keep the installed shells as the only offline app pages.
  cacheWillUpdate: async ({ response }: { response: Response }) =>
    response.status === 200 && !response.headers.get('content-type')?.includes('text/html') ? response : null,
  // On first install there is no pages-cache entry. On an update an older
  // one can reference deleted assets. Prefer the current shell in either case.
  cachedResponseWillBeUsed: async ({ state, cachedResponse }: NavigationState & { cachedResponse?: Response }) => {
    if (cachedResponse && !cachedResponse.headers.get('content-type')?.includes('text/html')) return cachedResponse;
    return state?.shell?.();
  },
};

// Automatic quality installs the full country outlines. A phone still asks
// for the smaller grid. Only on a cache and network miss, simplify the
// installed copy here so the renderer receives its usual lite geometry.
const offlineCountries = {
  handlerDidError: async ({ request }: { request: Request }) => {
    if (request.url !== location.origin + '/data/countries-110m.lite.json') return;
    // Workbox emits each plugin function separately, without module helpers.
    const scope = new URL('./', location.href).href;
    const cacheName = (await caches.keys()).find(name =>
      name.startsWith('workbox-precache-') && name.endsWith('-' + scope));
    if (!cacheName) return;
    const full = await caches.match('/data/countries-110m.json', { cacheName, ignoreSearch: true });
    if (!full) return;
    const grid = await full.json();
    for (const { geometry } of grid.features) {
      // The shipped lite file keeps every third vertex and every endpoint.
      geometry.coordinates = geometry.coordinates.map((arc: number[][]) =>
        arc.filter((_, i) => i % 3 === 0 || i === arc.length - 1));
    }
    return new Response(JSON.stringify(grid), { headers: { 'Content-Type': 'application/json' } });
  },
};

// All nine places together use 416 medium tiles, 69 scene files, 59
// optional close-ups and star lists, plus the ship. Keep the existing cache
// across upgrades. Old editions age out under the same entry limit.
const voyageCache = {
  cacheName: 'voyage-cache',
  expiration: { maxEntries: 550, purgeOnQuotaError: true },
  plugins: [{
    // A missing asset may be rewritten to an HTML document by the host.
    cacheWillUpdate: async ({ response }: { response: Response }) =>
      response.status === 200 && !response.headers.get('content-type')?.includes('text/html') ? response : null,
    cachedResponseWillBeUsed: async ({ cachedResponse }: { cachedResponse?: Response }) =>
      cachedResponse?.headers.get('content-type')?.includes('text/html') ? undefined : cachedResponse,
  }],
};

export default defineConfig({
  clearScreen: false,
  define: {
    __COMMIT_HASH__: JSON.stringify(commitHash),
    __COMMIT_DATE__: JSON.stringify(commitDate),
    __FORCED_TEXTURE_QUALITY__: JSON.stringify(process.env.VITE_TEXTURE_QUALITY || ''),
    __DATA_MIRROR__: JSON.stringify(process.env.VITE_DATA_MIRROR || ''),
    __CELESTRAK_BASE__: JSON.stringify(process.env.VITE_CELESTRAK_BASE || ''),
    __SATNOGS_BASE__: JSON.stringify(process.env.VITE_SATNOGS_BASE || ''),
    __TLE_CACHE_MAX_AGE_H__: JSON.stringify(Number(process.env.VITE_TLE_CACHE_MAX_AGE_H) || 1),
    __TLE_CACHE_EVICT_AGE_H__: JSON.stringify(Number.isFinite(evictHours) && evictHours >= 0 ? evictHours : 24),
    __FEEDBACK_TOYS__: JSON.stringify(process.env.VITE_FEEDBACK_TOYS !== 'false'),
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    watch: { ignored: ['**/src-tauri/**'] },
    // `vite dev` cannot run the serverless functions in api/. Point them at a
    // deployment so the Designer works locally without `vercel dev`, which
    // proxies every texture and data file and takes minutes to boot.
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET || 'https://orbital-works.vercel.app',
        changeOrigin: true,
        secure: true,
      },
    },
  },
  build: {
    rollupOptions: {
      input: { index: path.join(root, 'index.html'), moon: path.join(root, 'moon/index.html') },
      output: {
        manualChunks: {
          three: ['three'],
          'three-moon': ['three-moon'],
        },
        entryFileNames: ({ moduleIds }) => `${moonDir(moduleIds)}/[name]-[hash].js`,
        chunkFileNames: ({ moduleIds }) => `${moonDir(moduleIds)}/[name]-[hash].js`,
        assetFileNames: ({ originalFileNames }) => `${moonDir(originalFileNames)}/[name]-[hash][extname]`,
      },
    },
  },
  // The dev server files what it finds under the name in the import, so the `three` of the Moon base would
  // take the place of the app's: that page is left out of the search, and its two packages come as they are.
  optimizeDeps: {
    entries: ['**/*.html', '!moon/**'],
    exclude: ['three-moon', 'simplex-noise'],
  },
  plugins: [
    moonPage(),
    {
      name: 'html-texture-quality',
      transformIndexHtml(html) {
        return html
          .replace(/__OW_TEXTURE_QUALITY__/g, process.env.VITE_TEXTURE_QUALITY || '')
          .replace(/__SITE_URL__/g, siteUrl);
      },
    },
    {
      // A second copy of the page for orbital-works.vercel.app/command (see the
      // rewrite in vercel.json), so a shared link to the game gets the game's
      // own title, description and card. The app reads the path and opens it.
      name: 'command-page',
      apply: 'build',
      writeBundle(options) {
        const dir = options.dir || 'dist';
        const src = path.join(dir, 'index.html');
        if (!fs.existsSync(src)) return;
        const title = 'Command: run a satellite on the live Earth';
        const desc = 'A space operations game on the real globe. Launch an imaging satellite, talk to it only when your ground stations can see it, and outwit a hostile inspector. Free, in your browser.';
        const meta = (attr: string, key: string, value: string) => (html: string) =>
          html.replace(new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(")`), `$1${value}$2`);
        const steps = [
          (html: string) => html.replace(/<title>[^<]*<\/title>/, `<title>${title} · Orbital Works</title>`),
          meta('name', 'description', desc),
          meta('property', 'og:title', title),
          meta('property', 'og:description', desc),
          meta('property', 'og:image', `${siteUrl}/command-og.jpg?v=2`),
          meta('property', 'og:url', `${siteUrl}/command`),
          // The story's display faces are not used by the game.
          (html: string) => html.replace(/\s*<link rel="preload" href="\/fonts\/(instrument-serif|geist)[^>]*>/g, ''),
        ];
        const index = fs.readFileSync(src, 'utf8');
        const command = steps.reduce((html, step) => step(html), index);
        fs.writeFileSync(path.join(dir, 'command.html'), command);

        // And one for each of Roman's pictures (/sky, /sky/orion), with what it shows first already on its way.
        const sky = (file: string, url: string, title: string, desc: string, image: string, first: string[]) => fs.writeFileSync(path.join(dir, file), [
          (html: string) => html.replace(/<title>[^<]*<\/title>/, `<title>${title} · Orbital Works</title>`), meta('name', 'description', desc), meta('property', 'og:title', title), meta('property', 'og:description', desc), meta('property', 'og:image', `${siteUrl}${image}`), meta('property', 'og:url', `${siteUrl}${url}`),
          (html: string) => html.replace('</title>', `</title>${first.map((f) => `\n  <link rel="preload" href="${f}" as="image">`).join('')}`),
        ].reduce((html, step) => step(html), index));
        sky('sky.html', '/sky', 'Fly into deep space', 'The Pillars of Creation, the Christmas Tree, and the first pictures of NASA’s newest space telescope. Each one is a place now. Fly Starship through it, against the clock. Free, in your browser.', `/voyage/og.jpg?v=${EDITION}`, []);
        // And the catch, which opens on the front door's own picture of the pad.
        fs.writeFileSync(path.join(dir, 'catch.html'), [(html: string) => html.replace(/<title>[^<]*<\/title>/, '<title>Catch · Orbital Works</title>'), ...[['name', 'description'], ['property', 'og:description']].map(([a, k]) => meta(a, k, 'Super Heavy comes home at 200 metres a second, then Starship falls out of the sky on her belly. Bring them both back to the tower. Free, in your browser.')), meta('property', 'og:title', 'Catch'), meta('property', 'og:image', `${siteUrl}/catch-og.jpg`), meta('property', 'og:url', `${siteUrl}/catch`)].reduce((html, step) => step(html), index));
        // The Moon, and Roman.
        sky('moon.html', '/moon', 'Down to the Moon', 'Fly out to the Moon and down to NASA’s planned base at its south pole. Land Starship there by hand, or take a rover out. Free, in your browser. Fan-made, not affiliated with NASA.', '/moon/social-card.jpg', []);
        for (const p of PLACES) sky(`sky-${p.id}.html`, `/sky/${p.id}`, `${p.name}, from the inside`, `${p.line} ${p.whose ?? 'One of the Roman space telescope’s first pictures'}, as a place to fly Starship through, against the clock. Free, in your browser.`, `/voyage/${p.id}/og.jpg?v=${EDITION}`, [`/voyage/${p.id}/picture.webp?v=${EDITION}`, `/voyage/${p.id}/${p.id === 'betacar' ? 'gas' : 'ground'}.webp?v=${EDITION}`]);

        // The same pictures with what people have found in them (/found, /found/lmc).
        const found = JSON.parse(fs.readFileSync(path.join(root, 'src/voyage/found.json'), 'utf8')) as { places: Record<string, { line: string; finds: { title: string }[] }> };
        sky('found.html', '/found', 'What people have found in Roman’s first pictures', 'Seventeen thousand stars caught changing in one night. Galaxies pulled out of shape. A star that became fourteen times brighter. All found by people, in the first pictures of NASA’s newest space telescope, and each at its own place in them. Go and look. Free, in your browser.', `/voyage/lmc/found/og.jpg?v=${EDITION}`, []);
        for (const [id, f] of Object.entries(found.places)) { const p = PLACES.find((x) => x.id === id)!; sky(`found-${id}.html`, `/found/${id}`, `What people found in the ${p.name.replace(/^The /, '')}`, `${f.line} Each one is at its own place in the Roman space telescope’s picture, and Starship takes you there. Free, in your browser.`, `/voyage/${id}/found/og.jpg?v=${EDITION}`, [`/voyage/${id}/picture.webp?v=${EDITION}`, `/voyage/${id}/ground.webp?v=${EDITION}`]); }

        // Precache separate copies so ordinary URLs never become cache-first.
        fs.mkdirSync(path.join(dir, 'offline'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'offline/index.html'), index);
        fs.writeFileSync(path.join(dir, 'offline/command.html'), command);
      },
    },
    {
      // The dev proxy sends /api to production, which only has the functions
      // already deployed. Serve the telemetry feed from this checkout instead,
      // held for 90 s like the edge holds it, so reloads don't hit SatNOGS.
      name: 'local-api-telemetry',
      apply: 'serve',
      configureServer(server) {
        let held: { at: number; status: number; body: Buffer } | null = null;
        server.middlewares.use('/api/telemetry', async (_req, res) => {
          try {
            if (!held || Date.now() - held.at > 90_000) {
              const mod = await server.ssrLoadModule('/api/telemetry.ts');
              const r: Response = await mod.default.fetch();
              held = { at: Date.now(), status: r.status, body: Buffer.from(await r.arrayBuffer()) };
            }
            res.statusCode = held.status;
            res.setHeader('Content-Type', 'application/json');
            res.end(held.body);
          } catch (e) {
            res.statusCode = 500;
            res.end(String(e));
          }
        });
      },
    },
    buttplugWasmPlugin(),
    svelte(),
    VitePWA({
      injectRegister: false,
      manifest: {
        name: 'Orbital Works',
        short_name: 'Orbital Works',
        description: 'Launch Starship, catch her on the way home, land on the Moon and fly into NASA’s pictures, around a live globe of thousands of real satellites.',
        theme_color: '#101010',
        background_color: '#101010',
        display: 'standalone',
        icons: [
          { src: '/textures/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/textures/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/textures/icons/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: '/textures/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ]
      },
      workbox: {
        clientsClaim: true,
        // Activation retires the previous build's lazy modules. Let the
        // browser wait until the tabs using those modules have closed.
        skipWaiting: false,
        globPatterns: [
          '**/*.{js,css,png,jpg,ttf,json}', 'offline/*.html',
          'starship-pad*.webp', 'places.webp', 'fonts/{geist-var,instrument-serif-*}-latin.woff2',
          // The tracker tries these small maps when the full images fail.
          'textures/earth/{color,clouds,night}.lite.webp', 'textures/moon/color.lite.webp', 'textures/stars.lite.webp',
        ],
        // Use the exact versioned URLs requested in index.html and roman/ephem.ts.
        // Other queries (including design links and missions) stay distinct.
        modifyURLPrefix: {
          'places.webp': 'places.webp?v=2',
          'data/deep-space.json': 'data/deep-space.json?v=20261225b',
        },
        globIgnores: [
          '**/textures/icons/**',
          // Only for link previews
          '*og.jpg',
          '**/buttplug_wasm*',
          // 27 MB, only for those who open it
          '**/starship-evolution/**',
          // Roman's pictures, each only when it is flown
          '**/voyage/**',
          // The Moon base, only for those who go there
          'moon/**',
          'assets/moon/**',
          // In lite mode, don't precache full-size country grid
          ...(process.env.VITE_TEXTURE_QUALITY === 'lite' ? ['**/countries-110m.json'] : ['**/countries-110m.lite.json']),
          // Never precache elevation.bin (18MB, loaded lazily and skipped in lite)
          '**/elevation.bin',
        ],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // Even a denied fallback tries to bind the unprecached index.html
        // at startup and throws before the NetworkFirst routes can register.
        navigationPreload: true,
        navigateFallback: null,
        runtimeCaching: [
          {
            // Network HTML in a newer tab can already use a waiting build.
            // Its hashed chunks live in the same precache but aren't in the
            // active worker's manifest. Match only exact, immutable URLs.
            urlPattern: ({ request, url, sameOrigin }) => sameOrigin && request.mode !== 'navigate'
              && !url.search && /^\/assets\/[^/]+-[\w-]{8}\.(js|css)$/.test(url.pathname),
            handler: async ({ request }) => {
              try {
                const scope = new URL('./', location.href).href;
                const cacheName = (await caches.keys()).find(name =>
                  name.startsWith('workbox-precache-') && name.endsWith('-' + scope));
                const cached = cacheName && await caches.match(request, { cacheName });
                if (cached) return cached;
              } catch { /* Storage can become unavailable while the tab is open. */ }
              return fetch(request);
            },
          },
          {
            // The Moon base, in its frame, has no copy here: always the network, and no answer without one.
            urlPattern: ({ request, url }) => request.mode === 'navigate' && /^\/moon\/./.test(url.pathname),
            handler: 'NetworkOnly',
          },
          {
            // Prefer the network and its preload so deploys take effect immediately.
            urlPattern: appNavigation,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'pages-cache',
              // Long enough for a phone on a cell network: a page served from
              // the cache after a deploy asks for code that no longer exists.
              networkTimeoutSeconds: 5,
              plugins: [offlinePages],
            },
          },
          {
            // Preserve the existing navigation policy for other documents.
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: { cacheName: 'pages-cache', networkTimeoutSeconds: 5 },
          },
          // The TLE loader tracks satellite data age in IndexedDB. A second
          // CelesTrak cache would pass old data back as a fresh network result.
          {
            urlPattern: /\/data\//,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'data-cache',
              plugins: [offlineCountries],
            }
          },
          {
            // The edition changes with the photographs and terrain. Reuse
            // those exact files without re-fetching them on every trip.
            urlPattern: /\/voyage\/[a-z]+\/(?!hd\/)[\w/-]+\.(?:webp|json|bin)\?v=\d+$/,
            handler: 'CacheFirst',
            options: voyageCache,
          },
          {
            // Older tabs request unversioned files. A decode retry must also
            // go to the network, but replaces the file for the same edition.
            urlPattern: /\/voyage\/[a-z]+\/(?!hd\/)[\w/-]+\.(?:webp|json|bin)(?:\?v=\d+&try=\d+)?$/,
            handler: 'NetworkFirst',
            options: {
              ...voyageCache,
              networkTimeoutSeconds: 5,
              plugins: [...voyageCache.plugins, {
                cacheKeyWillBeUsed: async ({ request }: { request: Request }) => request.url.replace(/&try=\d+$/, ''),
              }],
            },
          },
          {
            urlPattern: /\/models\/starship\.glb$/,
            handler: 'StaleWhileRevalidate',
            options: voyageCache,
          },
          {
            urlPattern: /\/textures\/.*\.webp$/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'texture-cache',
              expiration: { maxEntries: 60 }
            }
          }
        ]
      }
    })
  ]
});
