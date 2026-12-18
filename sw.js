// GitHub Pages can't send the two headers that let a page use several
// processor cores (cross-origin isolation). This service worker adds them to
// the page's own files, so the beat analysis can run on up to 4 cores.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.cache === "only-if-cached" && r.mode !== "same-origin") return;
  if (new URL(r.url).origin !== self.location.origin) return;
  // The songs page loads fonts and a score library from other sites, which
  // cross-origin isolation would block, so it is left as it is.
  if (r.url.startsWith(self.registration.scope + "songs/")) return;
  e.respondWith(
    fetch(r).then((res) => {
      if (res.status === 0) return res;
      const h = new Headers(res.headers);
      h.set("Cross-Origin-Embedder-Policy", "require-corp");
      h.set("Cross-Origin-Opener-Policy", "same-origin");
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
    })
  );
});
