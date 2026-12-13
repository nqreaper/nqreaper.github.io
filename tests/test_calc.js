// Testy kalkulatora pozycji (node tests/test_calc.js)
const assert = require("assert");
const { positionSize: ps, INSTR } = require("../site/assets/app.js");
const I = (id) => INSTR.find((i) => i.id === id);
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const base = (id, extra) => Object.assign({ capital: 10000, mode: "pct", risk: 1, pv: I(id).pv, tick: I(id).tick, step: I(id).step }, extra);

t("MNQ: 1% z 10k, SL 30 pkt -> 1 kontrakt (60 $)", () => {
  const r = ps(base("MNQ", { entry: 21500, sl: 21470, tp: 21590 }));
  assert.strictEqual(r.qty, 1); assert.strictEqual(r.risk, 60); assert.strictEqual(r.ticks, 120);
  assert.ok(r.long); assert.strictEqual(r.rr, 3); assert.strictEqual(r.reward, 180);
});
t("NQ: za duże ryzyko na kontrakt -> 0 kontraktów", () => {
  const r = ps(base("NQ", { entry: 21500, sl: 21470 }));
  assert.strictEqual(r.qty, 0); assert.strictEqual(r.perUnit, 600);
});
t("GC short, ryzyko kwotowo 500 $, SL 4 pkt -> 1 kontrakt", () => {
  const r = ps(base("GC", { mode: "usd", risk: 500, entry: 3700, sl: 3704, tp: 3688 }));
  assert.strictEqual(r.qty, 1); assert.ok(!r.long); assert.strictEqual(r.rr, 3);
});
t("XAU lot 0.01: 1% z 10k, SL 5 $ -> 0.2 lota", () => {
  const r = ps(base("XAU", { entry: 3700, sl: 3695 }));
  assert.strictEqual(r.qty, 0.2); assert.strictEqual(Math.round(r.risk), 100);
});
t("Walidacja", () => {
  assert.ok(ps(base("MNQ", { entry: 100, sl: 100 })).err);
  assert.ok(ps(base("MNQ", { entry: NaN, sl: 100 })).err);
  assert.ok(ps(base("MNQ", { capital: 0, entry: 1, sl: 2 })).err);
  assert.ok(ps(base("MNQ", { mode: "usd", risk: 20000, entry: 1, sl: 2 })).err);
  assert.ok(ps(base("MNQ", { entry: 21500, sl: 21470, tp: 21400 })).tpWarn);
});
console.log(n + " testów OK");
