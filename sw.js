// Service worker. Must stay safe behind an authenticating proxy (docs/SPEC.md §10.2):
// never cache redirects / errors / login pages, navigations are network-first.
const VERSION = '__VERSION__';
const CACHE = `cam-scanner-${VERSION}`;
const PRECACHE = ['__PRECACHE__']; // filled in at image build time
// opencv.js (~10 MB) is not precached: it is cached on first use in its own cache, named after
// its checksum, so app updates do not download it again (SPEC §11).
const OPENCV_URL = new URL('vendor/opencv.js', self.location).href;
const OPENCV_CACHE = 'cam-scanner-opencv-__OPENCV__';
const NAV_NETWORK_TIMEOUT_MS = 4000;

function isCacheable(url, res) {
  if (!res.ok || res.type !== 'basic' || res.redirected) return false;
  // An HTML body under a non-HTML URL is a login or error page.
  const html = (res.headers.get('content-type') || '').includes('text/html');
  const path = new URL(url, self.location).pathname;
  return !html || path.endsWith('/') || path.endsWith('.html');
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        await Promise.all(
          PRECACHE.map(async (url) => {
            const res = await fetch(url, { cache: 'no-cache', redirect: 'manual' });
            if (!isCacheable(url, res)) throw new Error(`precache failed: ${url} (${res.status} ${res.type})`);
            // The shell must really be this app's page, not a login page served with status 200.
            if (url === './' || url === 'index.html') {
              const body = await res.clone().text();
              if (!body.includes(`<meta name="app-version" content="${VERSION}">`)) throw new Error(`precache failed: ${url} is not the app`);
            }
            await cache.put(url, res);
          }),
        );
      } catch (error) {
        await caches.delete(CACHE);
        throw error; // the browser retries later
      }
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('cam-scanner-') && key !== CACHE && key !== OPENCV_CACHE) await caches.delete(key);
      }
      await self.clients.claim();
      // The first scanner start may have happened before this worker controlled the page.
      warmOpencv();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

const cachedShell = async () => (await caches.open(CACHE)).match('index.html');

async function navigate(request) {
  const network = fetch(request).then(async (res) => {
    if (!res.ok || res.type !== 'basic') return res; // redirects (login) pass through unchanged
    // A newer deployment of this app: keep HTML and scripts of one version together
    // until the new worker takes over (update banner).
    const found = /<meta name="app-version" content="([^"]*)"/.exec(await res.clone().text());
    if (found && found[1] !== VERSION) return (await cachedShell()) || res;
    return res;
  });
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, NAV_NETWORK_TIMEOUT_MS);
  });
  try {
    const first = await Promise.race([network, timeout]);
    if (first) return first;
    network.catch(() => {});
    return (await cachedShell()) || (await network);
  } catch (error) {
    const shell = await cachedShell();
    if (shell) return shell;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function asset(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (isCacheable(request.url, res)) cache.put(request, res.clone());
  return res;
}

async function opencv(request) {
  const cache = await caches.open(OPENCV_CACHE);
  const hit = await cache.match(OPENCV_URL);
  if (hit) return hit;
  const res = await fetch(request);
  if (isCacheable(OPENCV_URL, res)) await cache.put(OPENCV_URL, res.clone());
  return res;
}

function warmOpencv() {
  opencv(new Request(OPENCV_URL)).catch(() => {}); // best effort, retried on the next use
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/version.json')) return; // network only
  if (url.pathname.startsWith(new URL('upload/', self.location).pathname)) return; // user files: never cached
  if (url.pathname.startsWith(new URL('drive/', self.location).pathname)) return; // Drive copy status: always live
  if (url.href === OPENCV_URL) return event.respondWith(opencv(request));
  event.respondWith(request.mode === 'navigate' ? navigate(request) : asset(request));
});
