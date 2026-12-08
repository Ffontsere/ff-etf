// Prova de fum al navegador (Playwright) amb DADES INVENTADES, mai les reals.
// React, ReactDOM, prop-types i Recharts se serveixen des de node_modules (mateixes
// versions que index.html) en lloc d'unpkg: la prova no depèn de la xarxa.
// La resta de peticions externes (fonts, Worker) es bloquegen.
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
catch { falta = "falta Playwright: npm i --no-save playwright && npx playwright install chromium"; }
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NM = join(ROOT, 'node_modules');
const UNPKG = {
  '/react@18.3.1/umd/react.production.min.js': 'react/umd/react.production.min.js',
  '/react-dom@18.3.1/umd/react-dom.production.min.js': 'react-dom/umd/react-dom.production.min.js',
  '/prop-types@15.8.1/prop-types.min.js': 'prop-types/prop-types.min.js',
  '/recharts@2.15.4/umd/Recharts.js': 'recharts/umd/Recharts.js',
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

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

async function open(data = FAKE) {
  const page = await browser.newPage({ viewport: { width: 400, height: 860 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.route((u) => !u.href.startsWith(base), (route) => {
    const u = new URL(route.request().url());
    const local = u.hostname === 'unpkg.com' && UNPKG[u.pathname];
    return local ? route.fulfill({ path: join(NM, local), contentType: 'text/javascript' }) : route.abort();
  });
  await page.addInitScript(([k, d]) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(k, d); sessionStorage.setItem('seeded', '1'); } }, [KEY, JSON.stringify(data)]);
  await page.goto(base);
  await page.getByRole('button', { name: /Ajustos/ }).first().waitFor();
  const stored = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  const tab = async (name) => { await page.getByRole('button', { name: new RegExp(name) }).last().click(); };
  return { page, errors, stored, tab };
}

t('carrega i totes les pestanyes es mostren sense errors de consola', async () => {
  const { page, errors, tab } = await open();
  for (const t of ['Resum', 'Registre', 'Cartera', 'Comparar', 'Ajustos']) {
    await tab(t);
    await page.waitForTimeout(150);
  }
  assert.deepEqual(errors, []);
  await page.close();
});

t('resum: banda 70/30 calculada amb invertit + segur', async () => {
  const { page } = await open();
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
