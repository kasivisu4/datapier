import tempfile, unittest
from pathlib import Path

import numpy as np
import pandas as pd

from datapier_runner import tabular
from datapier_runner.store import Refused, Store

QUIET = lambda *_: None


def cases(n=3000, seed=1):
    """Chance rises with `x` and in group b; `noise` and `code` say nothing."""
    rng = np.random.default_rng(seed); x = rng.normal(0, 1, n); group = rng.choice(["a", "b", "c"], n)
    p = 1 / (1 + np.exp(-(-1.5 + 1.2 * x + 1.0 * (group == "b"))))
    return pd.DataFrame({"x": np.where(rng.random(n) < 0.05, np.nan, x), "group": group, "noise": rng.normal(0, 1, n), "code": [f"id-{i}" for i in range(n)],
        "when": pd.Timestamp("2024-01-01") + pd.to_timedelta(np.sort(rng.integers(0, 700, n)), "D"), "hit": (rng.random(n) < p).astype(float), "amount": 50 + 10 * x + rng.normal(0, 3, n)})


def fit(df, target="hit", features=("x", "group", "noise"), task="yes_no", algorithm="linear", time_column=None, train_on=None, seed=7):
    return tabular.train(df, target, list(features), task, algorithm, time_column, train_on, seed, QUIET)


class Train(unittest.TestCase):
    def test_learns_what_is_there_and_beats_both_simple_guesses(self):
        for algorithm in tabular.ALGORITHMS:
            r = fit(cases(10000), algorithm=algorithm)[1]["result"]
            self.assertGreater(r["model"]["ranking"], 0.75); self.assertTrue(r["average"]["beaten"]); self.assertTrue(r["single"]["beaten"])
            self.assertEqual(r["single"]["input"], "x"); self.assertEqual([d["input"] for d in r["drivers"]][:2], ["x", "group"])
            self.assertLess(abs(r["model"]["predicted"] - r["actual"]), 0.04)
            self.assertEqual(sum(g["rows"] for g in r["groups"]), r["rows"]["tested"])

    def test_says_when_a_model_is_no_better(self):
        r = fit(cases(), features=("noise",))[1]["result"]
        self.assertFalse(r["average"]["beaten"]); self.assertFalse(r["single"]["beaten"])

    def test_the_same_rows_settings_and_seed_give_the_same_model(self):
        df = cases()
        for algorithm in tabular.ALGORITHMS:
            a, b = fit(df, algorithm=algorithm), fit(df, algorithm=algorithm)
            self.assertEqual(a[1], b[1]); np.testing.assert_array_equal(tabular.score(*a, df), tabular.score(*b, df))

    def test_predicts_a_number(self):
        for algorithm in tabular.ALGORITHMS:
            r = fit(cases(), target="amount", task="number", algorithm=algorithm)[1]["result"]
            self.assertLess(r["model"]["loss"], 5); self.assertTrue(r["average"]["beaten"]); self.assertNotIn("ranking", r["model"])

    def test_with_a_time_column_it_is_tested_on_the_newest_days_only(self):
        r = fit(cases(), time_column="when")[1]["result"]
        self.assertLess(r["split"]["trained_to"], r["split"]["tested_from"])

    def test_uses_only_the_rows_it_may_and_counts_the_rest(self):
        df = cases(); df["old"] = df["when"] < "2025-06-01"; df.loc[df.index[:7], "hit"] = np.nan
        r = fit(df, train_on="old")[1]["result"]
        self.assertEqual(r["rows"]["left_out"], int((~df["old"]).sum())); self.assertEqual(r["rows"]["unknown"], 7)
        self.assertEqual(r["rows"]["trained"] + r["rows"]["tested"] + 7 + r["rows"]["left_out"], len(df))

    def test_an_id_column_is_not_learned_by_heart(self):
        for algorithm in ("linear", "xgboost"):
            r = fit(cases(), features=("code",), algorithm=algorithm)[1]["result"]; self.assertAlmostEqual(r["model"]["ranking"], 0.5, delta=0.02)
        with self.assertRaisesRegex(Refused, "nothing to learn"): fit(cases(), features=("code",), algorithm="auto")

    def test_leaves_out_an_input_that_never_changes(self):
        r = fit(cases().assign(same=1.0, empty=np.nan), features=("x", "same", "empty"))[1]["result"]
        self.assertEqual((r["inputs"], r["ignored"]), (["x"], ["same", "empty"]))

    def test_refuses_what_it_cannot_learn_from(self):
        df = cases(400)
        for bad in (dict(df=df[:150]), dict(df=df.assign(hit=0.0)), dict(df=df.assign(hit=2.0)), dict(df=df.assign(same=1), features=("same",)),
                    dict(df=df.assign(when=pd.Timestamp("2024-01-01")), time_column="when")):
            with self.assertRaises(Refused): fit(bad.pop("df"), **bad)

    def test_refuses_a_setup_that_would_mislead(self):
        types = {"x": "double", "hit": "double", "when": "date32[day]", "old": "bool"}
        ok = dict(target="hit", features=["x"], task="yes_no", algorithm="linear", time_column="when", train_on="old"); tabular.check(types, **ok)
        for bad in (dict(features=["x", "hit"]), dict(features=[]), dict(features=["x", "x"]), dict(features=["_row"]), dict(features=["y"]), dict(target="y"),
                    dict(task="other"), dict(algorithm="other"), dict(time_column="x"), dict(train_on="x")):
            with self.assertRaises(Refused, msg=bad): tabular.check(types, **{**ok, **bad})


class Automatic(unittest.TestCase):
    def test_trains_several_models_and_says_what_it_mixed_and_how_the_simple_one_did(self):
        r = fit(cases(), algorithm="auto", time_column="when")[1]["result"]
        self.assertGreaterEqual({t["name"] for t in r["tried"]}, {"LinearModel", "LightGBM", "XGBoost", "CatBoost", "RandomForest"})
        self.assertAlmostEqual(sum(t["share"] for t in r["tried"]), 1)

    def test_a_mix_that_is_not_clearly_better_gives_way_to_the_simple_model(self):
        model, about = fit(cases(10000), algorithm="auto"); r = about["result"]
        self.assertEqual((r["chosen"], r["model"]), ("linear", r["simple"])); self.assertNotIsInstance(model, tabular.Mixture)

    def test_finds_what_a_simple_model_cannot(self):
        rng = np.random.default_rng(3); a, b = rng.normal(size=(2, 4000)); df = pd.DataFrame({"a": a, "b": b, "hit": ((a * b > 0) ^ (rng.random(4000) < 0.1)).astype(float)})
        r = fit(df, features=("a", "b"), algorithm="auto")[1]["result"]
        self.assertGreater(r["model"]["ranking"], 0.85); self.assertLess(r["simple"]["ranking"], 0.6); self.assertEqual((r["chosen"], r["model"]), ("auto", r["mixture"]))

    def test_is_the_same_after_it_was_saved_and_opened_again(self):
        rng = np.random.default_rng(3); x, noise = rng.normal(size=(2, 1500)); df = cases(1500).assign(x=x, noise=noise, hit=((x * noise > 0) ^ (rng.random(1500) < 0.05)).astype(float))
        model, about = fit(df, algorithm="auto"); self.assertIsInstance(model, tabular.Mixture)
        with tempfile.TemporaryDirectory() as d:
            store = Store(Path(d) / "runner"); again = store.model(store.save_model(model, about)); store.close()
        np.testing.assert_allclose(tabular.score(*again, df), tabular.score(model, about, df))
        self.assertIn("prediction", tabular.explain(*again, {"x": 1, "group": "b", "noise": 0}))

    def test_works_with_hardly_any_of_one_kind_among_the_newest(self):
        df = cases(); late = df["when"].between("2025-03-01", "2025-07-01"); df.loc[late, "hit"] = 0.0
        self.assertIn("model", fit(df, algorithm="auto", time_column="when")[1]["result"])


def growing(n=20000, seed=5, months=30):
    """Seen on one day: the chance builds up with age, faster in group b."""
    rng = np.random.default_rng(seed); days = rng.integers(120, months * 30, n); group = rng.choice(["a", "b"], n)
    p = 1 - np.exp(-np.where(group == "b", 0.012, 0.004) * days / 30.44)
    return pd.DataFrame({"age": np.log(days), "group": group, "hit": (rng.random(n) < p).astype(float), "when": pd.Timestamp("2025-01-01") - pd.to_timedelta(days, "D")})


class Horizon(unittest.TestCase):
    AT = {"input": "age", "at": np.log(365), "low": np.log(274), "high": np.log(457)}

    def fit(self, **more): return tabular.train(growing(), "hit", ["age", "group"], "yes_no", "linear", "when", None, 7, QUIET, **{"horizon": self.AT, **more})

    def test_predicts_the_chance_by_that_age_whatever_the_age_of_the_row(self):
        model, about = self.fit(); new = pd.DataFrame({"group": ["a", "b"], "age": [np.log(5), np.log(800)]})
        for got, truth in zip(tabular.score(model, about, new), (1 - np.exp(-0.004 * 12), 1 - np.exp(-0.012 * 12))): self.assertAlmostEqual(got, truth, delta=0.02)
        np.testing.assert_allclose(tabular.score(model, about, new), tabular.score(model, about, new.drop(columns="age")))
        self.assertAlmostEqual(tabular.explain(model, about, {"group": "b"})["prediction"], tabular.score(model, about, new)[1])

    def test_is_tested_on_months_it_never_saw_and_on_rows_about_that_old(self):
        r = self.fit()[1]["result"]
        self.assertEqual(r["split"]["by"], "months"); self.assertGreaterEqual(r["split"]["months"], 5)
        self.assertLess(r["near"]["rows"], r["rows"]["tested"]); self.assertLess(abs(r["near"]["predicted"] - r["near"]["actual"]), 0.02); self.assertEqual(sum(g["total"] for g in r["near"]["groups"]), r["near"]["yes"])

    def test_age_alone_earns_no_credit(self):
        r = self.fit()[1]["result"]
        self.assertAlmostEqual(r["average"]["ranking"], 0.5, delta=0.04); self.assertEqual(r["single"]["input"], "group"); self.assertFalse(r["single"]["beaten"])

    def test_refuses_an_age_or_a_time_it_cannot_judge(self):
        with self.assertRaisesRegex(Refused, "about that old"): self.fit(horizon={"input": "age", "at": 9.0, "low": 8.9, "high": 9.1})
        with self.assertRaisesRegex(Refused, "10 months"): tabular.train(growing(months=8), "hit", ["age", "group"], "yes_no", "linear", "when", None, 7, QUIET, horizon=self.AT)
        types = {"age": "double", "group": "string", "hit": "bool", "when": "date32[day]"}; tabular.check(types, "hit", ["age", "group"], "yes_no", "linear", "when", None, self.AT)
        for bad, features, time in ({**self.AT, "at": 99}, ["age", "group"], "when"), ({"input": "age"}, ["age", "group"], "when"), (self.AT, ["group"], "when"), (self.AT, ["age"], "when"), (self.AT, ["age", "group"], None):
            with self.assertRaises(Refused): tabular.check(types, "hit", features, "yes_no", "linear", time, None, bad)


class Explain(unittest.TestCase):
    def setUp(self): self.model = fit(cases())

    def test_gives_the_prediction_its_reasons_and_what_is_new(self):
        high = tabular.explain(*self.model, {"x": 2, "group": "b", "noise": 0}); usual = tabular.explain(*self.model, {"x": 0, "group": "a", "noise": 0})
        self.assertGreater(high["prediction"], usual["prediction"] + 0.4); self.assertEqual(high["reasons"][0]["input"], "x"); self.assertEqual(high["outside_training"], [])
        self.assertEqual(tabular.explain(*self.model, {"x": 50, "group": "z", "noise": 0})["outside_training"], ["x", "group"])

    def test_agrees_with_scoring_the_same_row(self):
        row = {"x": 0.7, "group": "c", "noise": 0.1}
        self.assertAlmostEqual(tabular.explain(*self.model, row)["prediction"], tabular.score(*self.model, pd.DataFrame([row]))[0])

    def test_asks_for_a_missing_or_wrong_value(self):
        for row in ({"x": 1, "group": "a"}, {"x": "many", "group": "a", "noise": 0}, {"x": float("nan"), "group": "a", "noise": 0}):
            with self.assertRaises(Refused): tabular.explain(*self.model, row)


class Kept(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory(); self.addCleanup(d.cleanup); self.store = Store(Path(d.name) / "runner"); self.addCleanup(self.store.close)

    def test_opens_only_a_model_it_wrote_unchanged(self):
        model, about = fit(cases(500)); i = self.store.save_model(model, about); self.assertEqual(self.store.model(i)[1]["settings"], about["settings"])
        with (self.store.root / "models" / i / "model.joblib").open("ab") as f: f.write(b"x")
        for bad in (i, "../../etc", "0" * 16, None, 5):
            with self.assertRaises(Refused): self.store.model(bad)

    def test_lists_and_deletes_only_its_own_things(self):
        (self.store.root / "models" / "notes").mkdir(); i = self.store.save_model(*fit(cases(500)))
        self.assertEqual([k[:2] for k in self.store.listing()], [("models", i)])
        self.assertFalse(self.store.delete("notes")); self.assertFalse(self.store.delete("../models")); self.assertTrue(self.store.delete(i)); self.assertEqual(self.store.listing(), [])


if __name__ == "__main__": unittest.main()
