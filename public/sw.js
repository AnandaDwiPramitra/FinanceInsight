// Service Worker FinanceInsight (PWA, offline-first app shell).
// Strategi:
// - Navigasi (index.html): network-first, fallback ke cache — aplikasi
//   tetap bisa dibuka saat offline.
// - Aset statis same-origin (JS/CSS/gambar/font): cache-first, diperbarui
//   di latar belakang — aplikasi tetap cepat dan bisa dibuka offline.
// - API (/api/*) dan Supabase (supabase.co): TIDAK di-cache dan TIDAK
//   dicegat — selalu ke jaringan; saat offline, request gagal dengan
//   normal dan aplikasi memakai cache lokal + antrean sinkronisasi.
// Model Local AI (WebLLM) di-cache oleh WebLLM sendiri (Cache API) dan
// tidak disentuh service worker ini.

const CACHE_NAME = 'financeinsight-shell-v1';
const SHELL_URLS = ['/', '/index.html', '/manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting())
      .catch(() => {
        // Kalau cache awal gagal (mis. offline saat install), lanjut saja.
      })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Hanya tangani GET same-origin. API, Supabase, dan eksternal dibiarkan.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }
  if (url.pathname.startsWith('/api/')) return;

  // Navigasi: coba jaringan dulu, kalau gagal pakai cache (offline).
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          return res;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  // Aset statis: cache-first, perbarui cache di latar belakang.
  if (
    url.pathname.match(/\.(js|css|png|jpg|jpeg|svg|ico|webp|woff|woff2|ttf)$/)
  ) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        const network = fetch(event.request)
          .then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
});
