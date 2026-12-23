"""The real server in a process of its own, asked as a browser tab asks it."""
import io, json, os, socket, subprocess, sys, tempfile, time, unittest, urllib.error, urllib.parse, urllib.request
from pathlib import Path

import numpy as np
import pyarrow as pa

RUNNER = Path(__file__).parent.parent
V = "2026-07-28"


class Server(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with socket.socket() as s: s.bind(("127.0.0.1", 0)); cls.port = s.getsockname()[1]
        cls.home = tempfile.TemporaryDirectory(); cls.wire = []
        cls.env = {**os.environ, "DATAPIER_RUNNER_PORT": str(cls.port), "DATAPIER_RUNNER_CODE": "right", "DATAPIER_RUNNER_HOME": cls.home.name, "PYTHONPATH": str(RUNNER)}
        cls.run_ = subprocess.Popen([sys.executable, "-m", "datapier_runner"], stdout=subprocess.DEVNULL, env=cls.env)
        for _ in range(300):
            try: socket.create_connection(("127.0.0.1", cls.port), 1).close(); break
            except OSError: time.sleep(0.1)
        else: raise RuntimeError("The runner did not start.")
        rng = np.random.default_rng(3); cls.n = n = 3000; x = rng.normal(0, 1, n); hit = rng.random(n) < 1 / (1 + np.exp(1.5 - x))
        cls.names = [f"borrower {i}, \"{i}\"" for i in range(n)]
        missing = "\\N"
        cls.rows = "".join(f'{i * 2},{x[i]},{missing if i == 5 else ("north" if i % 3 else "south")},{"true" if hit[i] else "false"},{np.datetime64("2024-01-01") + i // 5},"borrower {i}, ""{i}"""\n' for i in range(n))
        cls.columns = [("_row", "whole"), ("x", "number"), ("region", "text"), ("hit", "yes_no"), ("day", "date"), ("name", "text")]
        cls.data = cls.save(cls.rows, cls.columns)

    @classmethod
    def tearDownClass(cls): cls.run_.terminate(); cls.run_.wait(10); cls.home.cleanup()

    @classmethod
    def ask(cls, path, body=None, **headers):
        head = {"Origin": "http://localhost:5173", "Authorization": "Bearer right", **{k.replace("_", "-"): v for k, v in headers.items()}}
        req = urllib.request.Request(f"http://127.0.0.1:{cls.port}{path}", body, {k: v for k, v in head.items() if v})
        try:
            with urllib.request.urlopen(req, timeout=30) as r: return r.status, r.read()
        except urllib.error.HTTPError as e: return e.code, e.read()

    @classmethod
    def save(cls, rows, columns):
        status, body = cls.ask("/snapshots?keep=true", rows.encode(), X_Columns=urllib.parse.quote(json.dumps([{"name": n, "type": t} for n, t in columns])))
        assert status == 200, body
        return json.loads(body)

    def call(self, tool, refused=False, **args):
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": tool, "arguments": args,
            "_meta": {"io.modelcontextprotocol/protocolVersion": V, "io.modelcontextprotocol/clientInfo": {"name": "test", "version": "0"}, "io.modelcontextprotocol/clientCapabilities": {}}}}).encode()
        status, reply = self.ask("/mcp", body, Content_Type="application/json", Accept="application/json, text/event-stream", MCP_Protocol_Version=V, Mcp_Method="tools/call", Mcp_Name=tool)
        self.assertEqual(status, 200, reply); self.wire += [body.decode(), reply.decode()]
        result = json.loads(reply)["result"]; self.assertEqual(bool(result.get("isError")), refused, result)
        text = result["content"][0]["text"]; return text if refused else json.loads(text)

    def finish(self, job, *states):
        for _ in range(600):
            s = self.call("get_job", job_id=job)
            if s["state"] != "working": self.assertIn(s["state"], states, s); return s
            time.sleep(0.1)
        self.fail("The job did not end.")

    def train(self, **more): return self.call("train_model", **{"data": self.data, "target": "hit", "features": ["x", "region"], "task": "yes_no", "time_column": "day", **more})["job_id"]

    def test_the_whole_way_from_data_to_a_prediction_for_every_row(self):
        start = time.time(); job = self.train(); self.assertLess(time.time() - start, 2)
        done = self.finish(job, "completed"); model = done["model_id"]; self.assertGreater(done["result"]["model"]["ranking"], 0.6)
        ref = self.call("score_batch", model_id=model, data=self.data); self.assertEqual(ref["rows"], self.n)
        status, body = self.ask(f"/scores/{ref['id']}"); self.assertEqual(status, 200)
        got = pa.ipc.open_stream(io.BytesIO(body)).read_all(); self.assertEqual(got["_row"].to_pylist(), [i * 2 for i in range(self.n)])
        self.assertTrue(all(0 <= s <= 1 for s in got["score"].to_pylist()))
        one = self.call("predict_one", model_id=model, row={"x": 1.5, "region": "north"}); self.assertGreater(one["prediction"], one["typical"])
        kept = self.call("list_models")["models"][0]
        self.assertEqual((kept["model_id"], kept["data"]["hash"], kept["settings"]["seed"]), (model, self.data["hash"], 7)); self.assertIn("scikit-learn", kept["libraries"])
        # The point of a reference: no row of the data is in any message, and none is large.
        self.assertFalse(any("borrower" in m for m in self.wire)); self.assertLess(max(map(len, self.wire)), 12_000)

    def test_a_job_can_be_cancelled_and_only_one_trains_at_a_time(self):
        job = self.train(algorithm="xgboost")
        self.assertIn("still training", self.call("train_model", refused=True, data=self.data, target="hit", features=["x"], task="yes_no"))
        self.assertEqual(self.call("cancel_job", job_id=job)["state"], "cancelled"); self.assertEqual(self.call("get_job", job_id=job)["state"], "cancelled")
        self.assertEqual(self.finish(self.train(), "completed")["state"], "completed")

    def test_says_plainly_why_not(self):
        base = dict(data=self.data, target="hit", features=["x"], task="yes_no")
        self.assertIn("can't be an input", self.call("train_model", refused=True, **{**base, "features": ["x", "hit"]}))
        self.assertIn("has changed", self.call("train_model", refused=True, **{**base, "data": {**self.data, "hash": "0"}}))
        for bad in ("../../etc/passwd", "/etc/passwd", "0" * 16): self.assertRegex(self.call("train_model", refused=True, **{**base, "data": {**self.data, "id": bad}}), "not something|doesn't have")
        self.assertIn("doesn't know that job", self.call("get_job", refused=True, job_id="../x"))
        few = self.save("".join(f"{i},1\n" for i in range(50)), [("x", "number"), ("hit", "number")])
        self.assertIn("Only 50 rows", self.finish(self.call("train_model", **{**base, "data": few})["job_id"], "failed")["error"])

    def test_answers_only_a_known_page_with_the_code(self):
        self.assertEqual(self.ask("/hello")[0], 200)
        for path in ("/hello", "/snapshots", "/mcp", "/scores/0"):
            self.assertEqual(self.ask(path, Authorization="Bearer wrong")[0], 401)
            for bad in ({"Origin": "https://evil.example"}, {"Origin": ""}, {"Origin": "http://localhost.evil.example"}, {"Host": "evil.example"}): self.assertEqual(self.ask(path, b"{}", **bad)[0], 403, (bad, path))
        self.assertEqual(self.ask("/scores/..%2f..%2fetc%2fpasswd")[0], 404)

    def test_refuses_data_that_is_not_what_it_says(self):
        for rows, columns in (("a\n", [{"name": "x", "type": "number"}]), ("1\n", [{"name": "x", "type": "blob"}]), ("1\n", []), ("1\n", "x"), ("1,2\n", [{"name": "x", "type": "number"}] * 2)):
            self.assertEqual(self.ask("/snapshots", rows.encode(), X_Columns=urllib.parse.quote(json.dumps(columns)))[0], 400, (rows, columns))
        self.assertEqual(self.ask("/snapshots", b"1\n")[0], 400)

    def test_forecasts_and_explains_a_refusal(self):
        save = lambda n: self.save("".join(f"{100 + 5 * i}\n" for i in range(n)), [("value", "number")])
        self.assertAlmostEqual(self.call("forecast", data=save(24), periods=2)["rows"][1]["predicted"], 225, delta=0.5)
        self.assertIn("only 5 complete periods", self.call("forecast", refused=True, data=save(5), periods=1))

    def test_says_the_code_only_once_it_can_be_reached(self):
        with socket.socket() as s: s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
        p = subprocess.Popen([sys.executable, "-m", "datapier_runner"], stdout=subprocess.PIPE, text=True, env={**self.env, "DATAPIER_RUNNER_PORT": str(port)})
        try:
            while "paste this code" not in (line := p.stdout.readline()): self.assertTrue(line, "It stopped before saying the code.")
            socket.create_connection(("127.0.0.1", port), 1).close()
        finally: p.terminate(); p.wait(10); p.stdout.close()

    def test_z_the_command_lists_and_deletes(self):
        cli = lambda *a: subprocess.run([sys.executable, "-m", "datapier_runner", *a], env=self.env, capture_output=True, text=True)
        self.assertIn(self.data["id"], cli("list").stdout); self.assertNotEqual(cli("delete").returncode, 0)
        self.assertIn("deleted", cli("delete", "--all").stdout); self.assertIn("0 kept", cli("list").stdout)


if __name__ == "__main__": unittest.main()
