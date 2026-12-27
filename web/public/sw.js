// Keeps the app's files on the device, so it opens without a network once it has been opened
// with one. The records themselves never pass through here: they live in the browser's storage.
const version = new URL(self.location.href).searchParams.get('v') || '0';
const CACHE = `archive-${version}`;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  // A new version brings its own files; the ones before it are no longer needed.
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))),
      )
      .then(() => self.clients.claim()),
  );
});
const keep = (request, response) => {
  if (response.ok) {
    const copy = response.clone();
    void caches.open(CACHE).then((cache) => cache.put(request, copy));
  }
  return response;
};
self.addEventListener('fetch', (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    // The page: from the network, so a new version arrives; the kept copy when there is none.
    event.respondWith(
      fetch(request)
        .then((response) => keep(url.origin + url.pathname, response))
        .catch(() =>
          caches.match(url.origin + url.pathname).then((hit) => hit || Response.error()),
        ),
    );
    return;
  }
  // Built files have their contents in their names and never change: the kept copy first.
  event.respondWith(
    caches
      .match(request)
      .then((hit) => hit || fetch(request).then((response) => keep(request, response))),
  );
});
