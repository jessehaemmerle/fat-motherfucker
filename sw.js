// Service Worker: hält die App-Dateien im Cache, damit Plan 99 offline startet.
// Im Cache liegt wie im Repo nur der verschlüsselte Inhalt.
// Strategie: sofort aus dem Cache antworten, im Hintergrund aktualisieren.
// Eine neue Version erscheint deshalb beim zweiten Öffnen nach einem Deployment.

const PREFIX = 'plan99-';
const VERSION = `${PREFIX}v2`;
const ASSETS = [
  './',
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'content.enc.json',
  'js/app.js',
  'js/plan.js',
  'js/vault.js',
  'fonts/bricolage-grotesque-latin-wght-normal.woff2',
  'icons/favicon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  // Nur eigene alte Caches löschen: Auf github.io teilen sich alle Projekte
  // eines Kontos denselben Origin und damit denselben Cache-Speicher.
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith(PREFIX) && k !== VERSION).map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(req, { ignoreSearch: true });
    const network = fetch(req)
      .then((res) => {
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
      .catch(() => null);

    if (cached) {
      event.waitUntil(network);
      return cached;
    }
    const res = await network;
    if (res) return res;
    if (req.mode === 'navigate') return (await cache.match('./')) ?? Response.error();
    return Response.error();
  })());
});
