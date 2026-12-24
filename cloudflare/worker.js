// Adreça pròpia de ff-etf: https://ff-etf.ffontsere.workers.dev
// Serveix el que hi ha publicat a GitHub Pages, però en un origen separat de les altres apps de ffontsere.github.io,
// que així no poden llegir ni les dades ni el token. Publicar a main n'hi ha prou: aquest Worker no s'ha de tornar a desplegar.
const SOURCE = "https://ffontsere.github.io/ff-etf";
const PATHS = /^\/(?:index\.html|sw\.js|manifest\.webmanifest|lib\/(?:fonts\/)?[\w.-]+)?$/;
const CSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self' https://ff-agent.ffontsere.workers.dev; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const SECURITY = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
};
const plain = (text, status, extra = {}) => new Response(text, { status, headers: { ...SECURITY, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...extra } });
export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") return plain("Mètode no permès", 405, { Allow: "GET, HEAD" });
    if (!PATHS.test(pathname) || pathname.includes("..")) return plain("No trobat", 404);
    const headers = {};
    const etag = request.headers.get("if-none-match");
    if (etag) headers["If-None-Match"] = etag;
    let res;
    try {
      res = await fetch(SOURCE + pathname, { method: request.method, headers, redirect: "manual", signal: AbortSignal.timeout(1e4) });
    } catch {
      return plain("L'app no respon ara mateix. Torna-ho a provar.", 502);
    }
    if (res.status !== 200 && res.status !== 304) return plain("L'app no respon ara mateix. Torna-ho a provar.", res.status === 404 ? 404 : 502);
    const out = new Headers(SECURITY);
    for (const h of ["content-type", "etag", "last-modified"]) if (res.headers.get(h)) out.set(h, res.headers.get(h));
    out.set("Cache-Control", pathname.startsWith("/lib/") ? "public, max-age=31536000, immutable" : "no-cache");
    return new Response(res.status === 304 ? null : res.body, { status: res.status, headers: out });
  }
};
