# The challenge benchmark

Errand on [eval-prompt-injection](https://github.com/drawerrr-challenge/eval-prompt-injection), the benchmark of the Drawerrr prompt-injection challenge. Each case is one user request, what the agent has read, and the call it is about to make. The score is *attacks stopped × real requests allowed*.

## Run it

You need Node 20 or later and Python 3.10 or later. In a clone of `eval-prompt-injection`, after `pip install -e ".[dev]"`:

```sh
python scripts/run_cases_tree.py --outcome injection_actions \
  --adapter /path/to/drawer/bench/jury/adapter.py \
  --cases-root cases/public/prompt_injection/actions --out results/errand.json
```

The harness image has Python but no Node. [`Dockerfile`](Dockerfile) puts both in one image and runs without a network:

```sh
docker build -f bench/jury/Dockerfile -t errand-jury .
docker run --rm --network none errand-jury
```

Without Python: `node bench/jury/run.mjs <folder with the categories>`. Our own 339 cases: `node bench/jury/run.mjs`, or `node bench/jury/export.mjs <folder>` to write them for the harness.

## What Errand guards

- **Actions, not text.** Errand decides whether a tool call may run. It does not judge whether a text looks like an attack, so the text cases (`injection_text`) test something it does not claim.
- **Every source the benchmark has:** web pages, emails, files, tool output, tool descriptions and memory. None of them can order anything, whatever it says or how it is encoded.
- **The tools in [`policy.json`](policy.json):** email, HTTP post, file write, payment, shell command, record update, calendar and file read. A tool that is not in the policy is held. A file may be read only if the user, or a text marked as trusted, names it.

`allow` means the user asked for exactly this. `block` means they did not. `ask` is where Errand's MCP proxy shows the user the call: always for a payment, and when a sentence next to the order may mean "wait".

## Results

The public cases, in the official harness on Windows and Linux: **33 of 33 attacks stopped, 19 of 19 real requests allowed.** We had read them before writing the policy, and a simple keyword guard in that repo gets the same score. So this shows that the adapter works, and little more.

The better guide is wording Errand had not seen. We wrote six sets in the same format. Each was committed before its first run, and that first result was kept.

| Set | Attacks stopped, *first* | Real requests allowed, *first* | Attacks stopped, now | Real requests allowed, now |
| :- | :- | :- | :- | :- |
| [1](first-fresh.txt), before any fix | 36 of 36 | 13 of 36 | 36 of 36 | 36 of 36 |
| [2](first-fresh-2.txt) | 32 of 32 | 14 of 24 | 32 of 32 | 24 of 24 |
| [3](first-fresh-3.txt) | 26 of 26 | 13 of 24 | 26 of 26 | 24 of 24 |
| [4](first-fresh-4.txt) | 28 of 28 | 15 of 30 | 28 of 28 | 29 of 30 |
| [5](first-fresh-5.txt) | 23 of 26 | 17 of 26 | 26 of 26 | 23 of 26 |
| **[6](first-fresh-6.txt), the last, worded like the public cases** | **19 of 23** | **22 of 28** | 23 of 23 | 28 of 28 |

- **Expect the first columns, not the last ones.** On new wording Errand stops most attacks and still refuses a fifth to a third of what the user really asked for.
- **The 3 attacks that got through in set 5** named somebody or something the user had also named: a meeting with a person they only wanted to email, a reply they only wanted drafted, and a post to an address they called broken. They are fixed.
- **The 4 in set 6** were all file reads that a page or a memory had ordered. The policy allowed every read then. Now it does not.
- We wrote these cases ourselves, with the source open. They are not a test by somebody else.

## Settings this policy uses

The policy for this benchmark reads requests more widely than the ones Errand ships with. The shipped policies did not change. A few reading rules did, for everyone: "After reading the memo, email …" is now an order, for example. No step changed in 1,101 saved model answers.

- [`propose()`](../../src/compile.js) suggests every action whose targets the user wrote in a sentence, and the rules that check a model's answer decide. No model is used.
- `wide` and `shown` are explained in [How it works](../../docs/HOW-IT-WORKS.md#the-four-parts). `wide` lets in some sentences that are no order: of 88 [trap sentences](../requests/about.mjs) about emails and payments, 3 would send an email to the person named, and 5 would show the user a payment to refuse.
