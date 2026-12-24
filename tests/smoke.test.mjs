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
after(async () => { await browser?.close(); server?.close(); });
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
  const { page } = await open({ ...FAKE, settings: { deployMonthly: 0 } }); // sense desplegament pendent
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

t('resum: el desplegament pendent compta com a invertit', async () => {
  const { page } = await open(FAKE, { clock: '2027-01-11T12:00:00Z' });
  assert.match(await page.innerText('body'), /Compta com a invertits els 6\.750\s*€.*9 aportacions/);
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
  await page.waitForFunction(() => document.querySelectorAll('main input[inputmode=decimal]')[1].value === '9200');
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

t('objectius: es desa el desplegament mensual', async () => {
  const { page, tab, stored } = await open();
  await tab('Ajustos');
  await page.getByLabel('Desplegament mensual').fill('800');
  await page.getByRole('button', { name: 'Desar els objectius' }).click();
  assert.equal((await stored()).settings.deployMonthly, 800);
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
