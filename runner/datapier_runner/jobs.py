"""Training runs in a process of its own: cancelling ends it, and the server keeps answering."""
from __future__ import annotations

import json, multiprocessing, secrets, sys, threading, traceback
from pathlib import Path

from .store import ID, Refused, Store


def _write(path: Path, state: dict):
    making = path.with_suffix(".new"); making.write_text(json.dumps(state)); making.rename(path)


def _train(out: str, root: str, snapshot: str, ref: dict, settings: dict):
    path = Path(out)
    try:
        import pandas as pd
        from . import __version__, tabular
        report = lambda step, n, of: _write(path, {"state": "working", "step": step, "n": n, "of": of})
        report("Reading the data", 0, 5)
        wanted = [c for c in (settings["target"], *settings["features"], settings["time_column"], settings["train_on"]) if c]
        df = pd.read_parquet(snapshot, columns=list(dict.fromkeys(wanted)))
        for c in df:  # days come back as Python dates
            if df[c].dtype == object and len(s := df[c].dropna()) and type(s.iloc[0]).__name__ == "date": df[c] = pd.to_datetime(df[c])
        model, about = tabular.train(df, **settings, report=report)
        i = Store(Path(root)).save_model(model, {**about, "data": ref, "runner": __version__})
        _write(path, {"state": "completed", "model_id": i, "result": about["result"]})
    except Refused as e: _write(path, {"state": "failed", "error": str(e)})
    except Exception:
        traceback.print_exc()  # for the person at the runner's own window; it may quote the data
        _write(path, {"state": "failed", "error": "The training stopped on an unexpected error. The runner's window says which."})


class Jobs:
    def __init__(self, store: Store):
        self.store, self.dir, self.running, self.lock = store, store.passing / "jobs", {}, threading.Lock()
        self.dir.mkdir()

    def start(self, ref: dict, settings: dict) -> str:
        path = self.store.snapshot(ref)
        with self.lock:
            if any(self.get(i)["state"] == "working" for i in self.running): raise Refused("Another model is still training. Wait for it, or cancel it.")
            i = secrets.token_hex(8)
            _write(self.dir / f"{i}.json", {"state": "working", "step": "Starting", "n": 0, "of": 5})
            p = multiprocessing.get_context("spawn").Process(target=_train, args=(str(self.dir / f"{i}.json"), str(self.store.root), str(path), ref, settings), daemon=True)
            p.start(); self.running[i] = p
        return i

    def get(self, i: str) -> dict:
        if not ID.fullmatch(i) or i not in self.running: raise Refused("The runner doesn't know that job. It may have been restarted since.")
        alive = self.running[i].is_alive()  # asked first: a job writes its result before it ends
        state = json.loads((self.dir / f"{i}.json").read_text())
        if state["state"] == "working" and not alive: state = {"state": "failed", "error": "The training stopped before it was done. The computer may have run out of memory."}
        return state

    def cancel(self, i: str) -> dict:
        state = self.get(i)
        if state["state"] != "working": return state
        p = self.running[i]; p.terminate(); p.join(5)
        if p.is_alive(): p.kill(); p.join(5)
        state = json.loads((self.dir / f"{i}.json").read_text())
        if state["state"] == "working": state = {"state": "cancelled"}; _write(self.dir / f"{i}.json", state)
        return state

    def close(self):
        for i in list(self.running): self.running[i].kill() if self.running[i].is_alive() else None
