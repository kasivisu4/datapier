# M1 findings: a browser tab, a local ML runner, and data by reference

Issue [#34](https://github.com/kasivisu4/datapier/issues/34). Measured on 2026-12-21, on one Mac, in headless Chrome 159, with Python `mcp` 2.4.0. The code was throwaway and is not in the repository. The decision is in [ADR 0003](./adr/0003-predictions-train-in-a-local-ml-runner.md).

## Answer

It works. The real DataPier tab wrote a snapshot to a local Python server, asked it over MCP to train with only a reference, and joined the scores back to every row.

## Speed

| Step | 57,282 rows | 1,031,076 rows |
| --- | --- | --- |
| Tab writes the columns as CSV | 0.05 s | 0.15 s |
| Upload, and save as Parquet | 0.02 s | 0.15 s |
| Logistic regression, start to finish | 1.8 s | 2.2 s |
| XGBoost, start to finish | 2.0 s | 3.0 s |
| Load the scores into DuckDB | 0.01 s | 0.05 s |

- The larger set is the sample repeated 18 times, so only its times mean anything, not its accuracy.
- Most of the 2 seconds is Python starting a new process for the job. The very first job on this machine took 10 seconds.
- These runs used the multi-threaded engine. The published site uses the single-threaded one, which was not timed.

## Data by reference

- 69 MCP calls in the run, none over 1 KB in both directions together, and none with a loan ID in it. The reference is `{ kind, id, hash }`.
- `train_model` answers in about 10 ms with a job id, so the relay's 60-second limit doesn't matter.
- Cancelling stops the job's process. A reference with the wrong hash is refused.
- Scores have to be joined **by row**. Joining on `loan_id` gives 57,296 rows instead of 57,282, because the sample has 7 loans twice.

## Reaching the runner from a browser

| From | Result |
| --- | --- |
| DataPier on `localhost` | Works |
| The published https site, permission granted | Works |
| The published https site, nobody to answer the prompt | Refused: Chrome needs permission to reach this computer |

The https cases sent two rows, enough to show it can connect. A headless browser can't show the prompt itself, so its wording was not seen. **Not tested:** Safari (it needs a setting changed first) and Firefox (not installed).

The runner refuses a missing or foreign `Origin`, a foreign `Host`, a missing pairing code, and an id that isn't one of its own.

## What the model test showed

1. **Leaking columns are as bad as feared.** Adding `days_past_due` gives a perfect score (AUC 1.0), because it defines a default.
2. **Holding out the newest loans isn't enough.** Older loans have had longer to default, so predictions for newer ones came out twice too high. Giving the model the loan's age fixes it here. A random split hides the problem completely. One caution: in a single file, a loan's age and its issue date say the same thing, so this assumes newer loans are as good as older ones. One file can't show whether that is true.

| Tested on the newest loans, all at least a year old | AUC | Predicted | Actual |
| --- | --- | --- | --- |
| Logistic regression | 0.667 | 9.50% | 4.70% |
| Logistic regression, with loan age | 0.668 | 4.97% | 4.70% |
| XGBoost | 0.657 | 9.44% | 4.70% |
| XGBoost, with loan age | 0.602 | 3.99% | 4.70% |

3. **On the sample, a model barely beats the grade alone:** 0.667 against 0.653. The sample is made up from simple rules, so M7 needs real loans.
4. **Logistic regression is the better default here,** and the easier one to explain.

## What this changes in the tasks

- **M2:** the MCP library hides ordinary error messages ("Error executing tool train_model"), so the runner must return its own plain errors.
- **M3:** the published site needs a step that explains the browser's permission prompt before it appears, and what to do after a refusal.
- **M4:** the lending pack must say which column gives a loan's age, and the model must use it. The what-if form then asks "after how many months?".
- **M4:** show predicted against actual on the held-out rows, not only AUC. AUC did not notice predictions that were twice too high.
