/* ===================================================================
   service-worker.js — offline + atualização automática
   Estratégia: NETWORK-FIRST para os arquivos do app (sempre pega a
   versão mais nova quando há internet; o cache é só reserva offline).
   Assim, mudanças publicadas chegam sozinhas, sem precisar limpar cache
   nem trocar de versão manualmente. O cofre em si é 100% local.
   =================================================================== */

const CACHE = "meucofre-v3";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./crypto.js",
  "./storage.js",
  "./generator.js",
  "./sync.js",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  if (new URL(req.url).origin !== self.location.origin) return; // deixa Supabase etc. passarem

  // Network-first: tenta a rede (ignorando cache HTTP), cai para o cache se offline.
  e.respondWith(
    fetch(req, { cache: "reload" })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match("./index.html")))
  );
});
