// Admin-only Service Worker for Madrinha Admin PWA (scope: /admin).
// Strictly avoids caching /api/*, checkout, Mercado Pago, Firebase, tracking, or public site routes.

const CACHE_NAME = "madrinha-admin-shell-v2";
const STATIC_EXTENSIONS = /\.(?:js|css|woff2?|png|svg|ico|webp|webmanifest)$/i;
const PRECACHE_URLS = [
  "/admin-manifest.webmanifest",
  "/admin-icons/icon-192.png",
  "/admin-icons/icon-512.png",
  "/admin-icons/icon-maskable-512.png",
  "/admin-icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        PRECACHE_URLS.map((url) =>
          fetch(url, { cache: "no-store" })
            .then((res) => (res.ok ? cache.put(url, res) : null))
            .catch(() => null)
        )
      )
    )
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("madrinha-admin-shell-") && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept API calls, shortlinks, checkout, tracking, payment, or public customer flows
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/r/") ||
    url.pathname.startsWith("/checkout") ||
    url.pathname.startsWith("/acompanhar") ||
    url.pathname.startsWith("/conferir-pedido") ||
    url.pathname.startsWith("/completar-cadastro") ||
    url.pathname.startsWith("/confirmar-titularidade") ||
    url.pathname.startsWith("/approval")
  ) {
    return;
  }

  // Only cache admin HTML navigation and static build/icon assets
  const isAsset =
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/fonts/") ||
    url.pathname.startsWith("/admin-icons/") ||
    url.pathname === "/admin-manifest.webmanifest" ||
    STATIC_EXTENSIONS.test(url.pathname);

  if (req.mode === "navigate" && url.pathname.startsWith("/admin")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(req, copy).catch(() => {});
              // Also ensure canonical /admin shell is always cached for offline standalone launch
              if (url.pathname === "/admin" || url.pathname === "/admin/") {
                cache.put("/admin", res.clone()).catch(() => {});
              }
            }).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches
            .match(req)
            .then((hit) => hit || caches.match("/admin") || caches.match("/admin/"))
        )
    );
    return;
  }

  if (isAsset) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const network = fetch(req)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
            }
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
});
