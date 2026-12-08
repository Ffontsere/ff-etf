// Fusió local ↔ Worker ff-agent (mergeData a index.html) amb dades inventades.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './load-app.mjs';

const { mergeData } = loadApp(['DAY', 'TOMB_DAYS', 'mergeTomb', 'hasVal', 'mergeSnap', 'mergeData']);
const plain = (x) => JSON.parse(JSON.stringify(x));
const ara = (dies = 0) => new Date(Date.now() - dies * 864e5).toISOString();
const base = (o = {}) => ({ etfs: [{ id: 'w', ticker: 'IWDA' }], snapshots: {}, ...o });

test('un valor manual no el sobreescriu el registre automàtic del bot', () => {
  const local = base({ snapshots: { '2026-11-01': { values: { w: 1234 }, flows: {}, at: ara(2) } } });
  const remote = base({ snapshots: { '2026-11-01': { values: { w: 1200 }, flows: {}, auto: { w: true }, at: ara(1) } } });
  const s = plain(mergeData(local, remote)).snapshots['2026-11-01'];
  assert.equal(s.values.w, 1234);
  assert.equal(s.auto, undefined);
});

test('un valor automàtic sí que el substitueix un valor manual posterior', () => {
  const local = base({ snapshots: { '2026-11-01': { values: { w: 1200 }, flows: {}, auto: { w: true }, at: ara(2) } } });
  const remote = base({ snapshots: { '2026-11-01': { values: { w: 1234 }, flows: {}, at: ara(1) } } });
  assert.equal(plain(mergeData(local, remote)).snapshots['2026-11-01'].values.w, 1234);
});

test('dos valors manuals: guanya el més recent', () => {
  const local = base({ snapshots: { '2026-11-01': { values: { w: 1 }, flows: {}, at: ara(1) } } });
  const remote = base({ snapshots: { '2026-11-01': { values: { w: 2 }, flows: {}, at: ara(2) } } });
  assert.equal(plain(mergeData(local, remote)).snapshots['2026-11-01'].values.w, 1);
  assert.equal(plain(mergeData(remote, local)).snapshots['2026-11-01'].values.w, 1);
});

test('una aportació no es perd encara que l\'altre costat no tingui valor', () => {
  const local = base({ snapshots: { '2026-11-01': { values: {}, flows: { w: 500 }, at: ara(1) } } });
  const remote = base({ snapshots: { '2026-11-01': { values: {}, flows: {}, at: ara(2) } } });
  assert.equal(plain(mergeData(local, remote)).snapshots['2026-11-01'].flows.w, 500);
});

test('registres de dates diferents: es conserven tots', () => {
  const local = base({ snapshots: { '2026-11-01': { values: { w: 1 }, flows: {} } } });
  const remote = base({ snapshots: { '2026-11-08': { values: { w: 2 }, flows: {} } } });
  assert.deepEqual(Object.keys(plain(mergeData(local, remote)).snapshots).sort(), ['2026-11-01', '2026-11-08']);
});

test('ETF esborrat en un aparell: desapareix també dels registres', () => {
  const local = base({ etfs: [{ id: 'w', ticker: 'IWDA' }, { id: 'x', ticker: 'OLD' }],
    snapshots: { '2026-11-01': { values: { w: 1, x: 2 }, flows: {} }, '2026-10-01': { values: { x: 5 }, flows: {} } } });
  const remote = base({ tomb: { etfs: { x: ara(1) } } });
  const out = plain(mergeData(local, remote));
  assert.deepEqual(out.etfs.map((e) => e.id), ['w']);
  assert.deepEqual(out.snapshots['2026-11-01'].values, { w: 1 });
  assert.equal(out.snapshots['2026-10-01'], undefined, 'un registre que només era de l\'ETF esborrat desapareix');
});

test('registre esborrat: desapareix, però no si s\'ha tornat a editar després', () => {
  const remote = base({ tomb: { snaps: { '2026-11-01': ara(2) } } });
  const vell = base({ snapshots: { '2026-11-01': { values: { w: 1 }, flows: {}, at: ara(3) } } });
  const nou = base({ snapshots: { '2026-11-01': { values: { w: 1 }, flows: {}, at: ara(1) } } });
  assert.equal(plain(mergeData(vell, remote)).snapshots['2026-11-01'], undefined);
  assert.ok(plain(mergeData(nou, remote)).snapshots['2026-11-01']);
});

test('les marques d\'esborrat caduquen als 120 dies', () => {
  const remote = base({ tomb: { snaps: { '2026-01-01': ara(200), '2026-02-01': ara(10) } } });
  assert.deepEqual(Object.keys(plain(mergeData(base(), remote)).tomb.snaps), ['2026-02-01']);
});

test('participacions: guanya la més recent; liquiditat: unió, el local mana', () => {
  const local = base({ etfs: [{ id: 'w', ticker: 'IWDA', shares: 10, sharesAt: ara(5) }],
    cash: { history: { '2026-11-01': { openbank: 1 }, '2026-11-08': { openbank: 8 } } } });
  const remote = base({ etfs: [{ id: 'w', ticker: 'IWDA', shares: 12, sharesAt: ara(1) }],
    cash: { history: { '2026-11-01': { openbank: 99 }, '2026-10-01': { openbank: 7 } } } });
  const out = plain(mergeData(local, remote));
  assert.equal(out.etfs[0].shares, 12);
  assert.deepEqual(out.cash.history, { '2026-10-01': { openbank: 7 }, '2026-11-01': { openbank: 1 }, '2026-11-08': { openbank: 8 } });
});
