#!/usr/bin/env python3
"""Pobiera dane do strony i zapisuje je w site/data/data.json.

Tylko biblioteka standardowa. Uruchamiane przez GitHub Actions.
Każda sekcja ma własną obsługę błędów: gdy źródło nie odpowiada, używamy
ostatnich poprawnych danych z opublikowanej strony (jeśli są świeże),
a w przeciwnym razie sekcja dostaje status "niedostępne".
"""
import gzip
import json
import os
import statistics
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    ZoneInfo = None

UTC = timezone.utc
WAW = ZoneInfo("Europe/Warsaw") if ZoneInfo else UTC
OUT = os.path.join(os.path.dirname(__file__), "..", "site", "data", "data.json")
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")

COUNTRIES = {"US": "USD", "EU": "EUR", "GB": "GBP", "JP": "JPY", "CN": "CNY",
             "CA": "CAD", "AU": "AUD", "CH": "CHF", "NZ": "NZD"}
CURRENCIES = set(COUNTRIES.values())
WINDOWS = (5, 15, 60)
MARKETS = {"gold": "GC=F", "nq": "NQ=F"}
# Wskaźniki, dla których wyższy odczyt jest gorszy dla gospodarki/waluty.
INVERSE = ("unemployment", "jobless", "claims", "claimant", "bezrobo")


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def iso(dt):
    return dt.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def http_get(url, headers=None, timeout=25, retries=2):
    h = {"User-Agent": UA, "Accept": "application/json,text/plain,*/*",
         "Accept-Encoding": "gzip", "Accept-Language": "en-US,en;q=0.8"}
    h.update(headers or {})
    err = None
    for i in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers=h)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                body = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
                return body
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(1.5 * (i + 1))
    raise err


def get_json(url, headers=None, **kw):
    return json.loads(http_get(url, headers, **kw).decode("utf-8"))


# ---------------------------------------------------------------- kalendarz

def week_window(now):
    """Od poniedziałku bieżącego tygodnia (czas PL) do niedzieli następnego."""
    local = now.astimezone(WAW)
    monday = (local - timedelta(days=local.weekday())).replace(
        hour=0, minute=0, second=0, microsecond=0)
    return monday.astimezone(UTC), (monday + timedelta(days=14)).astimezone(UTC)


def importance_tv(v):
    try:
        v = int(v)
    except (TypeError, ValueError):
        return "low"
    return "high" if v >= 1 else "medium" if v == 0 else "low"


def fmt_val(v, unit="", scale=""):
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)):
        s = f"{v:,.2f}".rstrip("0").rstrip(".").replace(",", " ").replace(".", ",")
        if s in ("-0", ""):
            s = "0"
        return f"{s}{scale or ''}{unit or ''}"
    return str(v)


def num(v):
    if isinstance(v, (int, float)):
        return float(v)
    if not v:
        return None
    s = str(v).strip().replace("%", "").replace(",", ".")
    mult = 1.0
    if s and s[-1] in "KMBT":
        mult = {"K": 1e3, "M": 1e6, "B": 1e9, "T": 1e12}[s[-1]]
        s = s[:-1]
    try:
        return float(s) * mult
    except ValueError:
        return None


def surprise(title, actual, forecast):
    """Zwraca (kierunek względem prognozy, ocena dla waluty)."""
    a, f = num(actual), num(forecast)
    if a is None or f is None:
        return None, None
    tol = max(abs(f) * 1e-9, 1e-9)
    if abs(a - f) <= tol:
        return "zgodnie", "zgodnie"
    above = a > f
    inverse = any(k in (title or "").lower() for k in INVERSE)
    better = above != inverse
    return ("powyżej" if above else "poniżej"), ("lepiej" if better else "gorzej")


def calendar_tradingview(frm, to):
    q = urllib.parse.urlencode({"from": iso(frm).replace("Z", ".000Z"),
                                "to": iso(to).replace("Z", ".000Z"),
                                "countries": ",".join(COUNTRIES)})
    j = get_json("https://economic-calendar.tradingview.com/events?" + q,
                 {"Origin": "https://www.tradingview.com",
                  "Referer": "https://www.tradingview.com/"})
    rows = j.get("result") if isinstance(j, dict) else None
    if not rows:
        raise ValueError("pusta odpowiedź")
    out = []
    for r in rows:
        cur = r.get("currency") or COUNTRIES.get(r.get("country"))
        if cur not in CURRENCIES or not r.get("date"):
            continue
        unit, scale = r.get("unit") or "", r.get("scale") or ""
        ev = {
            "id": "tv-" + str(r.get("id")),
            "time": iso(datetime.fromisoformat(r["date"].replace("Z", "+00:00"))),
            "currency": cur,
            "title": r.get("title") or r.get("indicator") or "?",
            "importance": importance_tv(r.get("importance")),
            "actual": fmt_val(r.get("actual"), unit, scale),
            "forecast": fmt_val(r.get("forecast"), unit, scale),
            "previous": fmt_val(r.get("previous"), unit, scale),
        }
        ev["vs"], ev["eval"] = surprise(ev["title"], r.get("actual"), r.get("forecast"))
        out.append(ev)
    return out


def importance_ff(v):
    v = (v or "").lower()
    return {"high": "high", "medium": "medium"}.get(v, "low")


def calendar_ff():
    out = []
    for part in ("thisweek", "nextweek"):
        try:
            rows = get_json(f"https://nfs.faireconomy.media/ff_calendar_{part}.json")
        except Exception as e:  # noqa: BLE001
            if part == "thisweek":
                raise
            log(f"  ff {part}: {e}")
            continue
        for r in rows:
            cur = r.get("country")
            if cur not in CURRENCIES or (r.get("impact") or "").lower() == "holiday":
                continue
            try:
                t = datetime.fromisoformat(r["date"])
            except (KeyError, ValueError):
                continue
            ev = {"id": "ff-" + cur + "-" + iso(t) + "-" + (r.get("title") or "")[:40],
                  "time": iso(t), "currency": cur, "title": r.get("title") or "?",
                  "importance": importance_ff(r.get("impact")),
                  "actual": r.get("actual") or None,
                  "forecast": r.get("forecast") or None,
                  "previous": r.get("previous") or None}
            ev["vs"], ev["eval"] = surprise(ev["title"], ev["actual"], ev["forecast"])
            out.append(ev)
    if not out:
        raise ValueError("pusta odpowiedź")
    return out


# ------------------------------------------------------------------- ceny

def yahoo_1m(symbol):
    err = None
    for host in ("query1", "query2"):
        try:
            j = get_json(f"https://{host}.finance.yahoo.com/v8/finance/chart/"
                         f"{urllib.parse.quote(symbol)}?interval=1m&range=7d"
                         "&includePrePost=true")
            res = j["chart"]["result"][0]
            ts = res.get("timestamp") or []
            q = res["indicators"]["quote"][0]
            bars = {}
            for t, o, c in zip(ts, q.get("open") or [], q.get("close") or []):
                if o is not None and c is not None:
                    bars[int(t) // 60 * 60] = (float(o), float(c))
            if len(bars) < 100:
                raise ValueError(f"za mało świec ({len(bars)})")
            return bars
        except Exception as e:  # noqa: BLE001
            err = e
    raise err


def baseline_abs_move(bars, before_ts, minutes=15, days=5):
    """Mediana |zmiany %| w rozłącznych oknach N-minutowych z ostatnich dni."""
    keys = sorted(k for k in bars if before_ts - days * 86400 <= k < before_ts)
    if not keys:
        return None
    moves, i = [], 0
    while i < len(keys):
        start = keys[i]
        end = start + minutes * 60
        j = i
        while j + 1 < len(keys) and keys[j + 1] < end:
            j += 1
        if keys[j] - start >= (minutes - 2) * 60:
            o = bars[start][0]
            c = bars[keys[j]][1]
            if o:
                moves.append(abs((c - o) / o * 100))
        i = j + 1
    moves = [m for m in moves if m > 0]
    return statistics.median(moves) if len(moves) >= 20 else None


def strength_label(ratio):
    if ratio is None:
        return None
    if ratio < 1:
        return "słaba"
    if ratio < 2:
        return "umiarkowana"
    if ratio < 4:
        return "silna"
    return "bardzo silna"


def reaction(bars, ev_ts, now_ts):
    """Reakcja ceny względem ceny z chwili publikacji (otwarcie świecy 1m)."""
    t0 = ev_ts // 60 * 60
    if t0 not in bars:
        # Dopuszczamy świecę maks. 2 min po publikacji (rzadkie luki w danych).
        alt = [k for k in (t0 + 60, t0 + 120) if k in bars]
        if not alt:
            return {"status": "brak notowań"}
        t0 = alt[0]
    base = bars[t0][0]
    out = {"status": "ok", "base": round(base, 2), "w": {}}
    last = max(bars)
    for n in WINDOWS:
        target = t0 + n * 60
        if target > now_ts or target - 60 > last:
            out["w"][str(n)] = None
            out["status"] = "w toku"
            continue
        ks = [k for k in range(target - 60, t0 - 1, -60) if k in bars]
        if not ks:
            out["w"][str(n)] = None
            continue
        c = bars[ks[0]][1]
        out["w"][str(n)] = {"pts": round(c - base, 2), "pct": round((c - base) / base * 100, 3)}
    w15 = out["w"].get("15")
    if w15:
        base_move = baseline_abs_move(bars, t0)
        if base_move:
            ratio = abs(w15["pct"]) / base_move
            out["strength"] = {"ratio": round(ratio, 1), "label": strength_label(ratio)}
    return out


# ------------------------------------------------------------ fear & greed

def fg_label_pl(v):
    if v is None:
        return None
    if v < 25:
        return "skrajny strach"
    if v < 45:
        return "strach"
    if v <= 55:
        return "neutralnie"
    if v <= 75:
        return "chciwość"
    return "skrajna chciwość"


def fear_greed():
    j = get_json("https://production.dataviz.cnn.io/index/fearandgreed/graphdata",
                 {"Referer": "https://edition.cnn.com/", "Origin": "https://edition.cnn.com"})
    fg = j["fear_and_greed"]
    v = round(float(fg["score"]))

    def r(k):
        x = fg.get(k)
        return round(float(x)) if isinstance(x, (int, float)) else None
    return {"value": v, "label": fg_label_pl(v), "prev_close": r("previous_close"),
            "week_ago": r("previous_1_week"), "month_ago": r("previous_1_month"),
            "as_of": fg.get("timestamp")}


# ------------------------------------------------------------------ główne

def load_previous():
    url = os.environ.get("PREV_DATA_URL")
    if not url:
        try:
            with open(OUT, encoding="utf-8") as f:
                return json.load(f)
        except Exception:  # noqa: BLE001
            return {}
    try:
        return get_json(url, retries=1)
    except Exception as e:  # noqa: BLE001
        log(f"  poprzednie dane: {e}")
        return {}


def fresh(prev_section, now, max_hours):
    try:
        t = datetime.fromisoformat(prev_section["fetched"].replace("Z", "+00:00"))
        return (now - t) <= timedelta(hours=max_hours)
    except Exception:  # noqa: BLE001
        return False


def build(now=None, fetchers=None):
    now = now or datetime.now(UTC)
    f = {"tv": calendar_tradingview, "ff": calendar_ff, "yahoo": yahoo_1m,
         "fg": fear_greed, "prev": load_previous}
    f.update(fetchers or {})
    prev = f["prev"]() or {}
    data = {"generated": iso(now), "status": {}}

    # Kalendarz: TradingView (z wynikami), zapasowo Forex Factory.
    frm, to = week_window(now)
    events, src = None, None
    try:
        events, src = f["tv"](frm, to), "TradingView"
        data["status"]["calendar_tv"] = "ok"
    except Exception as e:  # noqa: BLE001
        data["status"]["calendar_tv"] = f"błąd: {type(e).__name__}"
        log(f"[FAIL] tradingview: {e}")
    if events is None:
        try:
            events, src = f["ff"](), "Forex Factory"
            data["status"]["calendar_ff"] = "ok"
        except Exception as e:  # noqa: BLE001
            data["status"]["calendar_ff"] = f"błąd: {type(e).__name__}"
            log(f"[FAIL] forexfactory: {e}")
    cal = None
    if events is not None:
        events.sort(key=lambda e: (e["time"], e["currency"], e["title"]))
        cal = {"source": src, "fetched": iso(now), "stale": False, "events": events,
               "has_actuals": src == "TradingView"}
    elif isinstance(prev.get("calendar"), dict) and fresh(prev["calendar"], now, 72):
        cal = dict(prev["calendar"], stale=True)
    data["calendar"] = cal

    # Reakcje złota i NQ na opublikowane wydarzenia (ostatnie 6 dni).
    bars = {}
    for key, sym in MARKETS.items():
        try:
            bars[key] = f["yahoo"](sym)
            data["status"]["prices_" + key] = "ok"
        except Exception as e:  # noqa: BLE001
            data["status"]["prices_" + key] = f"błąd: {type(e).__name__}"
            log(f"[FAIL] yahoo {sym}: {e}")
    prev_re = {}
    if isinstance(prev.get("calendar"), dict):
        for e in prev["calendar"].get("events") or []:
            if e.get("reaction"):
                prev_re[e["id"]] = e["reaction"]
    if cal:
        now_ts = int(now.timestamp())
        for ev in cal["events"]:
            t = int(datetime.fromisoformat(ev["time"].replace("Z", "+00:00")).timestamp())
            if ev["importance"] == "low" or t > now_ts or now_ts - t > 6 * 86400:
                continue
            re_ = {}
            for key in MARKETS:
                if key in bars:
                    re_[key] = reaction(bars[key], t, now_ts)
                elif prev_re.get(ev["id"], {}).get(key):
                    re_[key] = prev_re[ev["id"]][key]
            if re_:
                ev["reaction"] = re_
    data["markets"] = {"gold": {"symbol": MARKETS["gold"], "name": "Złoto (kontrakt GC)"},
                       "nq": {"symbol": MARKETS["nq"], "name": "Nasdaq 100 (kontrakt NQ)"}}

    # Fear & Greed (CNN, nieoficjalny endpoint).
    try:
        fg = f["fg"]()
        fg.update(fetched=iso(now), stale=False)
        data["fear_greed"] = fg
        data["status"]["fear_greed"] = "ok"
    except Exception as e:  # noqa: BLE001
        data["status"]["fear_greed"] = f"błąd: {type(e).__name__}"
        log(f"[FAIL] fear&greed: {e}")
        p = prev.get("fear_greed")
        data["fear_greed"] = dict(p, stale=True) if isinstance(p, dict) and fresh(p, now, 48) else None
    return data


def main():
    data = build()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    tmp = OUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, OUT)
    for k, v in data["status"].items():
        log(f"  {k}: {v}")
    n = len((data.get("calendar") or {}).get("events") or [])
    log(f"zapisano: {n} wydarzeń")


if __name__ == "__main__":
    main()
