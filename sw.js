const PREFIX = "ff-etf-";
const CACHE = "ff-etf-v20";
const CORE = ["./", "./index.html", "./manifest.webmanifest"];
// Llibreries i tipografies al mateix repositori: cap servidor extern.
const LIBS = [
  "./lib/react-18.3.1.js", "./lib/react-dom-18.3.1.js", "./lib/prop-types-15.8.1.js", "./lib/recharts-2.15.4.js",
  "./lib/fonts/barlow-400.woff2", "./lib/fonts/barlow-500.woff2", "./lib/fonts/barlow-600.woff2", "./lib/fonts/barlow-700.woff2",
  "./lib/fonts/barlow-condensed-500.woff2", "./lib/fonts/barlow-condensed-600.woff2"
];
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll([...CORE.map((u) => new Request(u, { cache: "reload" })), ...LIBS]))
      .then(() => self.skipWaiting())
  );
});
// Les altres apps comparteixen domini: només s'esborren les còpies antigues de ff-etf.
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
const put = (req, res) => { if (res && (res.ok || res.type === "opaque")) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); } return res; };
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // La pàgina: primer la xarxa (així una versió nova es veu a la primera), i la còpia si no hi ha connexió.
  if (req.mode === "navigate") {
    const saved = () => caches.match(req).then((hit) => hit || caches.match("./index.html"));
    event.respondWith(fetch(req).then((res) => res.status >= 500 ? saved().then((hit) => hit || res) : put(req, res)).catch(saved));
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
