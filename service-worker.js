// Versão do cache (troque para forçar atualização)
const CACHE_NAME = "contas-pro-v1";

// App Shell — arquivos essenciais
const ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./script.js",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;

  // Navegação → offline fallback para index.html
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => caches.match("./index.html")));
    return;
  }

  // App shell → cache-first
  if (ASSETS.some(path => req.url.endsWith(path.replace("./","/")))) {
    event.respondWith(caches.match(req).then(c => c || fetch(req)));
    return;
  }

  // Demais → network, fallback para cache se offline
  event.respondWith(
    fetch(req).catch(() => caches.match(req))
  );
});
