// Testy logiki sesji (node tests/test_sessions.js)
const assert = require("assert");
const A = require("../site/assets/app.js");
const S = (id) => A.SESS.find((s) => s.id === id);
const waw = (t) => new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", hour12: false }).format(t);
let n = 0;
function t(name, fn) { fn(); n++; console.log("ok -", name); }

t("zoned() zimą i latem", () => {
  assert.strictEqual(A.zoned(2026, 12, 14, 8, 0, "America/New_York"), Date.UTC(2026, 11, 14, 13, 0));
  assert.strictEqual(A.zoned(2026, 7, 14, 8, 0, "America/New_York"), Date.UTC(2026, 6, 14, 12, 0));
  assert.strictEqual(A.zoned(2026, 7, 14, 8, 0, "Europe/London"), Date.UTC(2026, 6, 14, 7, 0));
});

t("Nowy Jork w Warszawie: zima 14:00–23:00", () => {
  const a = Date.UTC(2026, 11, 14, 0, 0), iv = A.sessionIntervals(S("ny"), a, a + 864e5);
  assert.ok(iv.some((x) => waw(x.s) === "14:00" && waw(x.e) === "23:00"));
});

t("Luka czasu letniego USA/UE (marzec): NY otwiera o 13:00 czasu PL", () => {
  const a = Date.UTC(2026, 2, 16, 0, 0), iv = A.sessionIntervals(S("ny"), a, a + 864e5);
  assert.ok(iv.some((x) => waw(x.s) === "13:00"));
});

t("Londyn latem 09:00–18:00 czasu PL", () => {
  const a = Date.UTC(2026, 6, 15, 0, 0), iv = A.sessionIntervals(S("lon"), a, a + 864e5);
  assert.ok(iv.some((x) => waw(x.s) === "09:00" && waw(x.e) === "18:00"));
});

t("Sydney zimą (lato w Australii) otwiera się poprzedniego dnia wieczorem", () => {
  const a = Date.UTC(2026, 11, 13, 23, 0), iv = A.sessionIntervals(S("syd"), a - 864e5, a + 864e5);
  assert.ok(iv.some((x) => waw(x.s) === "21:00"));
});

t("Weekend: brak sesji w sobotę", () => {
  const a = Date.UTC(2026, 11, 12, 6, 0);
  ["tok", "lon", "ny"].forEach((id) => assert.strictEqual(A.sessionIntervals(S(id), a, a + 6 * 36e5).length, 0));
  assert.ok(A.wkClosed(a));
  assert.ok(!A.wkClosed(Date.UTC(2026, 11, 15, 12, 0)));
});

t("Nakładanie Londyn + Nowy Jork zimą 14:00–18:00 PL", () => {
  const a = Date.UTC(2026, 11, 14, 0, 0), b = a + 864e5;
  const ov = A.overlaps([A.sessionIntervals(S("lon"), a, b), A.sessionIntervals(S("ny"), a, b)]);
  assert.ok(ov.some((x) => waw(x.s) === "14:00" && waw(x.e) === "18:00"));
});

t("Tydzień kalendarza: w weekend pokazuje nadchodzący", () => {
  const fri = Date.UTC(2026, 11, 11, 20, 0), sat = Date.UTC(2026, 11, 12, 8, 0), sun = Date.UTC(2026, 11, 13, 18, 30);
  assert.strictEqual(A.displayWeek(fri)[0], Date.UTC(2026, 11, 6, 23, 0));
  assert.strictEqual(A.displayWeek(sat)[0], Date.UTC(2026, 11, 13, 23, 0));
  assert.strictEqual(A.displayWeek(sun)[0], Date.UTC(2026, 11, 13, 23, 0));
});

console.log(n + " testów OK");
