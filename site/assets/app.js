/* Monitor rynkowy – wersja darmowa. Czysty JS, bez zależności. */
(function () {
  "use strict";
  var TZ = "Europe/Warsaw";
  var BRAND = "NQ Reaper 5";
  var LOCK_MSG = "Tylko dla członków Black Ops";
  var DATA_URL = "data/data.json";
  var DAY_MS = 864e5, H = 36e5, M = 6e4;
  var S = { data: null, dataErr: false, imp: { high: true, medium: true, low: false }, cur: null, syd: false };
  var CURS = ["USD", "EUR", "GBP", "JPY", "CNY", "CAD", "AUD", "CHF", "NZD"];

  // ------------------------------------------------------------ narzędzia
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function nf(x, d) {
    return Number(x).toLocaleString("pl-PL", { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function sign(x, d, suf) {
    if (x == null || isNaN(x)) return "–";
    return (x > 0 ? "+" : x < 0 ? "−" : "") + nf(Math.abs(x), d) + (suf || "");
  }
  function cls(x) { return x > 0 ? "up" : x < 0 ? "down" : "mut"; }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }

  var fmtCache = {};
  function fmt(opts) {
    var k = JSON.stringify(opts);
    if (!fmtCache[k]) fmtCache[k] = new Intl.DateTimeFormat("pl-PL", Object.assign({ timeZone: TZ }, opts));
    return fmtCache[k];
  }
  function hm(t) { return fmt({ hour: "2-digit", minute: "2-digit", hour12: false }).format(t); }
  function dayLabel(t) { return fmt({ weekday: "long", day: "numeric", month: "long" }).format(t); }
  function shortDT(t) { return fmt({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(t); }

  // Przesunięcie strefy (minuty) w danej chwili – z Intl, bez wpisanych godzin.
  var partFmt = {};
  function zoneParts(tz, t) {
    if (!partFmt[tz]) partFmt[tz] = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" });
    var o = {};
    partFmt[tz].formatToParts(new Date(t)).forEach(function (p) { o[p.type] = p.value; });
    return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second, wd: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(o.weekday) };
  }
  function tzOffset(tz, t) {
    var p = zoneParts(tz, t);
    return (Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000) / M;
  }
  // Czas lokalny w strefie tz -> znacznik UTC (ms).
  function zoned(y, m, d, h, mi, tz) {
    var guess = Date.UTC(y, m - 1, d, h, mi);
    var off = tzOffset(tz, guess);
    var t = guess - off * M;
    var off2 = tzOffset(tz, t);
    if (off2 !== off) t = guess - off2 * M;
    return t;
  }
  function addDays(y, m, d, n) {
    var x = new Date(Date.UTC(y, m - 1, d + n));
    return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate(), wd: x.getUTCDay() };
  }
  function wawDay(t) { var p = zoneParts(TZ, t); return { y: p.y, m: p.m, d: p.d, wd: p.wd }; }
  function dayBounds(t) {
    var p = wawDay(t), n = addDays(p.y, p.m, p.d, 1);
    return [zoned(p.y, p.m, p.d, 0, 0, TZ), zoned(n.y, n.m, n.d, 0, 0, TZ)];
  }

  // -------------------------------------------------------------- sesje
  var SESS = [
    { id: "syd", name: "Sydney", tz: "Australia/Sydney", o: [7, 0], c: [16, 0], opt: true },
    { id: "asia", name: "Azja (całość)", tz: "Asia/Tokyo", o: [9, 0], c: [17, 0], ctz: "Asia/Hong_Kong", agg: true },
    { id: "tok", name: "Tokio", tz: "Asia/Tokyo", o: [9, 0], c: [18, 0] },
    { id: "lon", name: "Londyn", tz: "Europe/London", o: [8, 0], c: [17, 0] },
    { id: "ny", name: "Nowy Jork", tz: "America/New_York", o: [8, 0], c: [17, 0], cash: [[9, 30], [16, 0]] }
  ];
  // Wszystkie wystąpienia sesji (pon–pt w lokalnym kalendarzu) przecinające [a,b].
  function sessionIntervals(s, a, b) {
    var out = [], p = zoneParts(s.tz, a);
    for (var k = -2; k <= Math.ceil((b - a) / DAY_MS) + 1; k++) {
      var dd = addDays(p.y, p.m, p.d, k);
      if (dd.wd === 0 || dd.wd === 6) continue;
      var st = zoned(dd.y, dd.m, dd.d, s.o[0], s.o[1], s.tz);
      var en = zoned(dd.y, dd.m, dd.d, s.c[0], s.c[1], s.ctz || s.tz);
      if (en <= st) en += DAY_MS;
      if (en > a && st < b) {
        var iv = { s: st, e: en };
        if (s.cash) iv.cash = { s: zoned(dd.y, dd.m, dd.d, s.cash[0][0], s.cash[0][1], s.tz), e: zoned(dd.y, dd.m, dd.d, s.cash[1][0], s.cash[1][1], s.tz) };
        out.push(iv);
      }
    }
    return out;
  }
  function overlaps(lists) {
    // Odcinki, w których trwają co najmniej 2 sesje naraz.
    var pts = [];
    lists.forEach(function (l) { l.forEach(function (iv) { pts.push([iv.s, 1], [iv.e, -1]); }); });
    pts.sort(function (x, y) { return x[0] - y[0] || x[1] - y[1]; });
    var c = 0, start = null, out = [];
    pts.forEach(function (p) {
      var prev = c; c += p[1];
      if (prev < 2 && c >= 2) start = p[0];
      if (prev >= 2 && c < 2 && start != null) { if (p[0] > start) out.push({ s: start, e: p[0] }); start = null; }
    });
    return out;
  }
  function activeAt(list, t) { return list.some(function (iv) { return iv.s <= t && t < iv.e; }); }
  function dur(ms) {
    var m = Math.max(0, Math.round(ms / M)), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if (d >= 1) return d + " d " + (h % 24) + " h";
    return h ? h + " h " + (m % 60) + " min" : m + " min";
  }
  var sessDayKey = null;
  function renderSessions() {
    var now = Date.now(), b = dayBounds(now), a0 = b[0], a1 = b[1], span = a1 - a0;
    var box = $("sessions"), cw = box.clientWidth || 1000, narrow = cw < 560;
    var W = Math.max(300, cw), L = narrow ? 64 : 118, R = narrow ? 14 : 12, row = narrow ? 26 : 30, gap = narrow ? 7 : 8, top = 22, stepH = narrow ? 6 : 3;
    var list = SESS.filter(function (s) { return !s.opt || S.syd; });
    var main = list.filter(function (s) { return !s.agg; });
    var ivs = {};
    list.forEach(function (s) { ivs[s.id] = sessionIntervals(s, a0, a1); });
    var ovl = overlaps(main.map(function (s) { return ivs[s.id]; }));
    var rows = list.length + 1, Hh = top + rows * (row + gap) + 18;
    function x(t) { return L + (Math.min(Math.max(t, a0), a1) - a0) / span * (W - L - R); }
    var o = '<svg class="sessvg" viewBox="0 0 ' + W + " " + Hh + '" role="img" aria-label="Linia dnia z sesjami giełdowymi w czasie polskim">';
    for (var hh = 0; hh <= 24; hh += stepH) {
      var dd = wawDay(a0), t = hh === 24 ? a1 : zoned(dd.y, dd.m, dd.d, hh, 0, TZ), xx = x(t);
      o += '<line class="tick" x1="' + xx + '" x2="' + xx + '" y1="' + (top - 6) + '" y2="' + (Hh - 18) + '"/>';
      o += '<text class="ax" x="' + xx + '" y="' + (Hh - 4) + '" text-anchor="middle">' + (hh < 10 ? "0" : "") + hh + ":00</text>";
    }
    function lane(i, label, on, items, klass) {
      var y = top + i * (row + gap), full = label;
      if (narrow) label = { "Azja (całość)": "Azja", "Nowy Jork": "NY", "Nakładanie": "Nakład." }[label] || label;
      var r = '<text class="lbl' + (on ? " on" : "") + '" x="0" y="' + (y + row / 2 + 4) + '">' + esc(label) + (on ? " ●" : "") + "</text>";
      r += '<rect class="lane" x="' + L + '" y="' + y + '" width="' + (W - L - R) + '" height="' + row + '" rx="6"/>';
      items.forEach(function (iv) {
        var x1 = x(iv.s), x2 = x(iv.e);
        if (x2 - x1 < 1) return;
        var act = iv.s <= now && now < iv.e;
        r += '<rect class="' + klass + (act ? " on" : "") + '" x="' + x1 + '" y="' + y + '" width="' + (x2 - x1) + '" height="' + row + '" rx="6"><title>' + esc(full) + ": " + hm(iv.s) + "–" + hm(iv.e) + "</title></rect>";
        if (x2 - x1 > 74) r += '<text class="bt" x="' + (x1 + 6) + '" y="' + (y + row / 2 + 4) + '">' + hm(iv.s) + "–" + hm(iv.e) + "</text>";
        if (iv.cash) {
          var c1 = x(iv.cash.s), c2 = x(iv.cash.e);
          if (c2 - c1 > 1) r += '<rect class="cash" x="' + c1 + '" y="' + (y + 3) + '" width="' + (c2 - c1) + '" height="' + (row - 6) + '" rx="4"><title>Sesja akcji USA: ' + hm(iv.cash.s) + "–" + hm(iv.cash.e) + "</title></rect>";
        }
      });
      return r;
    }
    list.forEach(function (s, i) { o += lane(i, s.name, activeAt(ivs[s.id], now), ivs[s.id], s.agg ? "blk agg" : "blk"); });
    o += lane(list.length, "Nakładanie", activeAt(ovl, now), ovl, "ovl");
    var nx = x(now);
    o += '<line class="now" x1="' + nx + '" x2="' + nx + '" y1="' + (top - 10) + '" y2="' + (Hh - 18) + '"/>';
    o += '<text class="nowlbl" x="' + nx + '" y="' + (top - 12) + '" text-anchor="' + (nx > W - 60 ? "end" : nx < L + 40 ? "start" : "middle") + '">TERAZ ' + hm(now) + "</text>";
    o += "</svg>";
    $("sessions").innerHTML = o;

    // Aktywne sesje i licznik do najbliższej zmiany.
    var act = main.filter(function (s) { return activeAt(ivs[s.id], now); }).map(function (s) { return s.name; });
    var evs = [];
    main.forEach(function (s) {
      sessionIntervals(s, now, now + 4 * DAY_MS).forEach(function (iv) {
        if (iv.s > now) evs.push({ t: iv.s, txt: s.name + " – otwarcie" });
        if (iv.e > now) evs.push({ t: iv.e, txt: s.name + " – zamknięcie" });
      });
    });
    evs.sort(function (p, q) { return p.t - q.t; });
    var meta = '<span class="pill' + (act.length ? " on" : "") + '">' + (act.length ? "Aktywne: " + esc(act.join(", ")) : wkClosed(now) ? "Rynek zamknięty (weekend)" : "Brak aktywnej sesji") + "</span>";
    if (act.length >= 2) meta += '<span class="pill on">Nakładanie sesji</span>';
    if (evs[0]) meta += "<span>Następnie: <b>" + esc(evs[0].txt) + "</b> o " + hm(evs[0].t) + " (za <b>" + dur(evs[0].t - now) + "</b>)</span>";
    $("sessMeta").innerHTML = meta;
    sessDayKey = a0;
  }
  function wkClosed(t) {
    // Forex: zamknięcie pt 17:00 NY, otwarcie nd 17:00 NY.
    var p = zoneParts("America/New_York", t);
    return p.wd === 6 || (p.wd === 5 && p.h >= 17) || (p.wd === 0 && p.h < 17);
  }

  // ------------------------------------------------------------ Fear & Greed
  function gauge(v) {
    var cx = 110, cy = 105, r = 86, o = '<svg class="gauge" viewBox="0 0 220 130" role="img" aria-label="Wskaźnik Fear and Greed: ' + v + ' na 100">';
    var cuts = [0, 25, 45, 55, 75, 100];
    function pt(val, rr) { var a = Math.PI * (1 - val / 100); return [cx + rr * Math.cos(a), cy - rr * Math.sin(a)]; }
    for (var i = 0; i < 5; i++) {
      var p1 = pt(cuts[i] + 0.8, r), p2 = pt(cuts[i + 1] - 0.8, r);
      o += '<path class="arc' + i + '" d="M' + p1[0].toFixed(1) + " " + p1[1].toFixed(1) + " A" + r + " " + r + " 0 0 1 " + p2[0].toFixed(1) + " " + p2[1].toFixed(1) + '" fill="none" stroke-width="14"/>';
    }
    var n = pt(Math.max(0, Math.min(100, v)), r - 22);
    o += '<line class="needle" x1="' + cx + '" y1="' + cy + '" x2="' + n[0].toFixed(1) + '" y2="' + n[1].toFixed(1) + '"/><circle class="hub" cx="' + cx + '" cy="' + cy + '" r="5"/>';
    o += '<text x="14" y="124">0</text><text x="200" y="124">100</text></svg>';
    return o;
  }
  function renderFG() {
    var el = $("fg"), d = S.data && S.data.fear_greed;
    var h = "<h3>Fear &amp; Greed – akcje USA</h3>";
    if (!d || d.value == null) { el.innerHTML = h + '<div class="empty">Wskaźnik chwilowo niedostępny.</div>'; return; }
    function ch(a, lab) { if (a == null) return ""; var x = d.value - a; return "<dt>" + lab + '</dt><dd class="' + cls(x) + '">' + a + " (" + sign(x, 0) + ")</dd>"; }
    el.innerHTML = h + '<div class="fgwrap">' + gauge(d.value) + '<div><div class="big num">' + d.value + '</div><div class="mid">' + esc(d.label || "") + '</div><dl class="kv">' + ch(d.prev_close, "Poprzednie zamknięcie") + ch(d.week_ago, "Tydzień temu") + ch(d.month_ago, "Miesiąc temu") + "</dl></div></div>" +
      '<div class="src' + (d.stale ? " bad" : "") + '">Źródło: CNN Fear &amp; Greed (nieoficjalny endpoint), skala 0–100. ' + (d.stale ? "Ostatnia znana wartość – źródło chwilowo nie odpowiada." : "Pobrano " + shortDT(Date.parse(d.fetched)) + ".") + "</div>";
  }

  // --------------------------------------------------------------- kalendarz
  function evTime(e) { return Date.parse(e.time); }
  function impHtml(i) { var lab = { high: "wysoka", medium: "średnia", low: "niska" }[i] || i; return '<span class="imp ' + i + '" role="img" aria-label="Ważność: ' + lab + '" title="Ważność: ' + lab + '"><i></i><i></i><i></i></span>'; }
  function displayWeek(now) {
    // W weekend (od soboty) pokazujemy nadchodzący tydzień – rynki są już zamknięte.
    var p = wawDay(now), back = (p.wd + 6) % 7, mon = addDays(p.y, p.m, p.d, -back);
    var start = zoned(mon.y, mon.m, mon.d, 0, 0, TZ);
    if (p.wd === 6 || p.wd === 0) { var nm = addDays(mon.y, mon.m, mon.d, 7); start = zoned(nm.y, nm.m, nm.d, 0, 0, TZ); }
    var s = wawDay(start), e = addDays(s.y, s.m, s.d, 7);
    return [start, zoned(e.y, e.m, e.d, 0, 0, TZ)];
  }
  function filtered() {
    var c = S.data && S.data.calendar;
    if (!c || !c.events) return [];
    return c.events.filter(function (e) { return S.imp[e.importance] && S.cur[e.currency]; });
  }
  function vsChip(e) {
    if (!e.eval) return "";
    var k = e.eval === "lepiej" ? "up" : e.eval === "gorzej" ? "down" : "acc";
    return '<span class="chip ' + k + '">' + esc(e.eval === "zgodnie" ? "zgodnie z prognozą" : e.eval + " niż prognoza (" + e.vs + ")") + "</span>";
  }
  function evRow(e, now) {
    var t = evTime(e);
    var vals = "<span>Wynik: <b>" + esc(e.actual || "–") + "</b></span><span>Prog.: <b>" + esc(e.forecast || "–") + "</b></span><span>Poprz.: <b>" + esc(e.previous || "–") + "</b></span>";
    return '<div class="ev' + (t <= now ? " past" : "") + '"><span class="tm">' + hm(t) + '</span><span class="cur">' + esc(e.currency) + "</span>" + impHtml(e.importance) + '<span class="tt">' + esc(e.title) + '</span><span class="vals">' + vals + "</span></div>";
  }
  function grouped(list, now) {
    var o = "", last = "";
    list.forEach(function (e) {
      var dl = dayLabel(evTime(e));
      if (dl !== last) { o += '<div class="day">' + esc(dl) + "</div>"; last = dl; }
      o += evRow(e, now);
    });
    return o;
  }
  function renderCalendar() {
    var c = S.data && S.data.calendar, now = Date.now(), w = displayWeek(now);
    $("calTitle").textContent = "Kalendarz tygodnia " + fmt({ day: "numeric", month: "short" }).format(w[0]) + " – " + fmt({ day: "numeric", month: "short" }).format(w[1] - 1);
    if (!c) {
      $("calendar").innerHTML = '<div class="empty">Dane kalendarza chwilowo niedostępne. Spróbuj ponownie później.</div>';
      $("archWrap").hidden = true; $("calSrc").textContent = ""; return;
    }
    var all = filtered().filter(function (e) { var t = evTime(e); return t >= w[0] && t < w[1]; });
    var live = all.filter(function (e) { return evTime(e) > now - DAY_MS; });
    // Archiwum: bieżący tydzień albo – gdy pokazujemy już kolejny – tydzień, który się skończył.
    var a0 = w[0] > now ? w[0] - 7 * DAY_MS : w[0];
    var arch = filtered().filter(function (e) { var t = evTime(e); return t >= a0 && t <= now - DAY_MS; });
    $("calendar").innerHTML = live.length ? grouped(live, now) : '<div class="empty">' + (all.length ? "Wszystkie publikacje z tego tygodnia są już w archiwum." : "Brak publikacji dla wybranych filtrów w tym tygodniu (albo źródło jeszcze ich nie podało).") + "</div>";
    $("archWrap").hidden = !arch.length;
    $("archive").innerHTML = grouped(arch, now);
    $("calSrc").className = "src" + (c.stale ? " bad" : "");
    $("calSrc").textContent = "Źródło: " + c.source + (c.has_actuals ? "" : " (bez wyników actual – wyniki niedostępne, gdy działa źródło zapasowe)") + ". " + (c.stale ? "Uwaga: pokazujemy ostatnie znane dane, źródło chwilowo nie odpowiada." : "Pobrano " + shortDT(Date.parse(c.fetched)) + ".") + " Godziny w czasie polskim.";
  }
  function rxCell(r) {
    if (!r) return "<td>–</td>";
    return '<td class="r ' + cls(r.pct) + '">' + sign(r.pct, 2, "%") + "<small>" + sign(r.pts, 2, " pkt") + "</small></td>";
  }
  function rxRow(name, r) {
    if (!r) return "<tr><td>" + esc(name) + '</td><td colspan="4" class="mut">brak danych</td></tr>';
    if (r.status === "brak notowań") return "<tr><td>" + esc(name) + '</td><td colspan="4" class="mut">brak notowań w chwili publikacji</td></tr>';
    var w = r.w || {}, d = w["60"] || w["15"] || w["5"], dir = d ? (d.pct > 0 ? "↑ wzrost" : d.pct < 0 ? "↓ spadek" : "→ bez zmian") : "w toku";
    var st = r.strength ? '<span class="str s' + (["słaba", "umiarkowana", "silna", "bardzo silna"].indexOf(r.strength.label) + 1) + '">' + esc(r.strength.label) + " ×" + nf(r.strength.ratio, 1) + "</span>" : '<span class="str">–</span>';
    return "<tr><td>" + esc(name) + "<small>" + esc(dir) + "</small></td>" + rxCell(w["5"]) + rxCell(w["15"]) + rxCell(w["60"]) + "<td>" + st + "</td></tr>";
  }
  function renderResults() {
    var c = S.data && S.data.calendar, now = Date.now(), el = $("results");
    if (!c) { el.innerHTML = '<div class="empty">Dane chwilowo niedostępne.</div>'; return; }
    var list = filtered().filter(function (e) { var t = evTime(e); return t <= now && t > now - DAY_MS && e.importance !== "low"; }).reverse();
    if (!list.length) { el.innerHTML = '<div class="empty">Brak publikacji (średnia/wysoka ważność) w ostatnich 24 h dla wybranych filtrów.' + (wkClosed(now) ? " Weekend – rynki są zamknięte." : "") + "</div>"; return; }
    // Publikacje z tej samej minuty mają wspólną reakcję rynku – łączymy je w jeden blok.
    var groups = [], idx = {};
    list.forEach(function (e) {
      var k = e.time;
      if (!(k in idx)) { idx[k] = groups.length; groups.push({ t: evTime(e), evs: [], rx: null }); }
      var g = groups[idx[k]]; g.evs.push(e); if (!g.rx && e.reaction) g.rx = e.reaction;
    });
    groups.forEach(function (g) { g.evs.sort(function (a, b) { return (a.importance === "high" ? 0 : 1) - (b.importance === "high" ? 0 : 1); }); });
    var m = S.data.markets || {}, LIMIT = 5, shown = S.allRes ? groups : groups.slice(0, LIMIT);
    el.innerHTML = shown.map(function (g) {
      var rx = g.rx || {};
      return '<div class="res"><div class="top"><span class="tm num"><b>' + hm(g.t) + '</b></span><span class="ago">' + dur(now - g.t) + " temu</span></div>" +
        g.evs.map(function (e) {
          return '<div class="rline"><span class="cur">' + esc(e.currency) + "</span>" + impHtml(e.importance) + '<span class="tt">' + esc(e.title) + '</span><div class="nums"><span>Wynik: <b>' + esc(e.actual || "niedostępny") + "</b></span><span>Prognoza: <b>" + esc(e.forecast || "–") + "</b></span><span>Poprzednio: <b>" + esc(e.previous || "–") + "</b></span>" + vsChip(e) + "</div></div>";
        }).join("") +
        '<div class="tscroll"><table class="rx"><thead><tr><th>Reakcja</th><th class="r">5 min</th><th class="r">15 min</th><th class="r">60 min</th><th>Siła</th></tr></thead><tbody>' +
        rxRow((m.gold && m.gold.name) || "Złoto", rx.gold) + rxRow((m.nq && m.nq.name) || "Nasdaq 100", rx.nq) + "</tbody></table></div></div>";
    }).join("") + (groups.length > LIMIT ? '<button type="button" class="btn mt" id="resMore" aria-expanded="' + !!S.allRes + '">' + (S.allRes ? "Pokaż mniej" : "Pokaż wszystkie (" + groups.length + ")") + "</button>" : "");
  }
  function renderNext() {
    var c = S.data && S.data.calendar, now = Date.now(), el = $("nextList");
    if (!c) { el.innerHTML = '<li class="empty">Dane chwilowo niedostępne.</li>'; return; }
    var list = filtered().filter(function (e) { return evTime(e) > now && e.importance !== "low"; }).slice(0, 5);
    el.innerHTML = list.length ? list.map(function (e) {
      var t = evTime(e);
      return '<li><span class="cur">' + esc(e.currency) + "</span>" + impHtml(e.importance) + "<span>" + esc(e.title) + '<br><span class="small">' + esc(dayLabel(t)) + ", " + hm(t) + '</span></span><span class="cd">za ' + dur(t - now) + "</span></li>";
    }).join("") : '<li class="empty">Brak zaplanowanych publikacji dla wybranych filtrów.</li>';
  }
  function renderFilters() {
    var labs = { high: "Wysoka", medium: "Średnia", low: "Niska" };
    $("impF").innerHTML = Object.keys(labs).map(function (k) { return '<button type="button" data-imp="' + k + '" aria-pressed="' + S.imp[k] + '" class="' + (S.imp[k] ? "on" : "") + '">' + labs[k] + "</button>"; }).join("");
    $("curF").innerHTML = CURS.map(function (k) { return '<button type="button" data-cur="' + k + '" aria-pressed="' + !!S.cur[k] + '" class="' + (S.cur[k] ? "on" : "") + '">' + k + "</button>"; }).join("");
  }
  function saveFilters() { store("nqr_f", JSON.stringify({ imp: S.imp, cur: S.cur })); }
  function renderData() { renderFG(); renderCalendar(); renderResults(); renderNext(); renderMacro(); }


  // ------------------------------------------------ kalkulator pozycji
  // pv = wartość 1 punktu ceny dla 1 kontraktu/lota (USD), tick = minimalny krok ceny.
  var INSTR = [
    { id: "NQ", name: "NQ (20 $/pkt)", pv: 20, tick: 0.25, unit: "kontr." },
    { id: "MNQ", name: "MNQ (2 $/pkt)", pv: 2, tick: 0.25, unit: "kontr." },
    { id: "ES", name: "ES (50 $/pkt)", pv: 50, tick: 0.25, unit: "kontr." },
    { id: "MES", name: "MES (5 $/pkt)", pv: 5, tick: 0.25, unit: "kontr." },
    { id: "GC", name: "GC złoto (100 $/pkt)", pv: 100, tick: 0.1, unit: "kontr." },
    { id: "MGC", name: "MGC złoto (10 $/pkt)", pv: 10, tick: 0.1, unit: "kontr." },
    { id: "XAU", name: "XAU/USD lot 100 oz", pv: 100, tick: 0.01, unit: "lot", step: 0.01 },
    { id: "CUSTOM", name: "Własny instrument", pv: 1, tick: 0.01, unit: "szt.", step: 1 }
  ];
  function positionSize(o) {
    // o: {capital, mode:'pct'|'usd', risk, pv, tick, step, entry, sl, tp}
    var r = { ok: false };
    if (!(o.capital > 0)) return { err: "Podaj kapitał większy od zera." };
    if (!(o.risk > 0)) return { err: "Podaj ryzyko większe od zera." };
    if (!(o.pv > 0)) return { err: "Podaj wartość punktu większą od zera." };
    if (!isFinite(o.entry) || !isFinite(o.sl)) return { err: "Wpisz cenę wejścia i stop loss." };
    var dist = Math.abs(o.entry - o.sl);
    if (!(dist > 0)) return { err: "Stop loss musi być różny od ceny wejścia." };
    var budget = o.mode === "usd" ? o.risk : o.capital * o.risk / 100;
    if (budget > o.capital) return { err: "Ryzyko jest większe niż cały kapitał." };
    var step = o.step || 1, perUnit = dist * o.pv;
    var qty = Math.floor(budget / perUnit / step + 1e-9) * step;
    qty = Math.round(qty * 100) / 100;
    r = { ok: true, long: o.sl < o.entry, dist: dist, ticks: o.tick ? Math.round(dist / o.tick) : null, budget: budget, perUnit: perUnit, qty: qty, risk: qty * perUnit };
    r.riskPct = r.risk / o.capital * 100;
    if (isFinite(o.tp) && o.tp !== o.entry) {
      var right = r.long ? o.tp > o.entry : o.tp < o.entry;
      if (!right) r.tpWarn = "Take profit jest po złej stronie ceny wejścia.";
      else { r.rr = Math.abs(o.tp - o.entry) / dist; r.reward = qty * Math.abs(o.tp - o.entry) * o.pv; }
    }
    return r;
  }
  function usd(x) { return nf(x, x >= 1000 ? 0 : 2) + " $"; }
  function psVal(id) { var v = $(id).value.trim().replace(",", "."); return v === "" ? NaN : Number(v); }
  function renderPS() {
    var inst = INSTR.filter(function (i) { return i.id === $("psInst").value; })[0] || INSTR[0];
    var custom = inst.id === "CUSTOM";
    $("psPvWrap").hidden = !custom;
    $("psRiskLab").textContent = $("psMode").value === "usd" ? "Ryzyko na transakcję (USD)" : "Ryzyko na transakcję (%)";
    var r = positionSize({ capital: psVal("psCap"), mode: $("psMode").value, risk: psVal("psRisk"), pv: custom ? psVal("psPv") : inst.pv, tick: inst.tick, step: inst.step, entry: psVal("psEntry"), sl: psVal("psSL"), tp: psVal("psTP") });
    var msg = $("psMsg");
    if (!r.ok) {
      msg.hidden = false; msg.className = "banner info mt"; msg.textContent = r.err; $("psOut").innerHTML = ""; $("psNote").textContent = ""; return;
    }
    var warn = r.qty <= 0 ? "Ryzyko na 1 " + inst.unit + " (" + usd(r.perUnit) + ") przekracza Twój budżet ryzyka (" + usd(r.budget) + "). Zmniejsz stop, zwiększ ryzyko albo wybierz mniejszy instrument (np. mikro)." : r.tpWarn || "";
    msg.hidden = !warn; msg.className = "banner mt"; msg.textContent = warn;
    function tile(l, v, sub, c) { return '<div class="card"><div class="lab">' + esc(l) + '</div><div class="mid num' + (c ? " " + c : "") + '">' + v + "</div>" + (sub ? '<div class="small">' + sub + "</div>" : "") + "</div>"; }
    var o = tile("Pozycja", nf(r.qty, inst.step && inst.step < 1 ? 2 : 0) + " " + inst.unit, r.long ? "kierunek: long (kupno)" : "kierunek: short (sprzedaż)");
    o += tile("Ryzyko na stopie", usd(r.risk), nf(r.riskPct, 2) + "% kapitału (budżet " + usd(r.budget) + ")", "down");
    o += tile("Dystans do SL", nf(r.dist, r.dist < 10 ? 2 : 1) + " pkt", r.ticks != null ? r.ticks + " ticków" : "");
    o += tile("Ryzyko na 1 " + inst.unit, usd(r.perUnit), "wartość punktu: " + usd(custom ? psVal("psPv") : inst.pv));
    o += r.rr != null ? tile("Zysk na TP", usd(r.reward), "R:R = 1 : " + nf(r.rr, 2), "up") : tile("Zysk na TP", "–", "podaj take profit, by policzyć R:R");
    $("psOut").innerHTML = o;
    $("psNote").textContent = "Wartości punktu wg specyfikacji CME (NQ 20 $, MNQ 2 $, ES 50 $, MES 5 $, GC 100 $, MGC 10 $) i typowego lota CFD XAU/USD = 100 oz. U brokera CFD wartość lota może być inna – wtedy wybierz „Własny”. Bez prowizji, poślizgu i depozytu. Liczba zaokrąglona w dół, żeby nie przekroczyć ryzyka.";
  }
  function initPS() {
    $("psInst").innerHTML = INSTR.map(function (i) { return '<option value="' + i.id + '">' + esc(i.name) + "</option>"; }).join("");
    $("psForm").addEventListener("input", renderPS);
    $("psForm").addEventListener("change", renderPS);
    $("psForm").addEventListener("submit", function (e) { e.preventDefault(); });
    renderPS();
  }

  // ------------------------------------------------- zablokowane kafelki
  var LOCK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function fakeNum() { return nf(rnd(10, 9000), Math.random() < .5 ? 2 : 0); }
  function fakeSpark() {
    var p = [], y = 30;
    for (var i = 0; i <= 24; i++) { y = Math.max(4, Math.min(54, y + rnd(-8, 8))); p.push((i * 12.5).toFixed(1) + "," + y.toFixed(1)); }
    return '<svg class="spark" viewBox="0 0 300 58" preserveAspectRatio="none"><polyline points="' + p.join(" ") + '" fill="none" class="fk"/></svg>';
  }
  function fakeRows(n) { var o = ""; for (var i = 0; i < n; i++) o += '<div class="row"><span>████ ███</span><b>' + fakeNum() + "</b></div>"; return o; }
  function fakeBars(n) { var o = '<div class="bars">'; for (var i = 0; i < n; i++) { o += '<i data-h="' + Math.round(rnd(15, 100)) + '"></i>'; } return o + "</div>"; }
  function ph(kind) {
    switch (kind) {
      case "tile": return '<div class="lab">█████</div><div class="mid num">' + fakeNum() + '</div><span class="chip ' + (Math.random() < .5 ? "up" : "down") + '">' + sign(rnd(-3, 3), 2, "%") + "</span>" + fakeSpark();
      case "chart": return '<div class="big num">' + fakeNum() + "</div>" + fakeSpark() + fakeSpark();
      case "tall": return '<div class="big num">' + fakeNum() + '</div><div class="tall">' + fakeSpark() + fakeSpark() + fakeSpark() + "</div>";
      case "bars": return fakeBars(16) + fakeRows(2);
      case "heat": return '<div class="sq ' + (Math.random() < .5 ? "u" : "d") + '"></div>';
      case "table": return fakeRows(8);
      default: return fakeRows(5);
    }
  }
  function lockedCard(title, kind, extra) {
    var t = title ? '<h3 class="lt">' + esc(title) + "</h3>" : "";
    return '<div class="card pad-l locked' + (extra ? " " + extra : "") + '" tabindex="0" role="group" aria-label="' + esc((title ? title + ". " : "") + "Zablokowane. " + LOCK_MSG) + '">' +
      '<span class="lockico" aria-hidden="true">' + LOCK_SVG + "</span>" + t + '<div class="ph" aria-hidden="true">' + ph(kind) + '</div><span class="msg" aria-hidden="true">' + esc(LOCK_MSG) + "</span></div>";
  }
  function grid(cls_, items) { return '<div class="grid ' + cls_ + ' mt">' + items.map(function (i) { return lockedCard(i[0], i[1]); }).join("") + "</div>"; }
  function sub(t, lvl) { return lvl === 3 ? '<div class="mt2"><h3>' + esc(t) + "</h3></div>" : '<div class="mt2"><h2 class="h22">' + esc(t) + "</h2></div>"; }
  function rep(n, title, kind) { var a = []; for (var i = 0; i < n; i++) a.push([typeof title === "function" ? title(i) : title, kind]); return a; }
  var LAYOUT = {
    przeglad: function () {
      return grid("g1", [["S&P 500 / Nasdaq 100 – kontrakt NQ / Nasdaq 100", "tall"]]) +
        grid("g5", [["S&P 500", "tile"], ["10Y USA", "tile"], ["Fear & Greed akcje", "tile"], ["Fear & Greed krypto", "tile"], ["Bitcoin", "tile"]]) +
        grid("g2", [["Kluczowe wnioski – co dziś ważne", "list"], ["Najbliższe wydarzenia", "list"]]) +
        grid("g2", [["Rynki świata", "list"], ["Sesje (czas polski)", "list"]]);
    },
    ceny: function () {
      return grid("g3", [["NVDA", "tile"], ["GOOGL", "tile"], ["META", "tile"], ["AMZN", "tile"], ["BTC", "tile"], ["Srebro", "tile"], ["Złoto", "tile"]]) +
        grid("g2", [["Złoto / srebro", "chart"]]) + sub("Sektory S&P 500") + grid("heat", rep(11, "", "heat")) +
        sub("Nasdaq 100 – liderzy dnia") + grid("g2", [["Wzrosty", "list"], ["Spadki", "list"]]);
    },
    rynki: function () {
      return grid("g2", [["Indeksy", "list"], ["Kontrakty terminowe (NQ, ES…)", "list"]]) + sub("Polska", 3) + grid("g5", rep(5, "", "tile")) + grid("g1", [["Dolar i surowce", "table"]]);
    },
    makro: function () {
      return grid("g2", [["Krzywa rentowności USA", "chart"], ["Spread 10L − 2L", "chart"]]) + grid("g5", rep(5, "", "tile")) +
        grid("g1", [["Obsunięcie od szczytu historycznego", "chart"]]) + grid("g1", [["Sezonowość – średni zwrot w miesiącu", "bars"]]);
    },
    wyniki: function () {
      return grid("g2", [["NVDA", "list"], ["GOOGL", "list"], ["META", "list"], ["AMZN", "list"]]) + sub("CAPEX Big Tech 2026") + grid("g1", [["", "bars"]]);
    },
    insiderzy: function () { return grid("g1", [["Transakcje insiderów", "table"]]); },
    newsy: function () { return grid("g2", [["Rynki i gospodarka", "table"], ["Krypto", "table"]]); },
    kalendarz: function () { return grid("g1", [["Dane makro USA – ten i przyszły tydzień", "table"]]) + grid("g1", [["Oś czasu wydarzeń", "table"]]); },
    sentyment: function () {
      return grid("g2", [["Fear & Greed akcje", "chart"], ["Fear & Greed krypto", "chart"]]) + grid("g2", [["Struktura terminowa VIX", "chart"], ["Put/Call ratio (Cboe)", "chart"]]) +
        sub("Bitcoin on-chain", 3) + grid("g5", rep(5, "", "tile")) + grid("g1", [["Krypto – top 10 (bez stablecoinów)", "table"]]) +
        sub("Strach a późniejsze zwroty") + grid("g2", [["S&P 500 a VIX", "bars"], ["Bitcoin a Crypto Fear & Greed", "bars"]]);
    },
    etf: function () { return grid("g1", [["ETF-y USA i UCITS", "table"]]); },
    kalkulator: function () { return grid("g1", [["Procent składany", "bars"]]) + grid("g1", [["DCA na historii S&P 500", "chart"]]); }
  };
  function buildLocked() {
    Object.keys(LAYOUT).forEach(function (id) {
      var sec = $(id);
      sec.innerHTML = '<div class="kicker"><span class="ico" aria-hidden="true">' + LOCK_SVG + "</span>" + esc(sec.getAttribute("data-k")) + "</div><h2>" + esc(sec.getAttribute("data-h")) + '</h2><p class="lead">' + esc(sec.getAttribute("data-l")) + '</p><div class="banner info">' + esc(LOCK_MSG) + ". Poniżej podgląd układu z przykładowymi, losowymi danymi – nie są to prawdziwe wartości.</div>" + LAYOUT[id]();
    });
    // Wysokości słupków ustawiane przez CSSOM (zgodne z CSP bez stylów inline).
    Array.prototype.forEach.call(document.querySelectorAll(".bars i[data-h]"), function (i) { i.style.height = i.getAttribute("data-h") + "%"; });
  }
  function renderMacro() {
    var fg = S.data && S.data.fear_greed;
    var items = ["Stopa Fed", "10Y USA", "CPI m/m", "EUR/USD", "F&G akcje", "F&G krypto", "USD/PLN", "DXY", "NQ (fut.)"];
    $("macro").innerHTML = items.map(function (k) {
      if (k === "F&G akcje") return '<div class="mi free"><div class="k">' + esc(k) + '</div><div class="v num">' + (fg && fg.value != null ? fg.value + ' <span class="d mut">' + esc(fg.label || "") + "</span>" : "–") + "</div></div>";
      return '<div class="mi locked" tabindex="0" role="group" aria-label="' + esc(k) + ". Zablokowane. " + esc(LOCK_MSG) + '"><span class="lockico" aria-hidden="true">' + LOCK_SVG + '</span><div class="k">' + esc(k) + '</div><div class="v num ph" aria-hidden="true">' + fakeNum() + '</div><span class="msg" aria-hidden="true">Tylko dla członków</span></div>';
    }).join("");
  }

  // -------------------------------------------------------------- zakładki
  function showTab() {
    var id = (location.hash || "#nazywo").slice(1);
    if (!$(id) || !$(id).classList.contains("pane")) id = "nazywo";
    Array.prototype.forEach.call(document.querySelectorAll("section.pane"), function (s) { s.classList.toggle("on", s.id === id); });
    Array.prototype.forEach.call(document.querySelectorAll("nav.tabs a"), function (a) {
      var on = a.getAttribute("data-t") === id;
      a.classList.toggle("on", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
  }

  // ------------------------------------------------------------------ dane
  function setGen() {
    var d = S.data, el = $("gen");
    if (!d) { el.textContent = S.dataErr ? "Dane chwilowo niedostępne" : "Ładowanie danych…"; return; }
    var t = Date.parse(d.generated), old = Date.now() - t > 3 * H;
    el.textContent = "Aktualizacja " + shortDT(t) + " (czas polski)" + (old ? " · dane mogą być nieaktualne" : "");
  }
  function load() {
    var ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var to = setTimeout(function () { if (ctl) ctl.abort(); }, 15000);
    return fetch(DATA_URL + "?t=" + Math.floor(Date.now() / 6e4), { cache: "no-store", signal: ctl ? ctl.signal : undefined, credentials: "omit", referrerPolicy: "no-referrer" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (j) {
        if (!j || !j.generated) throw new Error("format");
        S.data = j; S.dataErr = false;
      })
      .catch(function () { S.dataErr = true; })
      .then(function () {
        clearTimeout(to);
        $("dataErr").hidden = !(S.dataErr && !S.data);
        setGen(); renderData();
      });
  }

  // ------------------------------------------------------------------ start
  function init() {
    var th = store("nqr_theme");
    if (th === "light" || th === "dark") document.documentElement.setAttribute("data-theme", th);
    $("theme").addEventListener("click", function () {
      var n = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", n); store("nqr_theme", n);
    });
    S.cur = {}; CURS.forEach(function (c) { S.cur[c] = true; });
    try {
      var f = JSON.parse(store("nqr_f") || "null");
      if (f && f.imp) Object.keys(S.imp).forEach(function (k) { if (typeof f.imp[k] === "boolean") S.imp[k] = f.imp[k]; });
      if (f && f.cur) CURS.forEach(function (k) { if (typeof f.cur[k] === "boolean") S.cur[k] = f.cur[k]; });
    } catch (e) { /* ignoruj */ }
    S.syd = store("nqr_syd") === "1";
    $("sydToggle").checked = S.syd;
    $("sydToggle").addEventListener("change", function () { S.syd = this.checked; store("nqr_syd", S.syd ? "1" : "0"); renderSessions(); });
    renderFilters();
    document.addEventListener("click", function (ev) {
      if (ev.target.closest && ev.target.closest("#resMore")) { S.allRes = !S.allRes; renderResults(); if ($("resMore")) $("resMore").focus(); return; }
      var b = ev.target.closest && ev.target.closest("button[data-imp],button[data-cur]");
      if (b) {
        var k = b.getAttribute("data-imp"), c = b.getAttribute("data-cur");
        if (k) S.imp[k] = !S.imp[k];
        if (c) S.cur[c] = !S.cur[c];
        saveFilters(); renderFilters(); renderData();
        var again = document.querySelector('button[data-' + (k ? "imp" : "cur") + '="' + (k || c) + '"]');
        if (again) again.focus();
        return;
      }
      // Dotknięcie kafelka z kłódką (mobile) – pokazuje napis, niczego nie otwiera.
      var lk = ev.target.closest && ev.target.closest(".locked");
      Array.prototype.forEach.call(document.querySelectorAll(".locked.show"), function (x) { if (x !== lk) x.classList.remove("show"); });
      if (lk) { ev.preventDefault(); lk.classList.toggle("show"); }
    });
    Array.prototype.forEach.call(document.querySelectorAll('nav.tabs a[data-lock]'), function (a) {
      a.insertAdjacentHTML("beforeend", '<span class="lk" aria-hidden="true">' + LOCK_SVG + "</span>");
      a.setAttribute("aria-label", a.textContent + " (zablokowane)");
    });
    window.addEventListener("hashchange", function () { showTab(); window.scrollTo(0, 0); renderSessions(); });
    var rz; window.addEventListener("resize", function () { clearTimeout(rz); rz = setTimeout(renderSessions, 150); });
    buildLocked(); showTab(); renderMacro(); renderSessions(); setGen(); initPS();
    load();
    // Znacznik TERAZ i liczniki – co 20 s, bez przeładowania strony.
    setInterval(function () {
      renderSessions();
      if (S.data) { renderResults(); renderNext(); if (dayBounds(Date.now())[0] !== sessDayKey) renderCalendar(); }
    }, 20000);
    setInterval(load, 5 * 6e4);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) { renderSessions(); load(); } });
  }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
  }

  // Eksport do testów (Node).
  if (typeof module !== "undefined") module.exports = { positionSize: positionSize, INSTR: INSTR, zoned: zoned, tzOffset: tzOffset, sessionIntervals: sessionIntervals, overlaps: overlaps, SESS: SESS, displayWeek: displayWeek, wkClosed: wkClosed };
})();
