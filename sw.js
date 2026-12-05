const CACHE = "ff-etf-v13";
const CORE = ["./", "./index.html", "./manifest.webmanifest"];
const LIBS = [
  "https://unpkg.com/react@18.3.1/umd/react.production.min.js",
  "https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js",
  "https://unpkg.com/prop-types@15.8.1/prop-types.min.js",
  "https://unpkg.com/recharts@2.15.4/umd/Recharts.js"
];
const RUNTIME_HOSTS = ["unpkg.com", "fonts.googleapis.com", "fonts.gstatic.com"];
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(CORE).then(() => Promise.all(LIBS.map((u) => c.add(new Request(u, { mode: "cors" })).catch(() => {})))))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
const put = (req, res) => { if (res && (res.ok || res.type === "opaque")) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); } return res; };
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !RUNTIME_HOSTS.includes(url.hostname)) return;
  // La pàgina: primer la xarxa (així una versió nova es veu a la primera), i la còpia si no hi ha connexió.
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).then((res) => put(req, res)).catch(() => caches.match(req).then((hit) => hit || caches.match("./index.html"))));
    return;
  }
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) {
        fetch(req).then((res) => put(req, res)).catch(() => {});
        return hit;
      }
      return fetch(req).then((res) => put(req, res)).catch(() => new Response("", { status: 504 }));
    })
  );
});
