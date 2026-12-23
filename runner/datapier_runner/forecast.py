"""Predicting a measure over time, or by age. Pure: arrays in, plain numbers out."""
from __future__ import annotations

import logging, os, sys, tempfile, threading

import numpy as np

from .store import Refused

BAND = 0.8


def _last(y, h, season):
    return np.repeat(y[-1], h)

def _trend(y, h, season):
    t = np.arange(len(y)); slope, start = np.polyfit(t, y, 1)
    return start + slope * np.arange(len(y), len(y) + h)

def _same_season(y, h, season):
    return np.array([y[len(y) - season + i % season] for i in range(h)])

def _trend_and_season(y, h, season):
    t = np.arange(len(y)); fit = lambda v: np.polyfit(t, v, 1)
    shape = np.zeros(season)
    for _ in range(3):  # trend and season take turns, so neither soaks up the other
        slope, start = fit(y - shape[t % season]); left = y - (start + slope * t)
        shape = np.array([left[t % season == s].mean() for s in range(season)]); shape -= shape.mean()
    ahead = np.arange(len(y), len(y) + h)
    return start + slope * ahead + shape[ahead % season]

METHODS = {"last value": _last, "straight trend": _trend, "same season last time": _same_season, "trend and season": _trend_and_season}

# Models it trains here, on this series alone. Its pretrained ones would have to be downloaded.
AUTOGLUON = ("Naive", "SeasonalNaive", "AutoETS", "DynamicOptimizedTheta", "AutoARIMA")
_one_at_a_time = threading.Lock()

def autogluon(y, h, season):
    """AutoGluon's best model or blend for the next h values: middle, low and high."""
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    import pandas as pd
    from autogluon.timeseries import TimeSeriesDataFrame, TimeSeriesPredictor
    logging.getLogger("autogluon").setLevel(logging.CRITICAL)
    tail = (1 - BAND) / 2
    # The dates only say that the values are evenly spaced; the season is given to each model.
    data = TimeSeriesDataFrame.from_data_frame(pd.DataFrame({"item_id": "y", "timestamp": pd.date_range("2000-01-01", periods=len(y), freq="MS"), "target": y}))
    with _one_at_a_time, tempfile.TemporaryDirectory(prefix="datapier-autogluon-") as path:
        model = TimeSeriesPredictor(prediction_length=h, freq="MS", eval_metric="MAE", quantile_levels=[tail, 1 - tail], path=path, verbosity=0)
        model.fit(data, hyperparameters={m: {"n_jobs": 1, "seasonal_period": season} for m in AUTOGLUON}, num_val_windows=2 if len(y) >= 3 * h + 12 else 1, random_seed=7)
        out = model.predict(data)
    return out["mean"].to_numpy(), out.iloc[:, 1].to_numpy(), out.iloc[:, -1].to_numpy()


def forecast_series(values, periods, season=1, lower=None, upper=None):
    """Continue an evenly spaced series. Every method, AutoGluon too, is first tried on the past, and the best one there is used."""
    y = np.asarray(values, float); n = len(y)
    if not np.isfinite(y).all(): raise Refused("Some periods have no value, so the series can't be continued.")
    if n < 12: raise Refused(f"There are only {n} complete periods. A forecast needs at least 12.")
    if periods < 1 or periods > n // 3: raise Refused(f"With {n} complete periods, at most {n // 3} can be forecast.")
    clip = lambda v: np.clip(v, -np.inf if lower is None else lower, np.inf if upper is None else upper)
    names = ["last value", "straight trend"]
    if season > 1 and n >= 2 * season + 4: names.append("same season last time")
    if season > 1 and n >= 3 * season: names.append("trend and season")
    # Seasonal methods need whole seasons to learn from, so every method starts being tested where all of them can.
    first = max(n // 2, 2 * season if len(names) > 2 else 6)
    misses = {m: [np.abs(clip(METHODS[m](y[:o], min(periods, n - o), season)) - y[o:o + periods]) for o in range(first, n)] for m in names}
    score = {m: float(np.mean(np.concatenate(e))) for m, e in misses.items()}
    best = min(names, key=score.get)
    # Anything fancier has to earn it: a near tie goes to repeating the last value.
    if score[best] > 0.95 * score["last value"]: best = "last value"
    centre = clip(METHODS[best](y, periods, season))
    pooled = np.concatenate(misses[best]); wide = 0.0; rows = []
    for h in range(periods):
        at = np.array([e[h] for e in misses[best] if len(e) > h])
        wide = max(wide, float(np.quantile(at if len(at) >= 8 else pooled, BAND)))
        rows.append({"step": h + 1, "predicted": float(centre[h]), "low": float(clip(centre[h] - wide)), "high": float(clip(centre[h] + wide))})
    test = {"tried_on": n - first, "typical_miss": score[best], "typical_miss_of_last_value": score["last value"]}

    # AutoGluon has to earn it too. It takes a moment for each try, so it gets eight, spread over the same past.
    if n < 24: return {"method": best, "rows": rows, "test": test, "autogluon": "too short", "band": BAND}
    # It needs one value more than twice what it predicts.
    starts = sorted({int(o) for o in np.linspace(max(first, 16, 2 * periods + 1), n - 1, 8)})
    try:
        tries = np.concatenate([np.abs(clip(autogluon(y[:o], min(periods, n - o), season)[0]) - y[o:o + periods]) for o in starts])
        same = lambda m: float(np.mean(np.concatenate([misses[m][o - first] for o in starts])))
        test = {"tried_on": len(starts), "typical_miss": same(best), "typical_miss_of_last_value": same("last value"), "typical_miss_of_autogluon": float(tries.mean())}
        if test["typical_miss_of_autogluon"] < 0.95 * test["typical_miss"]:
            test = {**test, "typical_miss": test["typical_miss_of_autogluon"], "typical_miss_of_simple": test["typical_miss"], "simple": best}
            c, lo, hi = (clip(v) for v in autogluon(y, periods, season))
            rows = [{"step": i + 1, "predicted": float(c[i]), "low": float(min(lo[i], c[i])), "high": float(max(hi[i], c[i]))} for i in range(periods)]
            best = "AutoGluon"
        state = "ran"
    except Exception as e:  # its own errors are of no use to the person, and the simple methods still stand
        print(f"AutoGluon could not run: {e!r}", file=sys.stderr, flush=True); state = "failed"
    return {"method": best, "rows": rows, "test": test, "autogluon": state, "band": BAND}


def rate_by_age(age, base, hits, ages):
    """
    The share something has happened to, by age, from groups seen once at different ages: young groups are low only
    because little time has passed. Fits 1 - exp(-h * (age - wait) ^ shape) to all groups together.
    One look can't tell age from a change between groups, so it assumes that new groups behave like past ones.
    """
    age, base, hits = (np.asarray(v, float) for v in (age, base, hits))
    keep = (age > 0) & (base > 0) & np.isfinite(hits)
    age, base, hits = age[keep], base[keep], hits[keep]
    if len(age) < 12: raise Refused(f"There are only {len(age)} groups old enough to learn from. This needs at least 12.")
    if hits.sum() <= 0: raise Refused("It hasn't happened to any row yet, so there is nothing to learn from.")
    oldest = float(age.max())
    wait, shape, end = (g.ravel() for g in np.meshgrid(np.linspace(0, 6, 13), np.linspace(0.6, 1.8, 13), np.geomspace(1e-4, 0.98, 240), indexing="ij"))
    speed = -np.log1p(-end) / np.maximum(oldest - wait, 1e-9) ** shape
    curve = lambda a, i=slice(None): 1 - np.exp(-speed[i, None] * np.maximum(np.asarray(a, float)[None, :] - wait[i, None], 0) ** shape[i, None])
    p = np.clip(curve(age), 1e-6, 1 - 1e-6); share = np.clip(hits / base, 0, 1); w = base / base.mean()
    cost = -(share * np.log(p) + (1 - share) * np.log(1 - p)) * w  # one column for each group
    total = cost.sum(1); best = int(total.argmin())
    inside = [float(a) for a in ages if a <= oldest]
    if not inside: raise Refused(f"The oldest group is {oldest:.0f} months old, younger than every age asked for.")
    # Resample whole groups: how much would the answer move with other groups?
    draws = np.random.default_rng(7).multinomial(len(age), np.full(len(age), 1 / len(age)), 200)
    picks = (cost @ draws.T).argmin(0)
    low, high = np.quantile(curve(inside, picks), [(1 - BAND) / 2, (1 + BAND) / 2], axis=0)
    centre = curve(inside, np.array([best]))[0]
    # Each group, predicted by a curve that never saw it, against saying the overall share for everyone.
    unseen = (total[:, None] - cost).argmin(0)
    guess = np.array([curve([a], np.array([i]))[0, 0] for a, i in zip(age, unseen)])
    overall = (hits.sum() - hits) / (base.sum() - base)
    miss = lambda g: float(np.average(np.abs(g - share), weights=base))
    rows = []
    for a, c, lo, hi in zip(inside, centre, low, high):
        near = np.abs(age - a) <= 1.5
        rows.append({"age": a, "predicted": float(c), "low": float(min(lo, c)), "high": float(max(hi, c)), "seen": float(hits[near].sum() / base[near].sum()) if near.any() else None})
    return {"rows": rows, "oldest": oldest, "groups": len(age), "test": {"typical_miss": miss(guess), "typical_miss_of_overall_share": miss(overall)}, "band": BAND}
