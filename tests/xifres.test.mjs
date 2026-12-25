// Doble comprovació: milers de carteres inventades, calculades per l'app i per un segon mètode que no comparteix codi amb ella.
import test from "node:test";
import assert from "node:assert/strict";
import * as loader from "./load-app.mjs";
const loadApp = loader.loadApp || loader.default;
const A = loadApp(["nf", "eur", "DAY", "ts", "todayISO", "shortDate", "buildTimeline", "simulateFixed", "moneySummary", "fairRows", "parseNum", "parseMoney", "groupMoney", "isGrouped", "typeMoney", "cashText"]);

let seed = 20261225;
const rnd = () => {
  seed = seed + 0x6d2b79f5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const cents = (x) => Math.round(x * 100) / 100;
const day = (k) => new Date(Date.UTC(2026, 7, 15) + k * 864e5).toISOString().slice(0, 10);

function cartera() {
  const etfs = [0, 1, 2, 3].slice(0, 1 + Math.floor(rnd() * 4)).map((i) => ({ id: "e" + i, ticker: "T" + i, name: "ETF " + i }));
  const v = {}, snapshots = {};
  for (let j = 0, k = 0, n = 5 + Math.floor(rnd() * 40); j < n; j++) {
    k += 1 + Math.floor(rnd() * 4);
    const values = {}, flows = {};
    for (const e of etfs) {
      if (v[e.id] == null) {
        const x = rnd();
        if (x < 0.4) {
          v[e.id] = values[e.id] = cents(50 + rnd() * 3000);
          const previ = rnd() < 0.3;
          flows[e.id] = previ ? cents(v[e.id] * (0.7 + rnd() * 0.5)) : v[e.id];
          if (previ) e.prior = true;
        } else if (x < 0.45) v[e.id] = flows[e.id] = 10 + Math.round(rnd() * 500);
        continue;
      }
      let f = rnd() < 0.12 ? cents(rnd() * 1500 - 200) : 0;
      if (-f > v[e.id] / 2) f = 0;
      if (f) flows[e.id] = f;
      if (rnd() < 0.8) v[e.id] = values[e.id] = cents(v[e.id] * (0.95 + rnd() * 0.1) + f);
      else v[e.id] += f;
    }
    if (Object.keys(values).length || Object.keys(flows).length) snapshots[day(k)] = { values, flows };
  }
  return { etfs, snapshots };
}
// Segon mètode: l'últim valor apuntat més el que s'hi ha posat després, i la suma directa de les aportacions.
const valor = (d, id, fins) => {
  const ks = Object.keys(d.snapshots).filter((k) => k <= fins).sort();
  const i = ks.findLastIndex((k) => d.snapshots[k].values[id] != null);
  const resta = ks.slice(i + 1).filter((k) => d.snapshots[k].flows[id]);
  if (i < 0 && !resta.length) return null;
  return (i < 0 ? 0 : d.snapshots[ks[i]].values[id]) + resta.reduce((s, k) => s + d.snapshots[k].flows[id], 0);
};
const posat = (d, id, des, fins) => Object.entries(d.snapshots).filter(([k]) => k > des && k <= fins).reduce((s, [, x]) => s + (x.flows[id] || 0), 0);
const sum = (d, f) => d.etfs.reduce((s, e) => s + f(e), 0);

test("3.000 carteres: posat, valor, guany i comparació quadren amb un segon mètode", () => {
  let fetes = 0;
  for (let n = 0; n < 3000; n++) {
    const d = cartera();
    const ks = Object.keys(d.snapshots).sort();
    if (ks.length < 2) continue;
    const L = ks.at(-1), rows = A.buildTimeline(d);
    const igual = (que, a, b) => assert.ok(Math.abs(a - b) < 0.005, `${que}: app ${a}, segon mètode ${b}\n${JSON.stringify(d)}`);
    const V = sum(d, (e) => valor(d, e.id, L) ?? 0), P = sum(d, (e) => posat(d, e.id, "", L));
    const tot = A.moneySummary(rows, true);
    igual("valor", tot.value, V);
    igual("posat", tot.put, P);
    igual("guany", tot.gain, V - P);
    igual("abans + des de", tot.before + tot.since, V - P);
    const s0 = ks[Math.floor(rnd() * (ks.length - 1))];
    const g = sum(d, (e) => {
      const v1 = valor(d, e.id, L), v0 = valor(d, e.id, s0);
      if (v1 == null) return 0;
      if (v0 == null && e.prior) {
        const k = ks.find((x) => d.snapshots[x].values[e.id] != null);
        return v1 - d.snapshots[k].values[e.id] - posat(d, e.id, k, L);
      }
      return v1 - (v0 ?? 0) - posat(d, e.id, s0, L);
    });
    igual("guany del període", A.moneySummary(rows.filter((r) => r.date >= s0), false).gain, g);
    igual("compte al 0 %", A.simulateFixed(A.fairRows(rows), 0).at(-1).bal, V - tot.since);
    fetes++;
  }
  assert.ok(fetes > 2900, "s'han de comprovar de debò");
});

test("una compra apuntada sense valor no surt com a pèrdua", () => {
  const rows = A.buildTimeline({ etfs: [{ id: "a", ticker: "A" }, { id: "b", ticker: "B" }], snapshots: {
    "2026-09-01": { values: { a: 1000 }, flows: { a: 1000 } },
    "2026-09-02": { values: { a: 1000 }, flows: { b: 300 } }
  } });
  const m = A.moneySummary(rows, true);
  assert.equal(m.put, 1300);
  assert.equal(m.value, 1300);
  assert.equal(m.gain, 0);
});

test("parseMoney: milers amb signe, format anglès i textos que no són un import", () => {
  const casos = { "-2.035": -2035, "-2.035,50": -2035.5, "1,234.56": 1234.56, "0.350": 0.35, "2.035": 2035, "2035,5": 2035.5, "1.300.000": 1300000 };
  for (const [t, n] of Object.entries(casos)) assert.equal(A.parseMoney(t), n, t);
  for (const t of ["12abc", "1.23,4", ""]) assert.equal(A.parseMoney(t), null, t);
});

test("camps d'import: 20.000 imports escrits tecla a tecla, i esborrats, es llegeixen bé", () => {
  for (let n = 0; n < 20000; n++) {
    const x = cents(rnd() * 10 ** (1 + Math.floor(rnd() * 6))) * (rnd() < 0.2 ? -1 : 1);
    const pla = String(x).replace(".", ",");
    for (const t of [pla, pla.replace(",", ".")]) {
      if (t.includes(".") && /\.\d{3}$/.test(t)) continue;
      let v = "";
      for (const c of t) v = A.typeMoney(v, v + c);
      assert.equal(A.parseMoney(v), x, `${t} → ${v}`);
    }
    let v = A.cashText(x);
    assert.equal(A.parseMoney(v), x, v);
    const enter = v.split(",")[0];
    if (enter.replace(/\D/g, "").length > 1) {
      const w = A.typeMoney(enter, enter.slice(0, -1));
      assert.equal(A.parseMoney(w), Number(enter.replace(/\./g, "").slice(0, -1)), `esborrar l'última xifra de ${enter} → ${w}`);
    }
  }
});
