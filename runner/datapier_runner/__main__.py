"""datapier-runner: start it, or list and delete what it kept."""
from __future__ import annotations

import argparse, os, secrets, time

from .store import Store, home

PORT = int(os.environ.get("DATAPIER_RUNNER_PORT", 4531))


def pairing_code() -> str:
    """Kept between starts, readable by this user alone, so a restart doesn't need a new paste."""
    if os.environ.get("DATAPIER_RUNNER_CODE"): return os.environ["DATAPIER_RUNNER_CODE"]
    path = home() / "runner-code"
    if path.exists() and (code := path.read_text().strip()): return code
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    code = secrets.token_urlsafe(18)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f: f.write(code)
    return code


def serve(store: Store):
    print("Starting the model runner, a few seconds…", flush=True)
    import numpy as np, uvicorn
    from .forecast import autogluon
    from .jobs import Jobs
    from .server import make_app
    code, jobs = pairing_code(), Jobs(store)
    app = make_app(code, store, jobs)
    # AutoGluon's first run loads and compiles for seconds, so that happens now and not in someone's first question.
    # Never beside the server: two threads that load libraries at once can wait for each other for ever.
    try: autogluon(np.arange(30.0) + np.arange(30) % 3, 3, 12)
    except Exception as e: print(f"AutoGluon doesn't work here, so forecasts use simpler methods: {e}", flush=True)

    class Server(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets)
            # Said only now: whoever has the code can connect.
            if self.started:
                print(f"DataPier model runner on port {PORT}. In DataPier's menu, under Predictions, paste this code:\n\n  {code}\n\n"
                      f"Training data and models are kept in {store.root}\nTo see or delete them, add list or delete to the command. Ctrl+C stops the runner.", flush=True)
    try: Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="warning")).run()
    except KeyboardInterrupt: pass
    finally: jobs.close()


def main():
    parser = argparse.ArgumentParser(prog="datapier-runner", description="Trains and predicts for DataPier, on this computer.")
    commands = parser.add_subparsers(dest="command")
    commands.add_parser("list", help="what is kept on this computer")
    delete = commands.add_parser("delete", help="delete saved data, predictions and models")
    delete.add_argument("ids", nargs="*", metavar="id"); delete.add_argument("--all", action="store_true", help="everything the runner kept")
    args = parser.parse_args(); store = Store()
    try:
        if args.command is None: return serve(store)
        kept = store.listing()
        if args.command == "list":
            for kind, i, size, when in kept: print(f"{i}  {kind:9}  {size / 1e6:8.1f} MB  {time.strftime('%Y-%m-%d %H:%M', time.localtime(when))}")
            print(f"{len(kept)} kept in {store.root}")
            return
        if bool(args.ids) == args.all: parser.error("give the ids to delete, or --all")
        for i in [k[1] for k in kept] if args.all else args.ids: print(f"{i}  {'deleted' if store.delete(i) else 'not found'}")
    finally: store.close()


if __name__ == "__main__": main()
