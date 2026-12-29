// Prova de fum al navegador (Playwright) amb DADES INVENTADES, mai les reals.
// Tot surt del repositori (lib/): qualsevol petició externa que no sigui el Worker simulat és un error.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, extname } from 'node:path';

const require = createRequire(import.meta.url);
let chromium = null, falta = false;
try { ({ chromium } = require('playwright')); }
catch { falta = "falta Playwright: npm install && npx playwright install chromium"; }
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.woff2': 'font/woff2' };

const FAKE = {
  migrated: 'openbank-2026-10',
  etfs: [{ id: 'f', ticker: 'FID', name: 'Fidelity MSCI World' }, { id: 'v', ticker: 'VAN', name: 'Vanguard bonds' }],
  snapshots: {
    '2026-10-01': { values: { f: 60000, v: 9000 }, flows: { f: 60000, v: 9000 } },
    '2026-11-01': { values: { f: 63000, v: 9100 }, flows: {} },
  },
  products: [{ id: 'o', name: 'Compte remunerat Openbank', rate: 3.25 }],
  cash: { history: { '2026-11-01': { openbank: 30000, tr: 2000, car: 15000, emergency: 6000 } } },
};
const KEY = 'ff-etf-tracker-v1';

let server, browser, base;
before(async () => {
  if (falta) return;
  server = createServer(async (req, res) => {
    let p = join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (p.endsWith('/')) p += 'index.html';
    try { const b = await readFile(p); res.writeHead(200, { 'Content-Type': TYPES[extname(p)] || 'application/octet-stream' }); res.end(b); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
const obertes = []; // servidors de publicacions(), que també s'han de tancar si una prova falla
after(async () => { await browser?.close(); server?.close(); for (const s of obertes) { s.close(); s.closeAllConnections(); } });
const t = (name, fn) => test(name, { skip: falta }, fn);

const WORKER = 'https://ff-agent.ffontsere.workers.dev/tracker';
async function open(data = FAKE, { remote = null, clock = null } = {}) {
  const page = await browser.newPage({ viewport: { width: 400, height: 860 }, serviceWorkers: 'block' });
  const wk = { remote, extern: [] };
  if (clock) await page.clock.install({ time: new Date(clock) });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.route((u) => !u.href.startsWith(base), async (route) => {
    const q = route.request();
    if (q.url() !== WORKER) { wk.extern.push(q.url()); return route.abort(); }
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (q.method() === 'GET') return route.fulfill({ headers, json: wk.remote });
    const b = q.postDataJSON();
    if (b.base !== wk.remote.updated) return route.fulfill({ status: 409, headers, json: {} });
    wk.remote = { updated: `v${Math.random()}`, data: b.data };
    return route.fulfill({ headers, json: { ok: true, updated: wk.remote.updated } });
  });
  await page.addInitScript(([k, d, s]) => { if (!sessionStorage.getItem('seeded')) { if (s) localStorage.setItem('ff-etf-sync', s); localStorage.setItem(k, d); sessionStorage.setItem('seeded', '1'); } }, [KEY, JSON.stringify(data), remote && JSON.stringify({ url: WORKER, token: 'prova', enabled: true, base: remote.updated })]);
  await page.goto(base);
  await page.getByRole('button', { name: /Ajustos/ }).first().waitFor();
  const stored = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  const tab = async (name) => { await page.getByRole('button', { name: new RegExp(name) }).last().click(); };
  return { page, errors, stored, tab, wk };
}

t('carrega i totes les pestanyes es mostren sense errors de consola', async () => {
  const { page, errors, tab, wk } = await open();
  for (const t of ['Resum', 'Registre', 'Cartera', 'Comparar', 'Ajustos']) {
    await tab(t);
    await page.waitForTimeout(150);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(wk.extern, [], 'cap petició a servidors externs');
  assert.ok(await page.evaluate(() => document.fonts.check("600 20px 'Barlow Condensed'")), 'tipografia pròpia');
  await page.close();
});

t('resum: banda 70/30 calculada amb invertit + segur', async () => {
  const { page } = await open({ ...FAKE, settings: { planMonthly: 0, deployMonthly: 0 } }, { clock: '2027-11-10T12:00:00Z' }); // la banda ja s'aplica
  // Segur = Openbank − emergència − cotxe + Trade Republic + Vanguard = 30000−6000−15000+2000+9100 = 20.100
  // 20.100 / (63.000 + 20.100) = 24,2 % → per sota de la banda 25–35 %; per tornar al 30 %: 0,3·83.100 − 20.100 = 4.830
  const body = await page.innerText('body');
  assert.match(body, /24,2\s*%/);
  assert.match(body, /per sota de la banda/);
  assert.match(body, /4\.830\s*€/);
  await page.close();
});

t('registre: desar un valor amb «2.035» el guarda com a 2.035 €', async () => {
  const { page, stored, tab } = await open();
  await tab('Registre');
  await page.getByPlaceholder('63.000,00').fill('64.035');
  await page.getByRole('button', { name: /Desar registre|Actualitzar registre/ }).click();
  const d = await stored();
  const vals = Object.values(d.snapshots).map((s) => s.values && s.values.f);
  assert.ok(vals.includes(64035), `valors de FID: ${vals}`);
  await page.close();
});

t('esborrar un registre demana confirmació i es pot desfer', async () => {
  const { page, stored, tab } = await open();
  await tab('Ajustos');
  const label = await page.evaluate(() => longDate('2026-10-01'));
  const row = page.getByText(label, { exact: true }).locator('xpath=../..');
  await row.getByRole('button', { name: 'Esborrar' }).click();
  assert.ok((await stored()).snapshots['2026-10-01'], 'el primer toc només demana confirmació');
  await row.getByRole('button', { name: 'Segur?' }).click();
  assert.equal((await stored()).snapshots['2026-10-01'], undefined);
  await page.getByRole('button', { name: 'Desfer' }).click();
  assert.deepEqual((await stored()).snapshots['2026-10-01'].values, FAKE.snapshots['2026-10-01'].values);
  await page.close();
});

t('restaurar: valida, ensenya un resum, fa còpia abans i restaura', async () => {
  const { page, stored, tab } = await open();
  await tab('Ajustos');
  await page.getByRole('button', { name: 'Restaurar una còpia' }).click();
  const area = page.getByPlaceholder(/enganxa aquí el text de la còpia/);
  await area.fill('{"etfs": "no"}');
  await page.getByText(/No es pot restaurar/).waitFor();
  assert.ok(await page.getByRole('button', { name: 'Restaurar aquestes dades' }).isDisabled());
  const altra = { etfs: [{ id: 'z', ticker: 'EIMI', name: 'Emergents' }], snapshots: { '2026-09-01': { values: { z: 500 }, flows: { z: 500 } } } };
  await area.fill(JSON.stringify(altra));
  await page.getByText(/Restauraràs/).waitFor();
  await page.getByRole('button', { name: 'Restaurar aquestes dades' }).click();
  await page.getByRole('button', { name: 'Segur? Toca per restaurar' }).click();
  const d = await stored();
  assert.deepEqual(d.etfs.map((e) => e.ticker), ['EIMI']);
  const copies = await page.evaluate(() => JSON.parse(localStorage.getItem('ff-etf-autobackup') || '[]'));
  assert.ok(copies.some((c) => c.data.etfs.some((e) => e.ticker === 'FID')), 'hi ha còpia automàtica de les dades d\'abans');
  await page.close();
});

const dia = (n = 0) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const camp = (page, i) => page.locator('main input[inputmode=decimal]').nth(i);
const desa = (page) => page.getByRole('button', { name: /Desar registre|Actualitzar registre/ }).click();

t('resum: destaca la situació real i deixa el pla com a informació, sense consells abans de la banda', async () => {
  const { page } = await open(FAKE, { clock: '2027-01-11T12:00:00Z' });
  const body = await page.innerText('body');
  assert.match(body, /Llarg termini, avui/);
  assert.match(body, /24,2\s*%/); // real: 20.100 / 83.100
  assert.match(body, /Si segueixes el pla: .*12 aportacions de 1\.300\s*€ que queden, 15\.600\s*€ en total \(9\.000\s*€ del cash que ja tens i 6\.600\s*€ d'estalvi nou\).*88\s*% invertit i un 12\s*% segur/); // 11.100 / 89.700
  assert.doesNotMatch(body, /caldria/);
  await page.close();
});

t('resum: seguiment del pla, i corregir un mes a mà es desa', async () => {
  const d = structuredClone(FAKE);
  d.snapshots['2026-11-03'] = { values: { f: 64250, v: 9100 }, flows: { f: 1250 } };
  const { page, stored } = await open(d, { clock: '2026-12-25T12:00:00Z' });
  assert.match(await page.innerText('body'), /Pla: 1 de 12 aportacions fetes[\s\S]*No consta al Registre: desembre/);
  await page.getByRole('button', { name: 'Corregir' }).click();
  await page.getByRole('button', { name: /desembre.*no consta/ }).click();
  await page.getByText('Pla: 2 de 12').waitFor();
  assert.deepEqual((await stored()).settings.planDone, { '2026-12': true });
  await page.getByRole('button', { name: /desembre.*feta/ }).click();
  await page.getByText('Pla: 1 de 12').waitFor();
  assert.deepEqual((await stored()).settings.planDone, {});
  await page.close();
});

t('avisos: cash endarrerit després d\'una aportació i aportació que falta apuntar', async () => {
  const d = structuredClone(FAKE);
  d.snapshots['2026-11-03'] = { values: { f: 64250, v: 9100 }, flows: { f: 1250 } };
  const { page, tab } = await open(d, { clock: '2026-12-25T12:00:00Z' });
  assert.match(await page.innerText('body'), /Actualitza el cash\. Des del 01\/11 has posat 1\.250\s*€/);
  await tab('Registre');
  await camp(page, 0).fill('64.500');
  assert.doesNotMatch(await page.innerText('body'), /Has posat diners\?/);
  await camp(page, 0).fill('72.000');
  assert.match(await page.innerText('body'), /Has posat diners\? Apunta-ho com a moviment; si no, sortirà com a guany/);
  await page.close();
  d.cash.history['2026-11-03'] = { openbank: 28750, tr: 2000, car: 15000, emergency: 6000 };
  const b = await open(d, { clock: '2026-12-25T12:00:00Z' });
  assert.doesNotMatch(await b.page.innerText('body'), /Actualitza el cash\./);
  await b.page.close();
});

t('camps en dues columnes: mateixa amplada i alçada, i res tallat', async () => {
  const { page, tab } = await open();
  for (const width of [340, 390, 430]) {
    await page.setViewportSize({ width, height: 860 });
    for (const [pestanya, boto] of [['Resum', 'Desar el cash'], ['Ajustos', 'Desar els objectius']]) {
      await tab(pestanya);
      const files = await page.getByRole('button', { name: boto }).evaluate((b) => [...b.previousElementSibling.querySelectorAll('input')].map((x) => {
        const r = x.getBoundingClientRect();
        return { y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), tallat: x.type !== 'date' && x.scrollWidth > x.clientWidth };
      }));
      assert.ok(files.length >= 4);
      for (let k = 0; k + 1 < files.length; k += 2) assert.deepEqual(files[k], files[k + 1], `${pestanya} a ${width} px, fila ${k / 2 + 1}`);
      assert.ok(files.every((f) => !f.tallat && f.w === files[0].w));
    }
  }
  await page.close();
});

t('imports: el punt de milers es col·loca sol en escriure, corregir i esborrar', async () => {
  const { page, tab, stored } = await open();
  await tab('Resum');
  const c = page.getByLabel("Saldo d'Openbank");
  assert.equal(await c.inputValue(), '30.000');
  const escriu = async (t) => { await c.fill(''); await c.pressSequentially(t); return c.inputValue(); };
  assert.equal(await escriu('35019,24'), '35.019,24');
  assert.equal(await escriu('35.019,24'), '35.019,24');
  assert.equal(await escriu('35019.24'), '35.019,24', 'teclat amb punt decimal');
  assert.equal(await escriu('2.035'), '2.035');
  assert.equal(await escriu('1234567'), '1.234.567');
  await escriu('40000');
  await c.press('Backspace');
  assert.equal(await c.inputValue(), '4.000', 'mai «40.00», que serien 40 €');
  await c.pressSequentially('55');
  assert.equal(await c.inputValue(), '400.055');
  await escriu('35019,24');
  await c.press('Home'); await c.press('ArrowRight');
  await c.pressSequentially('9');
  assert.equal(await c.inputValue(), '395.019,24', 'corregir pel mig');
  await c.press('Backspace');
  assert.equal(await c.inputValue(), '35.019,24');
  await escriu('350.5');
  await c.blur();
  assert.equal(await c.inputValue(), '350,5');
  await escriu('35019,24');
  await page.getByRole('button', { name: 'Desar el cash' }).click();
  const h = (await stored()).cash.history;
  assert.equal(h[Object.keys(h).sort().pop()].openbank, 35019.24);
  assert.equal(await c.inputValue(), '35.019,24');
  await page.close();
});

t('registre: les dades que arriben del Worker refresquen el formulari i no es perden en desar', async () => {
  const { page, stored, tab, wk } = await open(FAKE, { remote: { updated: 'v1', data: FAKE } });
  await tab('Registre');
  await page.waitForTimeout(900);
  await camp(page, 0).fill('64.000');
  const nou = structuredClone(FAKE);
  nou.snapshots[dia()] = { values: { f: 63500, v: 9200 }, flows: { v: 50 }, at: new Date().toISOString() };
  wk.remote = { updated: 'v2', data: nou };
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => document.querySelectorAll('main input[inputmode=decimal]')[1].value === '9.200');
  assert.equal(await camp(page, 0).inputValue(), '64.000', 'el que estaves escrivint es respecta');
  await desa(page);
  await page.waitForTimeout(2200);
  for (const d of [await stored(), wk.remote.data]) {
    assert.deepEqual(d.snapshots[dia()].values, { f: 64000, v: 9200 });
    assert.deepEqual(d.snapshots[dia()].flows, { v: 50 });
  }
  await page.close();
});

t('registre: buidar un camp l\'esborra, i un import il·legible no desa res', async () => {
  const d = structuredClone(FAKE);
  d.snapshots[dia()] = { values: { f: 63500, v: 9200 }, flows: {} };
  const { page, stored, tab } = await open(d);
  await tab('Registre');
  await camp(page, 0).fill('12abc');
  await desa(page);
  assert.equal((await stored()).snapshots[dia()].values.f, 63500);
  await camp(page, 0).fill('');
  await desa(page);
  assert.deepEqual((await stored()).snapshots[dia()].values, { v: 9200 });
  await page.close();
});

t('registre: compara amb el dia anterior, no amb el mateix dia', async () => {
  const d = structuredClone(FAKE);
  d.snapshots[dia()] = { values: { f: 63500, v: 9200 }, flows: {} };
  const { page, tab } = await open(d);
  await tab('Registre');
  await page.waitForFunction(() => document.querySelector('main input[inputmode=decimal]')?.value === '63.500'); // els camps s'omplen just després d'obrir la pestanya
  const txt = await page.innerText('main');
  assert.match(txt, /el 01\/11: 63\.000,00/);
  assert.match(txt, /\+500,00\s*€ respecte al registre anterior/);
  await page.close();
});

t('registre: si l\'app queda oberta de nit, la data passa a avui (si no estàs escrivint)', async () => {
  for (const escrivint of [false, true]) {
    const { page, tab } = await open(FAKE, { clock: '2026-12-24T20:00:00Z' });
    await tab('Registre');
    const data = page.locator('main input[type=date]').first();
    assert.equal(await data.inputValue(), '2026-12-24');
    if (escrivint) await camp(page, 0).fill('64.000');
    await page.clock.fastForward('14:00:00');
    await page.waitForTimeout(200);
    assert.equal(await data.inputValue(), escrivint ? '2026-12-24' : '2026-12-25');
    if (escrivint) assert.match(await page.innerText('main'), /Del 24\/12, no d'avui/);
    await page.close();
  }
});

t('marcar venut treu l\'ETF del total i reactivar-lo l\'hi torna', async () => {
  const { page, tab, stored } = await open();
  const total = async () => { await tab('Cartera'); return page.innerText('header'); };
  assert.match(await total(), /72\.100,00/);
  await tab('Ajustos');
  await page.getByRole('button', { name: 'Marcar venut' }).nth(1).click();
  assert.match(await total(), /63\.000,00/);
  assert.equal((await stored()).snapshots['2026-11-01'].values.v, 9100, 'l\'historial es conserva');
  await tab('Ajustos');
  await page.getByRole('button', { name: 'Reactivar' }).click();
  assert.match(await total(), /72\.100,00/);
  await page.close();
});

t('afegir un ETF amb guany previ no crea un guany fals del dia', async () => {
  const { page, tab } = await open();
  await tab('Registre');
  await page.getByRole('button', { name: 'Afegir un ETF nou' }).click();
  await page.getByPlaceholder('IWDA', { exact: true }).fill('NOU');
  await page.getByPlaceholder('0,00', { exact: true }).first().fill('1.500');
  await page.getByPlaceholder('el que has invertit en total').fill('1.000');
  await page.getByRole('button', { name: 'Afegir', exact: true }).click();
  assert.match(await page.innerText('header'), /73\.600,00[\s\S]*\+0,00\s*€/);
  await page.close();
});

t('objectius: es desa el pla mensual i la part que surt del cash', async () => {
  const { page, tab, stored } = await open();
  await tab('Ajustos');
  assert.equal(await page.getByLabel('Fidelity, cada mes').inputValue(), '1.300');
  await page.getByLabel('Fidelity, cada mes').fill('1.400');
  await page.getByLabel('Part que surt del cash').fill('1.500');
  await page.getByRole('button', { name: 'Desar els objectius' }).click();
  assert.equal((await stored()).settings?.planMonthly, undefined, 'més cash que aportació: no es desa');
  await page.getByLabel('Part que surt del cash').fill('800');
  await page.getByRole('button', { name: 'Desar els objectius' }).click();
  const st = (await stored()).settings;
  assert.deepEqual([st.planMonthly, st.deployMonthly], [1400, 800]);
  await page.close();
});

t('service worker: funciona sense connexió i no esborra la memòria cau d\'altres apps', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(base + 'manifest.webmanifest');
  await page.evaluate(async () => { await caches.open('runtracker-v2'); await caches.open('ff-etf-v14'); });
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(async () => !(await caches.keys()).includes('ff-etf-v14'));
  assert.ok((await page.evaluate(() => caches.keys())).includes('runtracker-v2'));
  await ctx.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Ajustos' }).first().waitFor();
  await ctx.close();
});

async function origen(host, data, sync) { // l'app servida des d'una adreça concreta, amb el Worker simulat
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  const wk = { remote: { updated: 'v1', data: FAKE }, errada: false };
  await page.route('**/*', async (route) => {
    const q = route.request(), u = new URL(q.url());
    if (u.origin === new URL(host).origin) {
      const f = u.pathname.replace(new URL(host).pathname, '') || 'index.html';
      try { return await route.fulfill({ body: await readFile(join(ROOT, f)), contentType: TYPES[extname(f)] || 'application/octet-stream' }); } catch { return route.fulfill({ status: 404 }); }
    }
    if (q.url() !== WORKER) return route.abort();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (wk.errada || q.headers().authorization !== 'Bearer prova') return route.fulfill({ status: 401, headers, json: {} });
    if (q.method() === 'GET') return route.fulfill({ headers, json: wk.remote });
    const b = q.postDataJSON();
    if (b.base !== wk.remote.updated) return route.fulfill({ status: 409, headers, json: {} });
    wk.remote = { updated: `v${Math.random()}`, data: b.data };
    return route.fulfill({ headers, json: { ok: true, updated: wk.remote.updated } });
  });
  if (data) await page.addInitScript(([k, d, s]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.setItem(k, d); if (s) localStorage.setItem('ff-etf-sync', s); localStorage.setItem('altra-app', 'intacta'); } }, [KEY, JSON.stringify(data), sync && JSON.stringify(sync)]);
  await page.goto(host);
  await page.getByRole('button', { name: 'Ajustos' }).first().waitFor();
  return { page, wk, ctx };
}

t('mudança: de l\'adreça antiga a la nova sense perdre res', async () => {
  const cfg = { url: WORKER, token: 'prova', enabled: true, base: 'v1' };
  const vell = await origen('https://ffontsere.github.io/ff-etf/', FAKE, cfg);
  await vell.page.getByRole('button', { name: 'Copiar el token' }).click();
  await vell.page.getByText('Token copiat i dades al dia').waitFor();
  assert.equal(await vell.page.evaluate(() => navigator.clipboard.readText()), 'prova');
  // amb el Worker caigut no esborra res
  const surt = async () => { await vell.page.getByRole('button', { name: 'Ja les veig a l\'app nova' }).click(); await vell.page.getByRole('button', { name: /Segur\? Toca per esborrar-les/ }).click(); };
  vell.wk.errada = true;
  await surt();
  await vell.page.getByText(/No he esborrat res/).waitFor();
  assert.ok(await vell.page.evaluate((k) => localStorage.getItem(k), KEY));
  vell.wk.errada = false;
  await surt();
  await vell.page.getByText('L\'app s\'ha mudat').waitFor();
  assert.deepEqual(await vell.page.evaluate(() => Object.keys(localStorage).sort()), ['altra-app', 'ff-etf-moved']);
  await vell.page.reload();
  await vell.page.getByText('L\'app s\'ha mudat').waitFor();
  assert.deepEqual(vell.wk.remote.data.snapshots, FAKE.snapshots);
  await vell.ctx.close();
});

t('adreça nova: amb el token recupera les dades del Worker tal com són', async () => {
  const meves = { ...FAKE, products: [{ id: 'p', name: 'Un altre compte', rate: 2 }], settings: { deployMonthly: 500 } };
  const nou = await origen('https://ff-etf.ffontsere.workers.dev/');
  nou.wk.remote = { updated: 'v7', data: meves };
  assert.equal(await nou.page.getByText('L\'app canvia d\'adreça').count(), 0);
  await nou.page.getByLabel('Token de sincronització').fill('dolent');
  await nou.page.getByRole('button', { name: 'Connectar' }).click();
  await nou.page.getByText('No s\'ha pogut connectar: revisa el token').waitFor();
  assert.equal(nou.wk.remote.updated, 'v7');
  await nou.page.getByLabel('Token de sincronització').fill('prova');
  await nou.page.getByRole('button', { name: 'Connectar' }).click();
  await nou.page.waitForFunction((k) => JSON.parse(localStorage.getItem(k) || '{}').etfs?.length === 2, KEY);
  assert.deepEqual(await nou.page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY), meves);
  assert.equal(nou.wk.remote.updated, 'v7', 'no ha reescrit el Worker');
  await nou.ctx.close();
});

t('Worker de l\'adreça pròpia: només serveix l\'app, amb capçaleres de seguretat', async () => {
  const w = (await import('../cloudflare/worker.js')).default;
  const real = globalThis.fetch, demanats = [];
  globalThis.fetch = async (u) => { demanats.push(u); return new Response('hola', { headers: { 'content-type': 'text/html', 'set-cookie': 'a=1' } }); };
  try {
    const get = (p, o) => w.fetch(new Request(`https://ff-etf.ffontsere.workers.dev${p}`, o));
    const r = await get('/');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(r.headers.get('set-cookie'), null);
    assert.match((await get('/lib/react-18.3.1.js')).headers.get('cache-control'), /immutable/);
    for (const p of ['/tests/x', '/CLAUDE.md', '/lib/%2e%2e/x', '/.claude/settings.json', '//altre.com']) assert.equal((await get(p)).status, 404, p);
    assert.equal((await get('/', { method: 'POST' })).status, 405);
    assert.deepEqual(demanats, ['https://ffontsere.github.io/ff-etf/', 'https://ffontsere.github.io/ff-etf/lib/react-18.3.1.js']);
  } finally { globalThis.fetch = real; }
});

t('cartera: posat, valor i guany es veuen junts, en verd o en vermell', async () => {
  const d = structuredClone(FAKE);
  d.snapshots[dia(-1)] = { values: { f: 58000, v: 9000 }, flows: {} };
  for (const [dades, mot] of [[FAKE, /Guanyes/], [d, /Perds/]]) {
    const { page, errors, tab } = await open(dades);
    await tab('Cartera');
    const txt = await page.innerText('main');
    assert.match(txt, /Hi has posat[\s\S]*Ara val/);
    assert.match(txt, mot);
    assert.doesNotMatch(txt, /Rendiment real/);
    await page.getByRole('button', { name: '1M' }).click();
    assert.match(await page.innerText('main'), /valia[\s\S]*Hi has posat des de llavors[\s\S]*Ara val/);
    await tab('Comparar');
    assert.match(await page.innerText('header'), /Hi has posat/);
    assert.deepEqual(errors, []);
    await page.close();
  }
});

// Serveix el repositori amb la versió que toca, com si se'n publiqués una de nova mentre l'app és oberta.
async function publicacions({ antiga = false } = {}) {
  const ara = Number(/ff-etf-v(\d+)/.exec(await readFile(join(ROOT, 'sw.js'), 'utf8'))[1]);
  const st = { v: antiga ? ara - 1 : ara, antiga, paginaVella: false, carregues: 0, peticions: 0 };
  const srv = createServer(async (req, res) => {
    const nom = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html';
    let b;
    try { b = await readFile(join(ROOT, nom)); } catch { res.writeHead(404); return res.end(); }
    if (nom === 'index.html') {
      st.peticions++;
      const v = st.paginaVella ? ara : st.v;
      b = String(b).replaceAll(`"ff-etf-v${ara}"`, `"ff-etf-v${v}"`).replace('<body>', `<body data-v="${st.antiga ? 'antiga' : v}">`);
      // Com les pàgines fins a la v1.8.2: ni saben la seva versió ni responen al service worker.
      if (st.antiga) b = b.replace(/const BUILD = .*/, 'const BUILD = "";').replace('"ff-etf-build"', '"res"').replace('async function reloadIfOld() {', 'async function reloadIfOld() { return;');
    }
    if (nom === 'sw.js') b = String(b).replaceAll(`"ff-etf-v${ara}"`, `"ff-etf-v${st.v}"`);
    if (nom === 'sw.js' && st.antiga) b = b.replaceAll('< VERSION', '< 0').replaceAll('>= VERSION', '>= 0').replace('let lastFix = 0', 'let lastFix = Infinity');
    res.writeHead(200, { 'Content-Type': TYPES[extname(nom)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(b);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  obertes.push(srv);
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
  const page = await ctx.newPage();
  const url = `http://127.0.0.1:${srv.address().port}/`;
  await page.addInitScript(([k, d]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, d); }, [KEY, JSON.stringify(FAKE)]);
  page.on('domcontentloaded', () => { if (page.url() === url) st.carregues++; });
  await page.goto(url);
  await page.waitForFunction((n) => navigator.serviceWorker.controller && caches.has(n), `ff-etf-v${st.v}`);
  return {
    st, ara, page,
    versio: () => page.evaluate(() => Number(document.body.dataset.v)),
    torna: () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))),
    tanca: async () => { await ctx.close(); srv.close(); srv.closeAllConnections(); },
  };
}
const esperaVersio = (page, v) => page.waitForFunction((n) => document.body?.dataset.v === String(n), v, { timeout: 10000 });

t('versió nova: en tornar a l\'app oberta es recarrega sola, un sol cop', async () => {
  const { st, ara, page, torna, tanca } = await publicacions();
  await page.waitForTimeout(800);
  const abans = st.carregues;
  st.v = ara + 1;
  await torna();
  await esperaVersio(page, ara + 1);
  await page.waitForTimeout(1200);
  assert.equal(st.carregues, abans + 1);
  await tanca();
});

t('versió nova: no es recarrega amb un import a mig escriure; després de desar, sí', async () => {
  const { st, ara, page, versio, torna, tanca } = await publicacions();
  await page.getByRole('button', { name: /Registre/ }).last().click();
  await camp(page, 0).fill('64.035');
  st.v = ara + 1;
  await torna();
  await page.waitForFunction((n) => caches.has(n), `ff-etf-v${ara + 1}`);
  await page.waitForTimeout(1000);
  assert.equal(await versio(), ara);
  assert.equal(await camp(page, 0).inputValue(), '64.035');
  await desa(page);
  await torna();
  await esperaVersio(page, ara + 1);
  const d = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  assert.ok(Object.values(d.snapshots).some((s) => s.values.f === 64035), 'el valor desat hi continua');
  await tanca();
});

t('versió nova: si el servidor encara dona la pàgina vella, no s\'instal·la a mitges ni entra en bucle', async () => {
  const { st, ara, page, versio, torna, tanca } = await publicacions();
  await page.waitForTimeout(800);
  const abans = st.carregues;
  st.v = ara + 1;
  st.paginaVella = true;
  await torna();
  await page.waitForTimeout(2000);
  assert.equal(st.carregues, abans);
  assert.equal(await versio(), ara);
  st.paginaVella = false; // ara sí que hi ha la pàgina nova
  await torna();
  await esperaVersio(page, ara + 1);
  await tanca();
});

t('una pàgina antiga oberta es torna a carregar sola en publicar aquesta versió', async () => {
  const { st, ara, page, tanca } = await publicacions({ antiga: true });
  assert.equal(await page.evaluate(() => document.body.dataset.v), 'antiga');
  st.v = ara;
  st.antiga = false;
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => { r.update(); }));
  await esperaVersio(page, ara);
  const n = st.carregues;
  await page.waitForTimeout(3500);
  assert.equal(st.carregues, n, 'un sol cop');
  await tanca();
});

t('en recuperar l\'app tancada no es fa servir la còpia HTTP, ni una pàgina més vella que el service worker', async () => {
  const { st, ara, page, versio, tanca } = await publicacions();
  await page.waitForTimeout(800);
  await page.goto('about:blank');
  const n = st.peticions;
  await page.goBack(); // el navegador demana la còpia desada sense validar-la, com quan Android recupera l'app
  await esperaVersio(page, ara);
  assert.ok(st.peticions > n, 'ha anat al servidor');
  st.antiga = true;
  await page.reload();
  assert.notEqual(await page.evaluate(() => document.body.dataset.v), 'antiga');
  await tanca();
});

t('en refrescar es queda a la mateixa pantalla; en una obertura nova, comença pel Resum', async () => {
  const { page, tab, errors } = await open();
  const actual = () => page.locator('[aria-current]').first().innerText().then((x) => x.trim());
  assert.equal(await actual(), 'Resum');
  for (const nom of ['Registre', 'Cartera', 'Comparar', 'Ajustos', 'Resum']) {
    await tab(nom);
    await page.reload();
    await page.getByRole('button', { name: /Ajustos/ }).first().waitFor();
    assert.equal(await actual(), nom);
  }
  assert.deepEqual(errors, []);
  await page.close();
});

t('sw.js i index.html porten la mateixa versió', async () => {
  const de = async (f, re) => re.exec(await readFile(join(ROOT, f), 'utf8'))[1];
  assert.equal(await de('index.html', /const BUILD = "([^"]+)"/), await de('sw.js', /const CACHE = "([^"]+)"/));
});
