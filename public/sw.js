const CACHE = 'fiszki-v4';
self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  // Obrazki na kartach z innych serwerów (np. talie z GitHuba): z cache, a przy pierwszym razie z sieci,
  // żeby schematy były widoczne też offline
  if (url.origin !== location.origin) {
    if (e.request.destination !== 'image') return;
    e.respondWith(caches.open(CACHE).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok || res.type === 'opaque') c.put(e.request, res.clone());
      return res;
    }))));
    return;
  }
  // Najpierw sieć (świeża wersja), a bez internetu wersja z cache.
  // Pliki bez hasha w nazwie (index.html, talie, manifest) zawsze sprawdzamy na serwerze (no-cache),
  // bo GitHub Pages pozwala przeglądarce trzymać je do 10 minut i wtedy nowa wersja nie dochodzi.
  const hashed = url.pathname.includes('/assets/');
  e.respondWith(
    fetch(e.request, hashed ? {} : { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html')))
  );
});
