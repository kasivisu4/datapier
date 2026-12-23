"""What the runner keeps on this computer: snapshots of data, scores and models, each named by an id it made itself."""
from __future__ import annotations

import hashlib, json, os, re, secrets, shutil, tempfile, time
from pathlib import Path

ID = re.compile(r"[0-9a-f]{16}")
KINDS = {"snapshots": ".parquet", "scores": ".arrow", "models": ""}
ROW = "_row"


class Refused(Exception):
    """Something the person or the caller can act on. Its text reaches them."""


def home() -> Path:
    return Path(os.environ.get("DATAPIER_RUNNER_HOME") or Path.home() / ".datapier")


def digest(path: Path) -> str:
    with path.open("rb") as f: return hashlib.file_digest(f, "sha256").hexdigest()


class Store:
    """Kept snapshots, scores and models live in the runner's own folder. The rest is gone when the runner stops."""

    def __init__(self, root: Path | None = None):
        self.root = root or home() / "runner"
        for kind in KINDS: (self.root / kind).mkdir(parents=True, exist_ok=True, mode=0o700)
        self.root.chmod(0o700)
        self.passing = Path(tempfile.mkdtemp(prefix="datapier-runner-"))

    def close(self): shutil.rmtree(self.passing, ignore_errors=True)

    def _path(self, kind: str, i: object) -> Path:
        # Only the shape of an id the runner makes, so a caller can never name a path.
        if not isinstance(i, str) or not ID.fullmatch(i): raise Refused("That is not something the runner saved.")
        kept = self.root / kind / f"{i}{KINDS[kind]}"
        return kept if kept.exists() or kind != "snapshots" else self.passing / kept.name

    def save_snapshot(self, table, keep: bool) -> dict:
        import pyarrow.parquet as pq
        i = secrets.token_hex(8); path = (self.root / "snapshots" if keep else self.passing) / f"{i}.parquet"
        pq.write_table(table, path)
        return {"kind": "local", "id": i, "hash": digest(path), "rows": table.num_rows}

    def snapshot(self, ref: dict) -> Path:
        """The file a reference names, unchanged since it was saved."""
        if ref.get("kind") != "local": raise Refused("This runner only reads data saved on this computer.")
        path = self._path("snapshots", ref.get("id"))
        if not path.exists(): raise Refused("The runner doesn't have that data any more. It has to be saved again.")
        if digest(path) != ref.get("hash"): raise Refused("The saved data has changed since DataPier saved it.")
        return path

    def columns(self, ref: dict, names: list[str]) -> dict[str, list]:
        import pyarrow.parquet as pq
        path = self.snapshot(ref); there = pq.read_schema(path).names
        if missing := [n for n in names if n not in there]: raise Refused(f"The saved data has no column {', '.join(missing)}.")
        return {n: [float("nan") if v is None else v for v in c] for n, c in pq.read_table(path, columns=names).to_pydict().items()}

    def scores(self, i: object) -> Path:
        path = self._path("scores", i)
        if not path.exists(): raise Refused("The runner doesn't have those predictions any more.")
        return path

    def save_model(self, pipeline, about: dict) -> str:
        import joblib
        i = secrets.token_hex(8); making = Path(tempfile.mkdtemp(dir=self.root / "models", prefix="."))
        joblib.dump(pipeline, making / "model.joblib")
        (making / "about.json").write_text(json.dumps({**about, "model_id": i, "made": time.time(), "file_hash": digest(making / "model.joblib")}))
        making.rename(self.root / "models" / i)  # all of it or none
        return i

    def about(self, i: object) -> dict:
        path = self._path("models", i) / "about.json"
        if not path.exists(): raise Refused("The runner doesn't have that model any more. Train it again.")
        return json.loads(path.read_text())

    def model(self, i: object):
        """Loading a model runs code from its file, so only one the runner wrote, and unchanged, is opened."""
        import joblib
        about = self.about(i); path = self._path("models", i) / "model.joblib"
        if not path.exists() or digest(path) != about["file_hash"]: raise Refused("That model's file has changed since the runner made it, so it won't be opened.")
        return joblib.load(path), about

    def models(self) -> list[dict]:
        found = [self.about(p.name) for p in (self.root / "models").iterdir() if ID.fullmatch(p.name)]
        return sorted(found, key=lambda a: -a["made"])

    def listing(self) -> list[tuple[str, str, int, float]]:
        """Everything kept: kind, id, bytes and when."""
        out = []
        for kind, end in KINDS.items():
            for p in (self.root / kind).iterdir():
                i = p.name.removesuffix(end) if end else p.name
                if ID.fullmatch(i): out.append((kind, i, sum(f.stat().st_size for f in ([p] if p.is_file() else p.iterdir())), p.stat().st_mtime))
        return sorted(out, key=lambda x: x[3])

    def delete(self, i: str) -> bool:
        gone = False
        for kind in KINDS:
            p = self.root / kind / f"{i}{KINDS[kind]}"
            if ID.fullmatch(i) and p.exists(): shutil.rmtree(p) if p.is_dir() else p.unlink(); gone = True
        return gone
