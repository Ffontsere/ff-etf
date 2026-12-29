const PREFIX = "ff-etf-";
const CACHE = "ff-etf-v21";
const VERSION = Number(CACHE.slice(PREFIX.length + 1));
const CORE = ["./", "./index.html", "./manifest.webmanifest"];
// Llibreries i tipografies al mateix repositori: cap servidor extern.
const LIBS = [
  "./lib/react-18.3.1.js", "./lib/react-dom-18.3.1.js", "./lib/prop-types-15.8.1.js", "./lib/recharts-2.15.4.js",
  "./lib/fonts/barlow-400.woff2", "./lib/fonts/barlow-500.woff2", "./lib/fonts/barlow-600.woff2", "./lib/fonts/barlow-700.woff2",
  "./lib/fonts/barlow-condensed-500.woff2", "./lib/fonts/barlow-condensed-600.woff2"
];
// Versió d'una pàgina, llegida del seu codi (0 si és anterior a la v1.8.3).
const pageVersion = async (res) => Number((/const BUILD = "ff-etf-v(\d+)"/.exec(await res.clone().text()) || [])[1] || 0);
const installed = () => caches.open(CACHE).then((c) => c.match("./index.html"));
self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll([...CORE.map((u) => new Request(u, { cache: "reload" })), ...LIBS]);
    // Si el servidor encara dona la pàgina d'abans, no s'instal·la: ho torna a provar el proper cop.
    for (const u of ["./", "./index.html"]) if (await pageVersion(await c.match(u)) < VERSION) {
      await caches.delete(CACHE);
      throw new Error("la pàgina publicada encara és l'anterior");
    }
    await self.skipWaiting();
  })());
});
// Les pàgines fins a la v1.8.3 no saben que són velles. Es pregunta la versió a cada pàgina oberta: si no respon, es torna a carregar.
// Les que responen (v1.8.4 o posterior) es recarreguen soles amb reloadIfOld, que respecta el que hi hagi a mig escriure.
let lastFix = 0;
const answers = (client) => new Promise((resolve) => {
  const ch = new MessageChannel();
  ch.port1.onmessage = () => resolve(true);
  setTimeout(() => resolve(false), 2500);
  client.postMessage({ type: "ff-etf-build" }, [ch.port2]);
});
const replaceOld = async (client) => {
  if (!client || client.type !== "window" || Date.now() - lastFix < 6e4 || await answers(client) || Date.now() - lastFix < 6e4) return;
  lastFix = Date.now();
  await client.navigate(client.url).catch(() => {});
};
// Les altres apps comparteixen domini: només s'esborren les còpies antigues de ff-etf.
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
  // Fora de waitUntil: la recàrrega passa per aquest mateix service worker, que ha d'haver acabat d'activar-se.
  self.clients.matchAll({ type: "window" }).then((all) => all.forEach(replaceOld)).catch(() => {});
});
const put = (req, res) => { if (res && (res.ok || res.type === "opaque")) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); } return res; };
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    // Cada cop que s'obre l'app, sincronitza: és el moment de comprovar que la pàgina no sigui vella.
    if (url.pathname === "/tracker" && event.clientId) event.waitUntil(self.clients.get(event.clientId).then(replaceOld).catch(() => {}));
    return;
  }
  // La pàgina: primer la xarxa, sempre saltant la memòria cau HTTP (en recuperar l'app tancada, Android hi agafaria la pàgina
  // d'abans sense comprovar-la), i la còpia instal·lada si no hi ha connexió o si arriba una pàgina més vella que aquest fitxer.
  if (req.mode === "navigate") {
    event.respondWith((async () => {
      let res;
      try {
        res = await fetch(req.url, { cache: "reload" });
      } catch {
        return await installed() || Response.error();
      }
      if (res.ok && await pageVersion(res) >= VERSION) return res;
      return await installed() || res;
    })());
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
