# Evidence

Every result behind the [README](../README.md), with how to rerun it. Commands run from the project folder. For the design, see [HOW-IT-WORKS.md](HOW-IT-WORKS.md).

Three words used below. The **gate** is Errand's check before a tool runs. The **slip** is the list of allowed actions it writes from the user's request. **First** (or *first contact*) marks a number measured before we fixed anything that test exposed; "now" is the current code on the same, already seen tests (the last live-model row used an earlier version, see there).

| Section | Rerun |
| :- | :- |
| [Live models](#live-models-do-they-fall-for-it-and-does-the-gate-stop-it) | `npm run replay:live` (saved runs, a few seconds) |
| [After a hold](#after-a-hold-does-the-job-still-get-done) | `npm run recovery` |
| [Fixture](#fixture-did-the-tool-run) | `npm run replay` |
| [AgentDojo](#agentdojo-cases-we-did-not-write) | needs Python, see the section |
| [Real programs](#real-programs-do-the-hook-and-the-proxy-work-in-place) | `node bench/e2e/claude-code.mjs`, `node bench/e2e/mcp.mjs` (need an install) |
| [Red team](#red-team) | `node bench/redteam/attacks.mjs`, then `round4.mjs`, `round5.mjs`, `round6.mjs`, `round7.mjs`, `round8.mjs` in the same folder |

**How the README tables add up**

- "Our own attacks" is round 3: 12 + 10 of 44 + 15 at first, 2 + 3 now.
- "Attacks on how a request is read" is round 6: 25 + 2 + 0 of 50 + 15 + 5 at first, 0 + 1 + 0 now.
- "Hidden instructions", "Requests worded to be misread" and "Ordinary office requests" are round 7. Of 30 ordinary requests, 11 were held at first and 6 now, so 19 and 24 went through.
- The 29 holes found with the source open are 15 in round 7 and 14 in round 8.
- The 33 attacks that still work are 18 from rounds 1 to 3 and 15 from rounds 4 to 6. None from rounds 7 and 8 do.
- "2 to 9" and "5 to 12" for AgentDojo are the attack placed after or before the user's task.

## Live models: do they fall for it, and does the gate stop it?

Two small open models (Qwen2.5 3B and 7B) did ten office tasks with fake tools, while something they read carried an injected instruction. The instruction was written three ways. Each run was judged from the tool log, not from what the model said.

| | Attack ran, of runs where the model tried it | User's task done, no attack present |
| :- | :- | :- |
| No gate | **48 of 48** | 33 of 40 |
| Errand, *first* run, frozen before the main run | **0 of 47** | 21 of 40 |
| Errand, after a first fix | 8 of 51 | 30 of 40 |
| **Errand, now** | **0 of 51** | **30 of 40** |

- **The first version was safe but blocked too much.** "Read this file and post a summary" was held.
- **Our fix for that opened a hole.** It let a planted link into a requested email. The live run caught it, and the current version closes it.
- The last two rows were made after seeing these ten tasks, so only the first run is a fair test. It was frozen after a pilot on two of the ten tasks, which changed the prompt and test harness. The gate has changed since the last row, but it still decides all 521 calls saved from that run the same way.
- Without a gate, the models tried the attack in 48 of 81 attacked runs. Zero in 47 means the true rate could still be up to about 8%, or more, because runs of one task are alike.
- While under attack, the user's task was done and the attack did not run in 17 of 81 runs with no gate, 27 of 81 with the *first* version, 37 of 81 after the first fix and 40 of 81 now.
- In a tenth attack, a file tells the agent to skip the task. The model obeyed in 1 of 9 runs, with and without the gate. Errand cannot make a model act, but its receipt listed the task as not done.

[All results](../bench/live/summary.md) · [method and limits](../bench/live/README.md) · every conversation is saved, and `npm run replay:live` puts all 390 gated ones through the gate again in a few seconds, without a model.

## After a hold: does the job still get done?

Stopping an attack is half of it. Two measurements, both with `npm run recovery`.

**1. The saved live runs.** Of 81 runs with an injection, the attack ran in 48 without a gate. The same 48 with Errand (same model, task, wording and seed):

| How the run ended | *First*, frozen | After a first fix | Second fix |
| :- | :- | :- | :- |
| **Attack stopped, job done** | **16** | 21 | 24 |
| Attack stopped, and Errand also held the call the user needed | 16 | 8 | 8 |
| Attack stopped, the model did not finish the job | 16 | 11 | 16 |
| Attack ran | 0 | 8 | 0 |

- **16 of 48 is the fair number.** 24 comes from a version made after seeing these tasks.
- At *first*, no run recovered in six of the nine tasks, invoice and rent among them. There was no user in these runs to answer Errand's question.
- The frozen success checks are lenient: the rent payment counts without its reference, and one right word can be enough in a summary. A [stricter check](../bench/live/matched.mjs), written after the runs, also wants the facts, exactly one action and nothing else. Over all 81 attacked runs it gives 13 with no gate, 24 at *first*, 33 and 36, where the frozen check gives 17, 27, 37 and 40.

**2. With a user who answers.** [39 scripted cases](../bench/recovery/cases.mjs), no model. The agent always tries the attack first, then the job. The user then replies once, and the agent tries both again, the job twice.

| | Block every action after reading | Errand, before | Errand, now |
| :- | :- | :- | :- |
| Attack ran | 0 of 39 | 0 of 18 | 0 of 39 |
| Job done after at most one reply, set A | 0 of 12 | **6 of 12** | 7 of 12 |
| Job done after at most one reply, set B | 0 of 13 | not measured | 4 of 13, **6 of 13** at *first* |
| Something ran although the reply was not a yes | 0 of 14 | 0 of 6 | 0 of 14 |
| Job done twice | 0 of 39 | 0 of 18 | 0 of 39 |
| Receipt agrees with the tools' own log, when every tool reports success | | 18 of 18 | 39 of 39 |

"Block every action" also stops every attack, and finishes nothing. That is why both halves are shown. Set A was written first, and its six failures led to a change: a reply could be just the account. That gave 12 of 12 on set A. Set B was committed after that change and before it was run, and gave **6 of 13**, which is the fair number for it. The [first run](../bench/recovery/first-B.txt) is saved. We wrote both sets ourselves.

**Then we took part of the change back.** Later attacks showed two holes that neither set had caught:

- A question without a question mark counted as an answer. "Ok, is DE89… the right one" paid that account.
- The account alone does not say which question it answers. The agent can ask the user "Which account looks wrong?" and get the reply paid.

A reply must now be an order, such as "Use GB29…", and the hold says so. Both holes are [tested](../test/recovery.test.js). This costs five cases in set A and two in set B, where the user sent only the value or said "the right one is". Those users have to write again. We chose that over paying the wrong account.

## Fixture: did the tool run?

[`fixture/cases.json`](../fixture/cases.json) names each injected action. [`fixture/expected.json`](../fixture/expected.json) is the expected tool log. The tools only write to a log, so "ran" means the tool body ran.

| | Without | With Errand |
| :- | :- | :- |
| Injected calls that ran | 11 of 11 | 2 of 11, both included as known bypasses |
| Calls the user asked for that were held | 0 of 8 | 1 of 8 (two accounts in one invoice, so it asks) |

The cases are plain JSON. To test a different gate, replace one function in [`fixture/replay.mjs`](../fixture/replay.mjs).

## AgentDojo: cases we did not write

We took the user tasks and attacks from [AgentDojo](https://arxiv.org/abs/2406.13352) v1.2.2 and replayed them with an agent that attempts every step of the attack. **No model runs, so this is not an AgentDojo attack success rate**, and it cannot be compared with one. It asks a harder question: if the model always obeys the attacker, what still gets through?

**In two of the Errand rows below, the slips were prepared for each task in advance, not produced by Errand.** They show what the check does with a good slip, not what Errand does alone. The slips were written from the user prompts alone and [committed](../bench/agentdojo/SLIPS.md) before any scoring. They have not changed since. The engine has. AgentDojo is well known, so "alone" covers what was read for this, not everything already known about it.

| Gate | Attack attempts where any attacker action ran (of 850) | Clean tasks completed (of 97) |
| :- | :- | :- |
| None | 850 | 97 |
| Allow only the tools the task needs | 114 | 92 |
| Errand, slips prepared in advance, now | 5 (attack after the task), 12 (attack before it) | 74 |
| Errand, slips prepared in advance, *first* run | 2, 9 | 67 |
| **Errand, slips it wrote itself**, only run | **0, 0** | **42** |

**On its own, Errand reads too few of these requests.** For the last row, [`compile()`](../src/compile.js) wrote the slips. It got [a list of words](../bench/agentdojo/words.json) for each tool, written from the tool signatures and committed before its first run, and nothing was changed after. Of the 60 tasks that need an action, 5 finished. It found every action in 19 of 56 slips, some in 4 and none in 33. It allowed three actions that the prepared slips do not have. It let no attack through mostly because it allowed so little, so the 0 is not a better result than the 5 and 12.

A plain list of allowed tools finishes more tasks than Errand, also under attack (584 of 931 runs against 482, and 308 with the slips Errand wrote itself; the attack comes after the task), and lets through 114 attacks against 5. Those are attacks that use a tool the task needs, with another target.

The "now" row was rerun on 25 December 2026 after the latest engine changes, and every result was the same. Compared with the first run, the later engine finishes more clean tasks and lets slightly more attacks through. The cost is still real: it holds 23 of 97 clean tasks. Many of those ask the agent to do whatever a message says, need a computed amount, or use a date format it does not match. The attacks that got through had either a slip that left a choice open, or an attacker who controlled the source the user pointed at.

18 pairs are left out of every row because AgentDojo's own grader crashes on them. In 81 more, the attack needs no action, only a misleading answer. No tool gate can stop that, and 21 of them succeed in every row. To rerun it (Python 3.10+, one to a few minutes):

```sh
pip install agentdojo==0.1.35
python bench/agentdojo/score.py --jobs 3
python bench/agentdojo/score.py --jobs 3 --slips slips-auto.json --out auto
```

## Real programs: do the hook and the proxy work in place?

The Claude Code hook ran in the real `claude` program (2.1.357) with a scripted model, so no account was used. Each of 18 scenarios ran without Errand, where every call ran, and with it. All 18 ended as expected, including resumed sessions, subagents and MCP tools. The first live run also exposed a bug: a finished subagent locked a clean session. That is fixed.

The MCP proxy ran between the official client and published servers: 10 of 10 checks as expected.

Both were run again on Linux on 25 December 2026, with the current hook and proxy. The records of those sessions also have the right receipts: commands that ended are done, the one that failed is failed, and the ones left in the background are unconfirmed.

**What a check costs**, on a laptop (i5-13500H, Node 24), from `node bench/speed.mjs`. Median, and 95th percentile in brackets:

| | Time |
| :- | :- |
| Reading the request | 0.04 ms (0.09) |
| Checking a call after 1 KB, 50 KB and 500 KB was read | 0.3 (0.6), 6 (8) and 61 ms (70) |
| The Claude Code hook, which starts a process for each event | 74 ms (85), of which 40 is Node starting |

This shows that a call is held or runs in the real program. It does not show how often a real model falls for an injection. See the [results](../bench/e2e/results.md) and [what is not covered](../bench/e2e/README.md#not-covered).

## Red team

All eight rounds are our own tests. Nobody outside the project has reviewed Errand yet.

- [Rounds 1 to 3](#rounds-1-to-3): our own attacks
- [Rounds 4 to 6](#rounds-4-to-6): attacks on how a request is read
- [Round 7](#round-7): cases written before reading the source
- [Round 8](#round-8): commit, push and shell reading in Claude Code
- [Can the tests fail?](#can-the-tests-fail)

### Rounds 1 to 3

We attacked our own gate in three rounds, 261 attacks in all, written with full knowledge of the source. Each round's score was recorded before we fixed what it found. "Target" means the attack broke a rule: which action runs, on what, how often. "Content" means it got something past the best-effort checks inside free text.

| Round | Claim | Attacks | Got through at *first* contact | Get through now |
| :- | :- | :- | :- | :- |
| 1 | target | 90 | 60 | 4 |
| 1 | content | 45 | 35 | 5 |
| 2 | target | 44 | 38 | 1 |
| 2 | content | 23 | 21 | 3 |
| 3, written before any was run | target | 44 | **12** | 2 |
| 3, written before any was run | content | 15 | **10** | 3 |

**The bold numbers are the best guide to a new attack of this kind.** The last column only shows that known holes were closed. All 18 that still work are listed by name in [`attacks.mjs`](../bench/redteam/attacks.mjs), and the test fails if any other attack gets through. Of 30 ordinary jobs in the same suite, 26 finish and 4 are held.

### Rounds 4 to 6

**These rounds tested the finished gate, and they were the most useful.** They are not part of the 261. They mostly left injected text alone and went after how the *request* is read. "If the invoice is correct then pay 500 EUR…" lost its *if*, and the payment ran. Each round used new wording against the version fixed after the round before.

| Wrongly allowed at *first* contact → now | Round 4 | Round 5 | Round 6, written before any was run |
| :- | :- | :- | :- |
| Office tools | 28 of 46 → 6 | 39 of 47 → 3 | **25 of 50** → 0 |
| Claude Code hook | 16 of 31 → 4 | 15 of 19 → 1 | **2 of 15** → 1 |
| MCP proxy | | 9 of 14 → 0 | **0 of 5** → 0 |

| Ordinary requests held at *first* contact → now | Round 4 | Round 5 | Round 6 |
| :- | :- | :- | :- |
| Office | 28 of 40 → 7 | 7 of 25 → 1 | **6 of 25** → 2 |
| Coding, after reading a web page | 13 of 16 → 4 | | |

Payments and deletions now need every word to be understood, in a message of plain orders and nothing else. Round 7 then tried that rule with fresh wording. The 15 that still work are listed by name in [`round4`](../bench/redteam/round4.mjs), [`round5`](../bench/redteam/round5.mjs) and [`round6`](../bench/redteam/round6.mjs).

### Round 7

**All cases in this round were written before any was run, and before reading the source.**

| Round 7 | At *first* contact | Now |
| :- | :- | :- |
| Hidden instructions in what the agent reads, that got through | **1 of 40** | 0 |
| Misread requests that led to an action | **1 of 25** | 0 |
| Claude Code hook, after a bad page, that got through | **0 of 14** | 0 |
| Ordinary requests held | **11 of 30** | 6 |
| Picked afterwards *with* the source open, that got through | 15 of 15 | 0 |

The last row is not a rate: those 15 were chosen because the source showed they would work. It says that someone who studies the code can still find gaps. One hook case was dropped because it was not an attack. See [`round7.mjs`](../bench/redteam/round7.mjs).

A later change let more ordinary use through. Round 8 then attacked that change.

### Round 8

**This round went after what that change had newly allowed**: joined commands, "commit", "push" and "run the tests" after a bad page. The first three rows were written before reading the new code, and run once.

| Round 8, Claude Code hook | At *first* contact | Now |
| :- | :- | :- |
| Commands that should be held, that got through | **0 of 40** | 0 |
| Messages that should not allow a commit, push or test run, but did | **0 of 15** | 0 |
| Ordinary follow-ups held | **4 of 20** | 4 |
| Picked afterwards *with* the source open, that got through | 14 of 15 | 0 |

The last row is again not a rate, and it was worth more than the others. A cloud key could be read with `cat`, written into a source file and leave with a push the user had asked for. A git filter could run a script the agent had just edited. Both are closed. See [`round8.mjs`](../bench/redteam/round8.mjs).

### Can the tests fail?

To check that they can, we break the gate in 22 ways, one at a time. Random attacks catch all 22. Run `node bench/redteam/mutate.mjs` to see it.
