// A preview origin's saved files. The editor remains the source of truth; this cache also serves public assets
// and lets the URL open in another tab. Runtime files and navigations always go to the host.
const cacheName = 'repogo-project-v1';
const filesPath = '/__repogo/project-files';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
const mime = {
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  ico: 'image/x-icon', css: 'text/css', js: 'text/javascript', json: 'application/json', html: 'text/html',
  woff: 'font/woff', woff2: 'font/woff2', wasm: 'application/wasm', txt: 'text/plain',
};
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'repogo-project-cache') return;
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(cacheName);
      const files = event.data.files;
      const entries = new Map();
      for (const [path, file] of Object.entries(files)) {
        if (!path.startsWith('/') || path.startsWith('/__repogo/') || path.includes('..')) continue;
        const body = typeof file === 'string' ? file : Uint8Array.from(atob(file.b64), (c) => c.charCodeAt(0));
        const response = new Response(body, { headers: { 'Content-Type': mime[path.split('.').pop()] || 'application/octet-stream' } });
        entries.set(path, response);
        if (path.startsWith('/public/')) entries.set(path.slice(7), response.clone());
      }
      entries.set(filesPath, new Response(JSON.stringify(files), { headers: { 'Content-Type': 'application/json' } }));
      for (const request of await cache.keys()) if (!entries.has(new URL(request.url).pathname)) await cache.delete(request);
      for (const [path, response] of entries) await cache.put(path, response);
      event.ports[0]?.postMessage({ ok: true });
    } catch (error) { event.ports[0]?.postMessage({ error: error.message }); }
  })());
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || event.request.mode === 'navigate') return;
  if (url.pathname.startsWith('/__repogo/') && url.pathname !== filesPath) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(url.pathname) || fetch(event.request);
  })());
});
