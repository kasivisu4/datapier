"""
The runner's one address: tools over MCP, and files beside it over plain HTTP.

MCP messages carry a reference to the data, never its rows: DataPier first saves a snapshot here (POST /snapshots),
tools name it by id and hash, and predictions for every row come back as a file (GET /scores/…).
"""
from __future__ import annotations

import io, json, os, re, secrets, urllib.parse

from . import __version__
from .jobs import Jobs
from .store import ROW, Refused, Store

ORIGINS = {o.strip() for o in os.environ.get("DATAPIER_ORIGINS", "https://kasivisu4.github.io").split(",")}
MAX_BYTES = 1024 ** 3
HEADERS = "authorization, content-type, x-columns, mcp-protocol-version, mcp-method, mcp-name"


def read_csv(body: bytes, columns: list[dict]):
    """A snapshot as DataPier sends it: CSV without names, \\N for a missing value, and each column's name and type."""
    import pyarrow as pa, pyarrow.csv as pc
    types = {"number": pa.float64(), "whole": pa.int64(), "text": pa.string(), "date": pa.date32(), "yes_no": pa.bool_()}
    names = [c["name"] for c in columns]
    if not names or len(set(names)) < len(names) or any(c.get("type") not in types for c in columns): raise Refused("The columns were not described properly.")
    try:
        return pc.read_csv(io.BytesIO(body), read_options=pc.ReadOptions(column_names=names), parse_options=pc.ParseOptions(newlines_in_values=True), convert_options=pc.ConvertOptions(
            column_types={c["name"]: types[c["type"]] for c in columns}, null_values=["\\N"], strings_can_be_null=True, quoted_strings_can_be_null=False))
    except pa.ArrowInvalid as e: raise Refused("The data didn't match its columns.") from e


def make_app(code: str, store: Store, jobs: Jobs):
    import numpy as np
    import pyarrow as pa
    import pyarrow.parquet as pq
    from mcp.server.mcpserver import MCPServer
    from mcp.server.mcpserver.exceptions import ToolError
    from mcp.server.transport_security import TransportSecuritySettings
    from starlette.concurrency import run_in_threadpool
    from starlette.requests import Request
    from starlette.responses import FileResponse, JSONResponse, Response
    from . import forecast as over_time, tabular

    mcp = MCPServer("datapier-runner", title="DataPier model runner", version=__version__, log_level="WARNING")

    def plainly(work):
        # The library hides the text of any other error from the caller.
        try: return work()
        except Refused as e: raise ToolError(str(e)) from e

    @mcp.tool()
    def train_model(data: dict, target: str, features: list[str], task: str, algorithm: str = "auto", time_column: str | None = None, train_on: str | None = None, seed: int = 7, horizon: dict | None = None) -> dict:
        """
        Start training a model that predicts one column from others, and answer at once with a job id.
        task: "yes_no" (a chance) or "number". algorithm: "auto" (AutoGluon trains several and mixes them), "linear" (logistic or ridge regression) or "xgboost".
        "auto" keeps the linear model unless the mix is clearly better.
        horizon: {input, at, low, high} for an outcome that builds up with age: learn from every age, predict with the age input set to `at`, and test on rows aged `low` to `high` from months it never saw.
        time_column: test on the newest rows instead of random ones. train_on: a yes/no column; only its yes rows are used.
        """
        def work():
            settings = {"target": target, "features": features, "task": task, "algorithm": algorithm, "time_column": time_column, "train_on": train_on, "seed": seed, "horizon": horizon}
            types = {f.name: str(f.type) for f in pq.read_schema(store.snapshot(data))}
            tabular.check(types, target, features, task, algorithm, time_column, train_on, horizon)
            return {"job_id": jobs.start(data, settings)}
        return plainly(work)

    @mcp.tool()
    def get_job(job_id: str) -> dict:
        """How a training job is doing: working (with its step), completed (with the model's id and test results), failed or cancelled."""
        return plainly(lambda: jobs.get(job_id))

    @mcp.tool()
    def cancel_job(job_id: str) -> dict:
        """Stop a training job."""
        return plainly(lambda: jobs.cancel(job_id))

    @mcp.tool()
    def score_batch(model_id: str, data: dict) -> dict:
        """Predict every row of a snapshot that has a _row column. Answers with a reference to a file of _row and score."""
        def work():
            path = store.snapshot(data); model, about = store.model(model_id)
            if ROW not in pq.read_schema(path).names: raise Refused("The saved data has no row numbers, so predictions couldn't be put back in place.")
            wanted = [c for c in about["result"]["inputs"] if c in pq.read_schema(path).names]
            table = pq.read_table(path, columns=[ROW, *wanted]); df = table.to_pandas(date_as_object=False)
            out = pa.table({ROW: table[ROW], "score": pa.array(np.asarray(tabular.score(model, about, df), "float64"))})
            i = secrets.token_hex(8); file = store.root / "scores" / f"{i}.arrow"; making = file.with_suffix(".new")
            with pa.OSFile(str(making), "wb") as sink, pa.ipc.new_stream(sink, out.schema) as w: w.write_table(out)
            making.rename(file)
            return {"kind": "local", "id": i, "rows": out.num_rows}
        return plainly(work)

    @mcp.tool()
    def predict_one(model_id: str, row: dict) -> dict:
        """Predict one made-up case, with what moved it most compared with a typical row, and values the model never saw."""
        return plainly(lambda: tabular.explain(*store.model(model_id), row))

    @mcp.tool()
    def list_models() -> dict:
        """The models kept on this computer, newest first."""
        return plainly(lambda: {"models": [{k: a[k] for k in ("model_id", "made", "settings", "result", "data", "runner", "libraries")} for a in store.models()]})

    @mcp.tool()
    def forecast(data: dict, periods: int, season: int = 1, lower: float | None = None, upper: float | None = None) -> dict:
        """Continue an evenly spaced series. The snapshot has one column, value, oldest first. season: periods in a full cycle, 12 for months."""
        return plainly(lambda: over_time.forecast_series(store.columns(data, ["value"])["value"], periods, season, lower, upper))

    @mcp.tool()
    def rate_by_age(data: dict, ages: list[float]) -> dict:
        """The share something has happened to at each age in months. The snapshot has a row per group: age, base, hits."""
        return plainly(lambda: over_time.rate_by_age(**store.columns(data, ["age", "base", "hits"]), ages=ages))

    @mcp.custom_route("/snapshots", methods=["POST"])
    async def snapshots(req: Request):
        body = bytearray()
        async for part in req.stream():
            body += part
            if len(body) > MAX_BYTES: return Response("That is too much data for the runner.", 413)
        try:
            columns = json.loads(urllib.parse.unquote(req.headers.get("x-columns", "")))
            save = lambda: store.save_snapshot(read_csv(bytes(body), columns), keep=req.query_params.get("keep") == "true")
            return JSONResponse(await run_in_threadpool(save))
        except (Refused, ValueError, TypeError, AttributeError) as e: return Response(str(e) if isinstance(e, Refused) else "The columns were not described properly.", 400)

    @mcp.custom_route("/scores/{id}", methods=["GET"])
    async def scores(req: Request):
        try: return FileResponse(store.scores(req.path_params["id"]), media_type="application/vnd.apache.arrow.stream")
        except Refused as e: return Response(str(e), 404)

    @mcp.custom_route("/hello", methods=["GET"])
    async def hello(_: Request): return JSONResponse({"name": "datapier-runner", "version": __version__, "folder": str(store.root), "kept": len(store.listing())})

    # Origin, Host and the code are checked below, for every address and not only MCP's.
    inner = mcp.streamable_http_app(json_response=True, stateless_http=True, transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False))

    async def app(scope, receive, send):
        if scope["type"] != "http": return await inner(scope, receive, send)
        head = {k.decode().lower(): v.decode("latin-1") for k, v in scope["headers"]}
        origin = head.get("origin", "")
        here = re.fullmatch(r"(localhost|127\.0\.0\.1):\d+", head.get("host", ""))
        known = origin in ORIGINS or re.fullmatch(r"http://(localhost|127\.0\.0\.1)(:\d+)?", origin)
        if not here or not known: return await Response(status_code=403)(scope, receive, send)
        cors = {"access-control-allow-origin": origin, "vary": "Origin"}
        if scope["method"] == "OPTIONS":
            return await Response(status_code=204, headers={**cors, "access-control-allow-methods": "GET, POST", "access-control-allow-private-network": "true", "access-control-allow-headers": HEADERS})(scope, receive, send)
        if not secrets.compare_digest(head.get("authorization", "").encode(), f"Bearer {code}".encode()):
            return await Response("wrong code", 401, headers=cors)(scope, receive, send)

        async def reply(m):
            if m["type"] == "http.response.start": m = {**m, "headers": [*m["headers"], *((k.encode(), v.encode()) for k, v in cors.items())]}
            await send(m)
        await inner(scope, receive, reply)
    return app
