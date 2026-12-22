# DataPier's model runner

A small MCP server on your own computer. It trains models, tests them and predicts, for DataPier. It knows nothing about dashboards or what your data is about.

```bash
uv run --project runner datapier-runner
```

It prints a code to paste into DataPier's menu, under **Predictions**. The first start downloads about 1.3 GB, mostly AutoGluon.

## What it can do

| Tool | What it does |
| --- | --- |
| `train_model` | Starts training and answers at once with a job id |
| `get_job`, `cancel_job` | Progress, the result or a plain error; stop it |
| `score_batch` | Predicts every row, and answers with a reference to the file |
| `predict_one` | One made-up case, with what moved it most |
| `list_models` | The models kept here |
| `forecast`, `rate_by_age` | Predicts a measure over time, or by age |

By default (`auto`), AutoGluon trains several models and mixes them, and the mix is used only when it is clearly better than the simple model. The simple one is logistic or ridge regression (`linear`); XGBoost (`xgboost`) can be asked for too. Each is tested on rows it never saw: the newest fifth when there is a date, otherwise a random fifth. For something that builds up with age, such as a default, `horizon` learns from rows of every age and is tested on whole months it never saw. The result always comes with two simple guesses to beat: the average, and the best single input alone.

## Data by reference

MCP messages never carry your rows. DataPier saves a snapshot over plain local HTTP (`POST /snapshots`) and gets `{ kind, id, hash, rows }` back. Tools take that reference, and the hash is checked each time. Predictions come back the same way (`GET /scores/{id}`). The only row ever in a message is the one you type for `predict_one`.

## Safety

- It listens on `127.0.0.1` only, checks the page's origin and the host, and needs the code.
- It never takes a file path, only ids it made itself.
- It opens only model files it wrote, unchanged.

## What it keeps

Training data, predictions and models stay in `~/.datapier/runner`, in a folder only you can open. Numbers for a forecast are gone when it stops.

```bash
uv run --project runner datapier-runner list
```

```bash
uv run --project runner datapier-runner delete --all
```

## Tests

```bash
cd runner && uv run python -m unittest discover -s tests -t .
```
