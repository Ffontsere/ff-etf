// Càlculs de la cartera (index.html) amb dades inventades.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './load-app.mjs';

const A = loadApp([
  'DAY', 'ts', 'parseNum', 'parseMoney', 'buildTimeline', 'twrBetween', 'annualize', 'simulateFixed',
  'solveEquivalentRate', 'CASH_DEFAULT', 'latestCash', 'cashAt', 'splitBuckets', 'summarize',
  'DEPLOY', 'pendingDeployment', 'longTermSplit',
  'uid', 'OPENBANK', 'MIGRATION', 'migrate', 'ISO_DAY', 'validateData',
]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const rows = (snapshots, etfs = [{ id: 'w', ticker: 'IWDA' }]) => A.buildTimeline({ etfs, snapshots });

test('imports: «2.035» són 2.035 €, no 2,035', () => {
  const cas = [['2.035', 2035], ['2.035,50', 2035.5], ['1.234.567', 1234567], ['12,5', 12.5], ['1 000 €', 1000],
    ['0,75', 0.75], ['', null], ['abc', null], [null, null]];
  for (const [v, esperat] of cas) assert.equal(A.parseMoney(v), esperat, String(v));
});

test('TWR per ETF: les aportacions no compten com a rendiment', () => {
  const r = rows({
    '2026-01-01': { values: { w: 1000 }, flows: { w: 1000 } },
    '2026-02-01': { values: { w: 1100 }, flows: {} },              // +10 %
    '2026-03-01': { values: { w: 1700 }, flows: { w: 500 } },      // aporta 500: (1700-500)/1100
  });
  near(r[1].per.w.idx, 110);
  near(r[2].per.w.idx, 110 * 1200 / 1100);
  assert.equal(r[2].per.w.cum, 1500);
  assert.equal(r[2].invested, 1500);
});

test('TWR: aportació en un dia sense valor es descompta al registre següent', () => {
  const r = rows({
    '2026-01-01': { values: { w: 1000 }, flows: { w: 1000 } },
    '2026-01-15': { values: {}, flows: { w: 200 } },               // només l'aportació
    '2026-02-01': { values: { w: 1320 }, flows: {} },              // (1320-200)/1000 = +12 %
  });
  assert.equal(r[1].per.w.value, 1200, 'el valor provisional suma l\'aportació');
  near(r[2].per.w.idx, 112);
});

test('TWR de la cartera amb dos ETF', () => {
  const r = rows({
    '2026-01-01': { values: { a: 1000, b: 1000 }, flows: {} },
    '2026-02-01': { values: { a: 1100, b: 950 }, flows: {} },      // total 2050 → +2,5 %
    '2026-03-01': { values: { a: 1100, b: 1950 }, flows: { b: 1000 } }, // aportació: (3050-1000)/2050 = 0 %
  }, [{ id: 'a', ticker: 'A' }, { id: 'b', ticker: 'B' }]);
  near(r[1].idx, 102.5);
  near(r[2].idx, 102.5);
  near(A.twrBetween(r[0].idx, r[1].idx), 0.025);
});

test('anualització: res amb menys de 25 dies', () => {
  assert.equal(A.annualize(0.01, 20), null);
  near(A.annualize(0.1, 365), 0.1);
  near(A.annualize(0.21, 730), 0.1);
});

test('comparació amb el compte remunerat: tipus equivalent', () => {
  const r = rows({ '2026-01-01': { values: { w: 1000 }, flows: { w: 1000 } }, '2027-01-01': { values: { w: 1032.5 }, flows: {} } });
  const sim = A.simulateFixed(r, 3.25);
  near(sim[1].bal, 1032.5, 1e-6);
  near(A.solveEquivalentRate(r), 3.25, 1e-6);
});

test('Vanguard compta com a part segura; emergència i cotxe surten de l\'Openbank', () => {
  const data = { etfs: [{ id: 'f', ticker: 'FID', name: 'Fidelity MSCI World' }, { id: 'v', ticker: 'VAN', name: 'Vanguard bonds' },
    { id: 'x', ticker: 'OLD', archived: true }] };
  const row = { per: { f: { value: 70000 }, v: { value: 10000 }, x: { value: 0 } } }; // buildTimeline deixa els venuts a 0 des de la venda
  const b = A.splitBuckets(data, row, { openbank: 30000, tr: 5000, car: 15000, emergency: 6000 });
  assert.deepEqual({ ...b }, { invested: 70000, bonds: 10000, emergency: 6000, car: 15000, safe: 9000 + 5000 + 10000,
    total: 70000 + 24000 + 15000 + 6000, cash: 35000 });
  // Banda 70/30: part segura sobre (invertit + segur)
  near(b.safe / (b.invested + b.safe), 24000 / 94000);
});

test('si l\'Openbank no arriba per a emergència + cotxe, s\'avisa', () => {
  const data = { etfs: [], cash: { history: { '2026-11-01': { openbank: 10000, tr: 0, car: 15000, emergency: 6000 } } } };
  const s = A.summarize(data, []);
  assert.equal(s.short, true);
  assert.equal(s.emergency, 6000);
  assert.equal(s.car, 4000);
});

test('cashAt: agafa l\'últim registre de liquiditat fins a la data', () => {
  const data = { cash: { history: { '2026-01-01': { openbank: 1 }, '2026-03-01': { openbank: 3 } } } };
  assert.equal(A.cashAt(data, '2026-02-15').openbank, 1);
  assert.equal(A.cashAt(data, '2026-03-01').openbank, 3);
  assert.equal(A.cashAt(data, '2025-12-31'), null);
});

test('migració: una còpia antiga es carrega i Openbank queda el primer producte', () => {
  const vella = { etfs: [], snapshots: {}, products: [{ id: 'r', name: 'Revolut' }, { id: 'p', name: 'Dipòsit X' }] };
  const d = A.migrate(vella);
  assert.equal(d.migrated, A.MIGRATION);
  assert.match(d.products[0].name, /Openbank/);
  assert.deepEqual([...d.products.slice(1).map((p) => p.name)], ['Dipòsit X']);
  assert.equal(A.migrate(d), d, 'idempotent');
});

test('restauració: valida l\'esquema abans d\'acceptar una còpia', () => {
  assert.equal(A.validateData({ etfs: [{ id: 'a', ticker: 'A' }], snapshots: { '2026-01-01': { values: { a: '10' } } } }), null);
  assert.match(A.validateData([]), /còpia/);
  assert.match(A.validateData({ snapshots: {} }), /ETF/);
  assert.match(A.validateData({ etfs: [], snapshots: { '1/1/2026': {} } }), /data invàlida/);
  assert.match(A.validateData({ etfs: [], snapshots: { '2026-01-01': { values: { a: 'deu' } } } }), /valor invàlid/);
  assert.match(A.validateData({ etfs: [{ ticker: 'A' }], snapshots: {} }), /identificador/);
});

test('ETF venut: surt del valor des de la venda, conserva el guany i no altera el rendiment', () => {
  const snaps = {
    '2026-01-01': { values: { a: 1000, b: 500 }, flows: { a: 1000, b: 500 } },
    '2026-02-01': { values: { a: 1100, b: 600 }, flows: {} },
    '2026-03-01': { values: { a: 1210 }, flows: {} },
  };
  const e = (o) => [{ id: 'a', ticker: 'A' }, { id: 'b', ticker: 'B', ...o }];
  const viu = rows(snaps, e({}));
  for (const o of [{ archived: true, archivedAt: '2026-02-01' }, { archived: true }]) { // també els marcats abans de la v1.6, sense data
    const r = rows(snaps, e(o));
    assert.equal(r[0].total, 1500, 'abans de la venda no canvia');
    assert.equal(r[1].total, 1100);
    near(r[1].idx, viu[1].idx);
    near(r[2].idx, r[1].idx * 1.1);
    assert.equal(r[2].total - r[2].invested, 310, 'guany: 210 de A i 100 de B');
  }
  assert.equal(viu[2].total, 1810);
});

test('posició amb guany previ: entra pel seu valor i no compta com a guany del dia', () => {
  const snaps = { '2026-01-01': { values: { a: 1000 }, flows: { a: 1000 } }, '2026-02-01': { values: { a: 1000, n: 1500 }, flows: { n: 1000 } } };
  const r = rows(snaps, [{ id: 'a', ticker: 'A' }, { id: 'n', ticker: 'N', prior: true }]);
  near(r[1].idx, 100);
  assert.equal(r[1].total - r[0].total - r[1].ext, 0);
  assert.equal(r[1].total - r[1].invested, 500, 'el guany total sí que hi és');
});

test('desplegament pendent: mateix criteri que el bot', () => {
  const left = (d) => A.pendingDeployment(750, d).left;
  assert.deepEqual(['2026-11-01', '2026-11-02', '2026-12-24', '2027-01-03', '2027-01-04', '2027-10-03', '2027-10-04'].map(left), [12, 11, 10, 10, 9, 1, 0]);
  const st = { deployMonthly: 750 };
  const x = A.longTermSplit({ invested: 6000, safe: 14000, bonds: 0 }, st, '2027-01-11');
  assert.deepEqual({ ...x }, { left: 9, pending: 6750, invested: 12750, safe: 7250, total: 20000 }); // 36,3 % segur, com el bot
  assert.equal(A.longTermSplit({ invested: 0, safe: 3000, bonds: 1000 }, st, '2027-01-11').pending, 2000, 'mai més que el cash');
  assert.equal(A.longTermSplit({ invested: 1, safe: 1, bonds: 0 }, { deployMonthly: 0 }, '2027-01-11').pending, 0);
});
