/// <reference lib="webworker" />
import { cacheNames, clientsClaim, type RouteHandlerCallback, type WorkboxPlugin } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { enable } from 'workbox-navigation-preload';
import { addPlugins, cleanupOutdatedCaches, matchPrecache, precacheAndRoute, type PrecacheEntry } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst, NetworkOnly, StaleWhileRevalidate } from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: PrecacheEntry[] };

enable();
// Activation retires old lazy panels. Let existing tabs finish their
// flights before taking control, even when the new install is complete.
clientsClaim();
cleanupOutdatedCaches();

// A missing precached file is fetched with its integrity checked. If
// writing it back fails, the current flight can still use that response.
// Installation itself must fail if any file couldn't be saved.
addPlugins([{
  async fetchDidSucceed({ event, response, state }) {
    if (event.type === 'fetch' && state) state.download = response;
    return response;
  },
  async handlerDidError({ event, request, state, error }) {
    if (event.type !== 'fetch') return;
    if (state?.download) return state.download;
    if (error.name === 'SecurityError' || error.name === 'InvalidStateError') return fetch(request);
  },
}]);
precacheAndRoute(self.__WB_MANIFEST);

// Network HTML can already reference a waiting build's code. Both
// workers share a cache. Only trust exact, immutable URLs across builds.
registerRoute(({ request, url, sameOrigin }) => sameOrigin && request.mode !== 'navigate'
  && !url.search && /^\/assets\/[^/]+-[\w-]{8}\.(js|css)$/.test(url.pathname),
  async ({ request }) => {
    try {
      const cached = await caches.match(request, { cacheName: cacheNames.precache });
      if (cached) return cached;
    } catch { /* A live tab can lose access to storage. */ }
    return fetch(request);
  },
);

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

// Never cache a document per design or mission, or reuse old pages-cache
// entries that may refer to retired chunks. Only use this worker's revision,
// even if an interrupted or waiting update has written a new shell.
const appPage: RouteHandlerCallback = async ({ request, event, url }) => {
  const installed = async () => {
    // Both pages run the same app. The original URL determines where it
    // opens even if the page with the preferred metadata is gone.
    const command = /^\/command/i.test(url.pathname);
    const match = (name: string) => matchPrecache('/offline/' + name + '.html');
    return await match(command ? 'command' : 'index') ?? match(command ? 'index' : 'command');
  };
  let cached: Promise<Response | undefined> | undefined;
  const shell = () => cached ??= installed().catch(() => undefined);

  const load = async () => {
    const response = await (event as FetchEvent).preloadResponse ?? await fetch(request);
    if (response.ok) {
      // Headers can arrive before the connection drops. Check the end of
      // the small static document, with the same deadline as the headers.
      if (response.status === 200 && /^text\/html\b/i.test(response.headers.get('content-type') ?? '')
        && /<\/html>\s*$/i.test(await response.clone().text())) return response;
    } else if (response.status < 500 && response.status !== 408 && response.status !== 429) {
      return response; // Redirects, access restrictions and genuine missing pages.
    }
    return await shell() ?? response;
  };

  // Only returning visitors have this worker. Give a new deployment first
  // chance, without holding a working installation behind a stalled network.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<Response | undefined>(resolve => {
    timer = setTimeout(() => resolve(shell()), 1500);
  });
  try {
    const network = load();
    return await Promise.race([network, deadline]) ?? await network;
  } catch (error) {
    const page = await shell();
    if (page) return page;
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

// A missing asset may be rewritten to HTML. Don't let that displace a
// usable map, photo or elevation grid, or serve an older cached rewrite.
const usable = (response: Response) => response.status === 200
  && !/^text\/html\b/i.test(response.headers.get('content-type') ?? '');
const assetCache: WorkboxPlugin = {
  cacheWillUpdate: async ({ response }) => usable(response) ? response : null,
  cachedResponseWillBeUsed: async ({ cachedResponse }) =>
    cachedResponse && usable(cachedResponse) ? cachedResponse : undefined,
};

// Automatic quality installs the full country outlines. A phone still asks
// for the smaller grid. Only on a cache and network miss, simplify the
// installed copy here so the renderer receives its usual lite geometry.
const mobileGrid = location.origin + '/data/countries-110m.lite.json';
const offlineCountries: WorkboxPlugin = {
  fetchDidSucceed: async ({ request, response }) => {
    // A fulfilled error response would otherwise bypass the installed grid.
    if (request.url === mobileGrid && !usable(response)) throw new Error('Missing mobile country grid');
    return response;
  },
  handlerDidError: async ({ request }) => {
    if (request.url !== mobileGrid) return;
    const full = await matchPrecache('/data/countries-110m.json');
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
  plugins: [new ExpirationPlugin({ maxEntries: 550, purgeOnQuotaError: true }), assetCache],
};

// The embedded Moon base has no offline copy.
registerRoute(({ request, url }) => request.mode === 'navigate' && /^\/moon\/./.test(url.pathname), new NetworkOnly());
registerRoute(appNavigation, appPage);
registerRoute(({ request }) => request.mode === 'navigate',
  new NetworkFirst({ cacheName: 'pages-cache', networkTimeoutSeconds: 5 }));

// The TLE loader manages freshness in IndexedDB. Don't give it cached
// CelesTrak responses in place of live data.
registerRoute(/\/data\//, new StaleWhileRevalidate({ cacheName: 'data-cache', plugins: [assetCache, offlineCountries] }));

// A versioned photo or tile stays good for the lifetime of its edition.
registerRoute(/\/voyage\/[a-z]+\/(?!hd\/)[\w/-]+\.(?:webp|json|bin)\?v=\d+$/, new CacheFirst(voyageCache));
// Older tabs use unversioned files. A decode retry goes to the network
// and replaces the file for that same edition.
registerRoute(/\/voyage\/[a-z]+\/(?!hd\/)[\w/-]+\.(?:webp|json|bin)(?:\?v=\d+&try=\d+)?$/, new NetworkFirst({
  ...voyageCache,
  networkTimeoutSeconds: 5,
  plugins: [...voyageCache.plugins, {
    cacheKeyWillBeUsed: async ({ request }) => request.url.replace(/&try=\d+$/, ''),
  }],
}));
registerRoute(/\/models\/starship\.glb$/, new StaleWhileRevalidate(voyageCache));
registerRoute(/\/textures\/.*\.webp$/, new StaleWhileRevalidate({
  cacheName: 'texture-cache',
  plugins: [new ExpirationPlugin({ maxEntries: 60 }), assetCache],
}));
