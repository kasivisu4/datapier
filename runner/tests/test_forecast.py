"""Run with: uv run --project runner python -m unittest discover -s runner/tests -t runner"""
import unittest
from unittest import mock

import numpy as np

from datapier_runner import forecast as over_time
from datapier_runner.forecast import autogluon, forecast_series, rate_by_age
from datapier_runner.store import Refused


class Forecast(unittest.TestCase):
    def test_continues_a_trend_from_where_it_is(self):
        # The mistake a language model made in SQL: its projection started over from the first period.
        y = 3000 + 60 * np.arange(47) + np.random.default_rng(1).normal(0, 60, 47)
        r = forecast_series(y, 3, 12, lower=0)
        self.assertIn("trend", r["method"])
        for h, row in enumerate(r["rows"]): self.assertAlmostEqual(row["predicted"], 3000 + 60 * (47 + h), delta=120)

    def test_learns_a_season(self):
        t = np.arange(60); y = 100 + t + 30 * np.sin(2 * np.pi * t / 12) + np.random.default_rng(2).normal(0, 2, 60)
        r = forecast_series(y, 12, 12); want = 100 + np.arange(60, 72) + 30 * np.sin(2 * np.pi * np.arange(60, 72) / 12)
        self.assertEqual(r["method"], "trend and season")
        self.assertLess(np.abs(np.array([x["predicted"] for x in r["rows"]]) - want).max(), 8)

    def test_repeats_the_last_value_when_nothing_beats_it(self):
        y = 50 + np.cumsum(np.random.default_rng(3).normal(0, 1, 40))
        self.assertEqual(forecast_series(y, 4)["method"], "last value")

    def test_never_leaves_what_is_possible(self):
        r = forecast_series(np.linspace(12, 0.5, 24), 8, lower=0, upper=100)
        for x in r["rows"]: self.assertTrue(0 <= x["low"] <= x["predicted"] <= x["high"] <= 100)

    def test_range_holds_about_as_often_as_it_says(self):
        rng = np.random.default_rng(4); held = []
        for _ in range(150):
            y = 200 + 2 * np.arange(23) + rng.normal(0, 10, 23); r = forecast_series(y[:20], 3)["rows"]  # short enough for the simple methods alone
            held += [x["low"] <= v <= x["high"] for x, v in zip(r, y[20:])]
        self.assertGreater(np.mean(held), 0.7)

    def test_autogluon_is_used_only_when_it_did_better_on_the_past(self):
        y = 100 + 3 * np.arange(30.0) + np.random.default_rng(6).normal(0, 4, 30)
        def knows(seen, h, season): v = y[len(seen):len(seen) + h] if len(seen) < 30 else np.full(h, 200.0); return v, v - 1, v + 1
        def poor(seen, h, season): v = np.zeros(h); return v, v, v
        def broken(*_): raise RuntimeError("no")
        with mock.patch.object(over_time, "autogluon", knows):
            r = forecast_series(y, 2); self.assertEqual((r["method"], r["rows"][0]["predicted"], r["rows"][0]["low"]), ("AutoGluon", 200, 199))
        for other, state in ((poor, "ran"), (broken, "failed")):
            with mock.patch.object(over_time, "autogluon", other), mock.patch("sys.stderr"):
                r = forecast_series(y, 2); self.assertEqual((r["method"], r["autogluon"]), ("straight trend", state))

    def test_the_real_autogluon_follows_a_trend_and_a_season(self):
        t = np.arange(60); f = lambda t: 100 + t + 30 * np.sin(2 * np.pi * t / 12)
        middle, low, high = autogluon(f(t) + np.random.default_rng(2).normal(0, 2, 60), 6, 12)
        self.assertLess(np.abs(middle - f(np.arange(60, 66))).mean(), 8)
        self.assertTrue((low <= middle).all() and (middle <= high).all())

    def test_the_real_autogluon_runs_at_every_length_it_is_asked_at(self):
        for n, h, season in ((24, 1, 12), (24, 8, 12), (33, 11, 12), (48, 16, 12), (24, 8, 1), (30, 10, 4)):
            r = forecast_series(50 + np.arange(float(n)) + np.random.default_rng(n).normal(0, 3, n), h, season)
            self.assertEqual((r["autogluon"], len(r["rows"])), ("ran", h), (n, h, season))

    def test_refuses_too_little(self):
        for y, h in ((np.arange(2.0), 1), (np.arange(11.0), 1), (np.arange(24.0), 9)):
            with self.assertRaises(Refused): forecast_series(y, h)


class RateByAge(unittest.TestCase):
    age = np.arange(0.5, 33); base = np.full(33, 2000.0)
    truth = staticmethod(lambda a: 1 - np.exp(-0.004 * np.maximum(np.asarray(a, float) - 3, 0)))

    def test_finds_the_rate_at_an_age_though_young_groups_look_better(self):
        hits = np.random.default_rng(5).binomial(2000, self.truth(self.age))
        r = rate_by_age(self.age, self.base, hits, [12, 24, 60])
        self.assertEqual([x["age"] for x in r["rows"]], [12, 24])  # nothing is that old, so 60 is left out
        for x in r["rows"]:
            self.assertAlmostEqual(x["predicted"], float(self.truth(x["age"])), delta=0.006)
            self.assertTrue(0 <= x["low"] <= x["predicted"] <= x["high"] <= 1)
        self.assertLess(r["test"]["typical_miss"], r["test"]["typical_miss_of_overall_share"] / 3)

    def test_refuses_when_there_is_nothing_to_learn(self):
        with self.assertRaises(Refused): rate_by_age(self.age, self.base, self.base * 0, [12])
        with self.assertRaises(Refused): rate_by_age(self.age[:5], self.base[:5], self.base[:5] / 10, [3])
