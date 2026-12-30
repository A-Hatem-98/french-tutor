// Keeps the app's own files on the phone. The big model files are stored by worker.js.
const SHELL = "french-tutor-app-v2";
const FILES = ["./", "style.css", "app.js", "data.js", "recorder.js", "mic.js", "groq.js", "personas.js", "worker.js", "pronounce.js", "espeak.js",
  "vendor/ort.wasm.min.mjs", "vendor/ort-wasm-simd-threaded.mjs", "vendor/espeak-ng.js", "manifest.webmanifest", "icon-180.png", "licences.html"];

self.addEventListener("install", e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith("french-tutor-app-") && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())));

// Newest version when online, saved copy when offline.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || /\.(onnx|wasm)$/.test(url.pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    try {
      const r = await fetch(e.request, {cache: "no-cache", signal: AbortSignal.timeout(4000)});
      if (r.ok) await cache.put(e.request, r.clone());
      return r;
    } catch { return await cache.match(e.request, {ignoreSearch: true}) || Response.error(); }
  })());
});
