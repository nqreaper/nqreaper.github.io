import os
import sys
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import fetch  # noqa: E402

UTC = timezone.utc


def make_bars(start_ts, minutes, base=100.0, step=0.01, jump_at=None, jump=0.0):
    bars, p = {}, base
    for i in range(minutes):
        t = start_ts + i * 60
        o = p
        p = p + (step if i % 2 else -step)
        if jump_at is not None and t >= jump_at and t < jump_at + 60:
            p += jump
        bars[t] = (o, p)
    return bars


class Surprise(unittest.TestCase):
    def test_above_is_better(self):
        self.assertEqual(fetch.surprise("Nonfarm Payrolls", "250K", "180K"), ("powyżej", "lepiej"))

    def test_inverse_indicator(self):
        self.assertEqual(fetch.surprise("Unemployment Rate", "4.3%", "4.1%"), ("powyżej", "gorzej"))
        self.assertEqual(fetch.surprise("Initial Jobless Claims", 210000, 230000), ("poniżej", "lepiej"))

    def test_equal_and_missing(self):
        self.assertEqual(fetch.surprise("CPI", 0.3, 0.3), ("zgodnie", "zgodnie"))
        self.assertEqual(fetch.surprise("CPI", None, 0.3), (None, None))

    def test_num(self):
        self.assertEqual(fetch.num("1.5B"), 1.5e9)
        self.assertEqual(fetch.num("-0,2%"), -0.2)
        self.assertIsNone(fetch.num(""))


class Week(unittest.TestCase):
    def test_window_starts_monday_warsaw(self):
        now = datetime(2026, 12, 13, 3, 0, tzinfo=UTC)  # niedziela
        a, b = fetch.week_window(now)
        self.assertEqual(a, datetime(2026, 12, 6, 23, 0, tzinfo=UTC))  # pon 00:00 CET
        self.assertEqual(b - a, timedelta(days=14))

    def test_window_dst(self):
        now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
        a, _ = fetch.week_window(now)
        self.assertEqual(a, datetime(2026, 6, 28, 22, 0, tzinfo=UTC))  # CEST


class Reaction(unittest.TestCase):
    def setUp(self):
        self.ev = 1_800_000_000 // 60 * 60
        self.start = self.ev - 5 * 86400
        self.bars = make_bars(self.start, 5 * 1440 + 120, jump_at=self.ev, jump=2.0)

    def test_windows_and_strength(self):
        r = fetch.reaction(self.bars, self.ev, self.ev + 3 * 3600)
        self.assertEqual(r["status"], "ok")
        for k in ("5", "15", "60"):
            self.assertIsNotNone(r["w"][k])
            self.assertGreater(r["w"][k]["pts"], 1.5)
        self.assertIn(r["strength"]["label"], ("silna", "bardzo silna"))

    def test_pending(self):
        r = fetch.reaction(self.bars, self.ev, self.ev + 10 * 60)
        self.assertEqual(r["status"], "w toku")
        self.assertIsNotNone(r["w"]["5"])
        self.assertIsNone(r["w"]["60"])

    def test_no_trading(self):
        r = fetch.reaction(self.bars, self.ev + 30 * 86400, self.ev + 31 * 86400)
        self.assertEqual(r["status"], "brak notowań")


class Build(unittest.TestCase):
    now = datetime(2026, 12, 11, 16, 0, tzinfo=UTC)

    def ev(self, minutes_ago, imp="high", actual="1.0"):
        t = self.now - timedelta(minutes=minutes_ago)
        return {"id": f"x{minutes_ago}", "time": fetch.iso(t), "currency": "USD", "title": "CPI m/m",
                "importance": imp, "actual": actual, "forecast": "0.8", "previous": "0.7",
                "vs": "powyżej", "eval": "lepiej"}

    def bars(self, sym):
        ev = int((self.now - timedelta(minutes=120)).timestamp()) // 60 * 60
        return make_bars(ev - 5 * 86400, 5 * 1440 + 200, jump_at=ev, jump=1.0)

    def test_primary_ok(self):
        d = fetch.build(self.now, {"tv": lambda a, b: [self.ev(120), self.ev(-60)], "yahoo": self.bars,
                                   "fg": lambda: {"value": 40, "label": "strach"}, "prev": lambda: {}})
        self.assertEqual(d["calendar"]["source"], "TradingView")
        past = [e for e in d["calendar"]["events"] if e["id"] == "x120"][0]
        self.assertEqual(past["reaction"]["gold"]["status"], "ok")
        self.assertNotIn("reaction", [e for e in d["calendar"]["events"] if e["id"] == "x-60"][0])
        self.assertEqual(d["fear_greed"]["value"], 40)

    def test_fallback_to_ff(self):
        def boom(*a):
            raise OSError("down")
        d = fetch.build(self.now, {"tv": boom, "ff": lambda: [self.ev(30, actual=None)], "yahoo": boom,
                                   "fg": boom, "prev": lambda: {}})
        self.assertEqual(d["calendar"]["source"], "Forex Factory")
        self.assertFalse(d["calendar"]["has_actuals"])
        self.assertIsNone(d["fear_greed"])
        self.assertTrue(d["status"]["calendar_tv"].startswith("błąd"))

    def test_everything_down_uses_fresh_previous(self):
        def boom(*a):
            raise OSError("down")
        prev = {"calendar": {"source": "TradingView", "fetched": fetch.iso(self.now - timedelta(hours=5)),
                             "events": [self.ev(300)], "has_actuals": True},
                "fear_greed": {"value": 55, "fetched": fetch.iso(self.now - timedelta(hours=60))}}
        d = fetch.build(self.now, {"tv": boom, "ff": boom, "yahoo": boom, "fg": boom, "prev": lambda: prev})
        self.assertTrue(d["calendar"]["stale"])
        self.assertIsNone(d["fear_greed"])  # starsze niż 48 h

    def test_everything_down_no_previous(self):
        def boom(*a):
            raise OSError("down")
        d = fetch.build(self.now, {"tv": boom, "ff": boom, "yahoo": boom, "fg": boom, "prev": lambda: {}})
        self.assertIsNone(d["calendar"])


if __name__ == "__main__":
    unittest.main()
