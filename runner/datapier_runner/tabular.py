"""Predicting one column from others, row by row. The libraries do the modelling; this keeps the test of it honest."""
from __future__ import annotations

import importlib.metadata as versions
from typing import Callable

import numpy as np
import pandas as pd

from .store import ROW, Refused

HELD_OUT = 0.2
TASKS = ("yes_no", "number")
ALGORITHMS = ("auto", "linear", "xgboost")
LIBRARIES = ("autogluon.tabular", "scikit-learn", "xgboost", "pandas", "numpy")
LEAST_ROWS, LEAST_OF_EACH = 200, 20
TARGET = "__datapier_target"
Report = Callable[[str, int, int], None]


def _inputs(df: pd.DataFrame, features: list[str]) -> pd.DataFrame:
    """Dates become days, yes/no becomes 1/0, text stays text; everything else is a number."""
    out = {}
    for f in features:
        c = df[f]
        if pd.api.types.is_datetime64_any_dtype(c): out[f] = (c - pd.Timestamp("1970-01-01")).dt.total_seconds() / 86400
        elif pd.api.types.is_bool_dtype(c) or pd.api.types.is_numeric_dtype(c): out[f] = c.astype("float64")
        else: out[f] = c.astype(object).where(c.notna(), "(missing)").astype(str)
    return pd.DataFrame(out, index=df.index)


def _pipeline(x: pd.DataFrame, task: str, algorithm: str, seed: int):
    from sklearn.compose import ColumnTransformer
    from sklearn.impute import SimpleImputer
    from sklearn.linear_model import LogisticRegression, Ridge
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import OneHotEncoder, StandardScaler
    text = [c for c in x if x[c].dtype == object or pd.api.types.is_string_dtype(x[c])]; number = [c for c in x if c not in text]
    # Rare categories share one column, so an ID-like column can't be learned by heart.
    words = OneHotEncoder(handle_unknown="infrequent_if_exist", min_frequency=20, max_categories=60, sparse_output=False)
    if algorithm == "xgboost":
        from xgboost import XGBClassifier, XGBRegressor
        model = (XGBClassifier if task == "yes_no" else XGBRegressor)(n_estimators=200, max_depth=4, learning_rate=0.05, random_state=seed, n_jobs=4)
        numbers = "passthrough"  # it handles missing numbers itself
    else:
        model = LogisticRegression(max_iter=1000) if task == "yes_no" else Ridge()
        numbers = make_pipeline(SimpleImputer(strategy="median", add_indicator=True), StandardScaler())
    return make_pipeline(ColumnTransformer([("numbers", numbers, number), ("words", words, text)]), model)


# What AutoGluon trains and mixes. No neural networks: slow to start, and no better on tables like these.
MIXED = {"LR": {}, "GBM": [{}, {"extra_trees": True, "ag_args": {"name_suffix": "XT"}}], "CAT": {}, "XGB": {}, "RF": {}, "XT": {}}
LONGEST = 120  # seconds


class Mixture:
    """AutoGluon's models and their mix. It keeps itself in a folder, so that folder travels inside the one saved file."""

    def __init__(self, x: pd.DataFrame, y: np.ndarray, task: str, newest: np.ndarray | None):
        """`newest` marks the rows to choose the mix on: the latest ones, because it is later rows it will be used for."""
        import logging, tempfile
        from autogluon.tabular import TabularPredictor
        logging.getLogger("autogluon").setLevel(logging.CRITICAL)
        yes_no = task == "yes_no"; data = x.assign(**{TARGET: y.astype(int) if yes_no else y})
        # With hardly any of one kind among the newest, there is nothing to choose by; AutoGluon then picks rows itself.
        if newest is not None and yes_no and min(y[newest].sum(), newest.sum() - y[newest].sum()) < 10: newest = None
        with tempfile.TemporaryDirectory(prefix="datapier-autogluon-") as d:
            p = TabularPredictor(TARGET, problem_type="binary" if yes_no else "regression", eval_metric="log_loss" if yes_no else "mean_absolute_error", path=f"{d}/fit", verbosity=0)
            p.fit(data if newest is None else data[~newest], tuning_data=None if newest is None else data[newest], hyperparameters=MIXED,
                  time_limit=LONGEST, num_cpus=4, num_gpus=0, fit_strategy="sequential", raise_on_no_models_fitted=False)
            if not p.model_names(): raise Refused("AutoGluon found nothing to learn from in these columns. Choose others.")
            board = p.leaderboard(silent=True); best = p.model_best
            weights = p._trainer.load_model(best)._get_model_weights() if best.startswith("WeightedEnsemble") else {best: 1.0}
            self.tried = [{"name": m, "loss": float(-s), "share": float(weights.get(m, 0))} for m, s in zip(board["model"], board["score_val"]) if not m.startswith("WeightedEnsemble")]
            # The mix is settled, so its models learn from the held-back rows too.
            p.refit_full(set_best_to_refit_full=True)
            p.clone_for_deployment(f"{d}/kept"); self._pack(f"{d}/kept")

    def _pack(self, folder: str):
        import io, zipfile
        from pathlib import Path
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            for f in sorted(Path(folder).rglob("*")):
                if f.is_file(): z.write(f, f.relative_to(folder))
        self.files, self._open = out.getvalue(), None

    def __getstate__(self): return {"files": self.files, "tried": self.tried}
    def __setstate__(self, state): self.__dict__.update(state, _open=None)

    def _predictor(self):
        if self._open is None:
            import io, tempfile, zipfile
            from autogluon.tabular import TabularPredictor
            d = tempfile.TemporaryDirectory(prefix="datapier-autogluon-")  # goes away with this object
            zipfile.ZipFile(io.BytesIO(self.files)).extractall(d.name)
            p = TabularPredictor.load(d.name, verbosity=0); p.persist(); self._open = (p, d)
        return self._open[0]

    def predict_proba(self, x): return self._predictor().predict_proba(x, as_pandas=False)
    def predict(self, x): return self._predictor().predict(x, as_pandas=False)


def _guess(model, x: pd.DataFrame, task: str) -> np.ndarray:
    return model.predict_proba(x)[:, 1] if task == "yes_no" else model.predict(x)


def _loss(y: np.ndarray, p: np.ndarray, task: str) -> np.ndarray:
    """How wrong each row's prediction is. For a chance it punishes confident mistakes most."""
    if task == "number": return np.abs(y - p)
    p = np.clip(p, 1e-6, 1 - 1e-6); return -(y * np.log(p) + (1 - y) * np.log(1 - p))


def _ranking(y: np.ndarray, p: np.ndarray, within: np.ndarray | None = None) -> float:
    """
    How often a yes is put above a no. `within`: only compare rows of the same group, so that telling an old row from a
    new one, which is easy when the outcome builds up with age, doesn't count.
    """
    from sklearn.metrics import roc_auc_score
    if within is None: return float(roc_auc_score(y, p))
    pairs = total = 0.0
    for g in np.unique(within):
        i = within == g; n = y[i].sum() * (i.sum() - y[i].sum())
        if n: pairs += n; total += n * roc_auc_score(y[i], p[i])
    return float(total / pairs) if pairs else 0.5


def _measured(y, p, task, within=None) -> dict:
    out = {"loss": float(_loss(y, p, task).mean()), "predicted": float(p.mean())}
    return {**out, "ranking": _ranking(y, p, within)} if task == "yes_no" else out


def _better(y, ours, theirs, task, within=None) -> bool:
    """
    Better by more than luck: the mean gain on the same rows is over twice its own uncertainty. A chance must also put
    rows in at least as good an order, or a model that only gets the average right would pass for a better one.
    """
    if task == "yes_no" and _ranking(y, ours, within) < _ranking(y, theirs, within): return False
    gain = _loss(y, theirs, task) - _loss(y, ours, task)
    return bool(gain.mean() > 2 * gain.std(ddof=1) / np.sqrt(len(gain)))


def _groups(y, p) -> list[dict]:
    """Rows in five groups from the lowest to the highest prediction: what was predicted, and what happened."""
    order = np.argsort(p, kind="stable")
    return [{"rows": len(g), "total": float(y[g].sum()), "predicted": float(p[g].mean()), "actual": float(y[g].mean())} for g in np.array_split(order, 5)]


def _drivers(model, x, y, task, seed) -> list[dict]:
    """How much worse the predictions get when one input is shuffled among the held-out rows."""
    rng = np.random.default_rng(seed)
    pick = np.sort(rng.choice(len(x), min(len(x), 5000), replace=False)); x, y = x.iloc[pick], y[pick]
    base = _loss(y, _guess(model, x, task), task).mean(); out = []
    for c in x:
        worse = [_loss(y, _guess(model, x.assign(**{c: rng.permutation(x[c].to_numpy())}), task), task).mean() - base for _ in range(3)]
        out.append({"input": c, "effect": max(0.0, float(np.mean(worse)))})
    return sorted(out, key=lambda d: -d["effect"])


def _usual(x: pd.DataFrame) -> dict:
    """A typical row, and what training saw of each input: for reasons, and to tell when a case is outside it."""
    out = {}
    for c in x:
        if pd.api.types.is_numeric_dtype(x[c]):
            seen = x[c].dropna(); out[c] = {"usual": float(seen.median()), "low": float(seen.min()), "high": float(seen.max())}
        else:
            counts = x[c].value_counts(); out[c] = {"usual": str(counts.index[0]), "seen": [str(v) for v in counts.index[:1000]]}
    return out


def check(columns: dict[str, str], target: str, features: list[str], task: str, algorithm: str, time_column: str | None, train_on: str | None, horizon: dict | None = None) -> None:
    """What can be refused before anything runs. `columns` is each saved column's type."""
    if task not in TASKS: raise Refused(f"The task has to be one of: {', '.join(TASKS)}.")
    if algorithm not in ALGORITHMS: raise Refused(f"The algorithm has to be one of: {', '.join(ALGORITHMS)}.")
    if not features: raise Refused("Choose at least one input.")
    if len(set(features)) < len(features): raise Refused("An input is named twice.")
    if missing := [c for c in (target, *features, time_column, train_on) if c is not None and c not in columns]:
        raise Refused(f"The saved data has no column {', '.join(missing)}.")
    if bad := [c for c in (target, train_on, ROW) if c in features]: raise Refused(f"{', '.join(bad)} can't be an input as well.")
    if time_column and not columns[time_column].startswith(("date", "timestamp")): raise Refused(f"{time_column} is not a date.")
    if horizon is not None:
        if set(horizon) != {"input", "at", "low", "high"} or not all(isinstance(horizon[k], (int, float)) and np.isfinite(horizon[k]) for k in ("at", "low", "high")) or not horizon["low"] < horizon["at"] < horizon["high"]:
            raise Refused("A horizon needs an input, and numbers low < at < high.")
        if horizon["input"] not in features or not time_column or len(features) < 2: raise Refused("A horizon needs a time column, its age among the inputs, and at least one other input.")
    if train_on and columns[train_on] != "bool": raise Refused(f"{train_on} has to say yes or no for each row.")


def train(df: pd.DataFrame, target: str, features: list[str], task: str, algorithm: str, time_column: str | None, train_on: str | None, seed: int, report: Report, horizon: dict | None = None):
    """
    Test on rows the model never saw: the newest fifth when there is a time column, otherwise a random fifth. What was
    tested is what is kept, so the reported numbers are this model's own. Gives the model and all there is to say of it.

    `horizon` is for an outcome that builds up as a row gets older, seen on one day only: {input, at, low, high}. The
    model learns from rows of every age and then predicts with the age `input` set to `at`. It is tested on whole months
    it never saw, spread over the entire time, so also on rows about that old (`low` to `high`). What no test on such data
    can show is whether later rows behave like earlier ones.
    """
    report("Choosing rows", 1, 5)
    use = df if train_on is None else df[df[train_on].fillna(False).astype(bool)]
    left_out = len(df) - len(use)
    known = use[target].notna() & (use[time_column].notna() if time_column else True)
    unknown = int((~known).sum()); use = use[known]
    y = use[target].astype("float64").to_numpy()
    if task == "yes_no" and not np.isin(y, (0, 1)).all(): raise Refused(f"{target} has to be yes or no for each row.")
    if len(use) < LEAST_ROWS: raise Refused(f"Only {len(use):,} rows can be learned from. A model needs at least {LEAST_ROWS}.")

    months = use[time_column].dt.to_period("M").astype(str).to_numpy() if horizon else None
    if horizon:
        all_months = np.unique(months)
        if len(all_months) < 10: raise Refused(f"Rows from at least 10 months are needed to learn how the outcome builds up; there are {len(all_months)}.")
        held = np.isin(months, all_months[2::5])
    elif time_column:
        when = use[time_column]; order = np.argsort(when.to_numpy(), kind="stable")
        # Rows of one day stay on one side, or the model would be tested on a day it had seen.
        start = when.iloc[order[int(len(use) * (1 - HELD_OUT))]]; held = (when >= start).to_numpy()
    else:
        held = np.zeros(len(use), bool); held[np.random.default_rng(seed).permutation(len(use))[: int(len(use) * HELD_OUT)]] = True
    if held.all() or not held.any(): raise Refused(f"{time_column} has too few different dates to hold out the newest rows.")
    if task == "yes_no":
        for side, part in (("learn from", y[~held]), ("test on", y[held])):
            if min(part.sum(), len(part) - part.sum()) < LEAST_OF_EACH: raise Refused(f"There are too few rows of one kind to {side}: at least {LEAST_OF_EACH} yes and {LEAST_OF_EACH} no are needed.")

    x = _inputs(use, features)
    same = [c for c in x if x[c][~held].nunique(dropna=True) < 2]
    x = x.drop(columns=same)
    if x.empty or not len(x.columns): raise Refused("Every input has the same value in all rows, so there is nothing to learn from.")
    seen, unseen, ys, yu = x[~held], x[held], y[~held], y[held]

    report("Training and mixing models" if algorithm == "auto" else "Training", 2, 5)
    fitted = lambda part, kind: _pipeline(part, task, kind, seed).fit(part, ys.astype(int) if task == "yes_no" else ys)
    age = horizon["input"] if horizon else None; within = months[held] if horizon else None
    plain = fitted(seen, "linear") if algorithm != "xgboost" else fitted(seen, "xgboost"); model, extra = plain, {}
    if algorithm == "auto":
        newest = None
        if horizon: mine = months[~held]; newest = np.isin(mine, np.unique(mine)[2::5])
        elif time_column:
            days = use[time_column][~held]; newest = (days >= days.sort_values().iloc[int(len(days) * (1 - HELD_OUT))]).to_numpy()
            if newest.all(): newest = None
        mixed = Mixture(seen, ys, task, newest)

    report("Trying simpler guesses", 3, 5)
    # With an age, a simple guess knows it too: the question is what the other inputs add.
    alone = {c: fitted(seen[[c, age] if age else [c]], "linear") for c in seen if c != age}
    same_for_all = fitted(seen[[age]], "linear") if age else None
    one = min(alone, key=lambda c: _loss(ys, _guess(alone[c], seen[[c, age] if age else [c]], task), task).mean())
    single = _guess(alone[one], unseen[[one, age] if age else [one]], task)
    average = _guess(same_for_all, unseen[[age]], task) if age else np.full(len(yu), ys.mean())

    report("Testing on rows it never saw", 4, 5)
    p = _guess(plain, unseen, task)
    if algorithm == "auto":
        # Several models have to earn it: when they are not clearly better than one that can be explained, that one is kept.
        q = _guess(mixed, unseen, task); wins = _better(yu, q, p, task, within)
        extra = {"chosen": "auto" if wins else "linear", "simple": _measured(yu, p, task, within), "mixture": _measured(yu, q, task, within), "tried": mixed.tried}
        if wins: model, p = mixed, q
    day = lambda v: str(pd.Timestamp(v).date())
    if horizon: split = {"by": "months", "months": len(np.unique(within)), "of": len(all_months)}
    elif time_column: split = {"by": "time", "trained_to": day(use[time_column][~held].max()), "tested_from": day(use[time_column][held].min()), "tested_to": day(use[time_column].max())}
    else: split = {"by": "random"}
    result = {
        "rows": {"all": len(df), "left_out": left_out, "unknown": unknown, "trained": int((~held).sum()), "tested": int(held.sum())},
        "split": split, "inputs": list(x.columns), "ignored": same,
        "actual": float(yu.mean()), "model": _measured(yu, p, task, within),
        "average": {**_measured(yu, average, task, within), "beaten": _better(yu, p, average, task, within)},
        "single": {"input": one, **_measured(yu, single, task, within), "beaten": _better(yu, p, single, task, within)},
        "groups": _groups(yu, p), **extra,
    }
    if task == "yes_no": result["yes"] = int(yu.sum())
    if horizon:
        near = unseen[age].between(horizon["low"], horizon["high"]).to_numpy()
        if near.sum() < LEAST_ROWS or yu[near].sum() < LEAST_OF_EACH: raise Refused("There are too few rows about that old to test the predictions on. Choose another age.")
        result["near"] = {"rows": int(near.sum()), "yes": int(yu[near].sum()), "predicted": float(p[near].mean()), "actual": float(yu[near].mean()), "groups": _groups(yu[near], p[near])}
    report("Finding what drives it", 5, 5)
    result["drivers"] = _drivers(model, unseen, yu, task, seed)
    settings = {"target": target, "features": features, "task": task, "algorithm": algorithm, "time_column": time_column, "train_on": train_on, "seed": seed, "horizon": horizon}
    return model, {"settings": settings, "result": result, "usual": _usual(seen), "libraries": {l: versions.version(l) for l in LIBRARIES}}


def score(model, about: dict, df: pd.DataFrame) -> np.ndarray:
    inputs = about["result"]["inputs"]
    if h := about["settings"].get("horizon"): df = df.assign(**{h["input"]: float(h["at"])})  # everyone at the age that is asked about
    if missing := [c for c in inputs if c not in df]: raise Refused(f"The saved data has no column {', '.join(missing)}, which the model uses.")
    return _guess(model, _inputs(df, inputs), about["settings"]["task"])


def explain(model, about: dict, row: dict) -> dict:
    """One case: its prediction, how each input moved it compared with a typical row, and which values are new to the model."""
    usual, task, h = about["usual"], about["settings"]["task"], about["settings"].get("horizon"); case, new = {}, []
    if h: usual = {**usual, h["input"]: {"usual": h["at"], "low": h["at"], "high": h["at"]}}; row = {**row, h["input"]: h["at"]}
    if missing := [c for c in usual if row.get(c) is None]: raise Refused(f"Give a value for {', '.join(missing)}.")
    for c, u in usual.items():
        if "low" in u:
            try: case[c] = float(row[c])
            except (TypeError, ValueError): raise Refused(f"{c} has to be a number.") from None
            if not np.isfinite(case[c]): raise Refused(f"{c} has to be a number.")
            if not u["low"] <= case[c] <= u["high"]: new.append(c)
        else:
            case[c] = str(row[c])
            if case[c] not in u["seen"]: new.append(c)
    # The case itself, then the case with one input at a time put back to the typical value.
    rows = pd.DataFrame([case, *({**case, c: usual[c]["usual"]} for c in usual)]); p = _guess(model, rows, task)
    reasons = [{"input": c, "effect": float(p[0] - v), "usual": usual[c]["usual"]} for c, v in zip(usual, p[1:])]
    return {"prediction": float(p[0]), "typical": float(_guess(model, pd.DataFrame([{c: u["usual"] for c, u in usual.items()}]), task)[0]),
            "reasons": sorted((r for r in reasons if r["effect"]), key=lambda r: -abs(r["effect"]))[:5], "outside_training": new}
