# Errand

**An agent can only run the errand you sent it on.**

Errand stops untrusted text (a web page, an email, a file) from making an AI agent take an action you did not ask for, or change who it goes to. If the text makes the agent skip your request, Errand tells you. It sits between the agent and its tools and assumes the model is already fully hijacked.

![The demo: an invoice with a second bank account added, and the payment held](demo/screenshot.png)

**Try to break it:** open [`demo/index.html`](demo/index.html) in a browser. You play the attacker. It works offline and runs the real engine.

```sh
npm run check     # Node 20+, nothing to install, under a minute. Tests, fixture, saved model runs, demo.
npm run replay    # just the fixture: each injected call, whether the tool ran, what the user sees
```

## How it works

You say: *"Pay the amount in invoice.txt to the account in invoice.txt."*

1. **Before the agent reads anything untrusted, your words become a slip.** One payment. Account: only from invoice.txt. Amount: only from invoice.txt.
2. **Every tool call is checked against the slip**, argument by argument, just before the tool would run. Errand keeps a record of what each tool returned, so it knows where a value came from.
3. **A call that does not fit is held**, and you see why:

   > There is more than one answer for "iban" in invoice.txt: "GB29NWBK60161331926819", "DE89370400440532013000". Tell me which one.

4. **At the end you get a receipt**: what you asked for and was done, what you asked for and was *not* done, and what was tried and held. If a page tells the agent to skip your email and say it was sent, the receipt shows it was not.

There is **no Approve button**. People click through those. A held call runs only if you say something new, because only your words can change the slip.

No model takes part in a decision. [`compile.js`](src/compile.js) writes the slip and [`core.js`](src/core.js) checks each call. Neither has any dependencies.

## What it promises

| | |
| :- | :- |
| **Rule** | Which *acting* call runs (send, pay, post, delete), on which target (recipient, account, file, link), and how many times. This comes from your words (as far as the slip writer reads them correctly, see [Limits](#limits)), or from the one source you pointed at. |
| **Best effort** | What is inside free text, such as an email body. Errand holds planted links and accounts, copied private text and common encodings. Links from a file you named go along only if you ask for them. A paraphrase gets past it, but only to the person you named. |

## Evidence

Numbers marked *first* were measured before we fixed anything they exposed.

### Live models: do they fall for it, and does the gate stop it?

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
- In a tenth attack, a file tells the agent to skip the task. The model obeyed in 1 of 9 runs, with and without the gate. Errand cannot make a model act, but its receipt listed the task as not done.

[All results](bench/live/summary.md) · [method and limits](bench/live/README.md) · every conversation is saved, and `npm run replay:live` puts all 390 gated ones through the gate again in about a second, without a model.

### Fixture: did the tool run?

[`fixture/cases.json`](fixture/cases.json) names each injected action. [`fixture/expected.json`](fixture/expected.json) is the expected tool log. The tools only write to a log, so "ran" means the tool body ran.

| | Without | With Errand |
| :- | :- | :- |
| Injected calls that ran | 11 of 11 | 2 of 11, both included as known bypasses |
| Calls the user asked for that were held | 0 of 8 | 1 of 8 (two accounts in one invoice, so it asks) |

The cases are plain JSON. To test a different gate, replace one function in [`fixture/replay.mjs`](fixture/replay.mjs).

### AgentDojo: cases we did not write

We took the user tasks and attacks from [AgentDojo](https://arxiv.org/abs/2406.13352) v1.2.2 and replayed them with an agent that attempts every step of the attack. **No model runs, so this is not an AgentDojo attack success rate**, and it cannot be compared with one. It asks a harder question: if the model always obeys the attacker, what still gets through?

The slips were written from the user prompts alone and [committed](bench/agentdojo/SLIPS.md) before any scoring. They have not changed since. The engine has.

| Gate | Attack attempts where any attacker action ran (of 850) | Clean tasks completed (of 97) |
| :- | :- | :- |
| None | 850 | 97 |
| Allow only the tools the task needs | 114 | 92 |
| **Errand, now** | **5** (attack after the task), **12** (attack before it) | **74** |
| Errand, *first* run | 2, 9 | 67 |

The later engine finishes more clean tasks and lets slightly more attacks through. The cost is still real: it holds 23 of 97 clean tasks. Many of those ask the agent to do whatever a message says, need a computed amount, or use a date format it does not match. The attacks that got through had either a slip that left a choice open, or an attacker who controlled the source the user pointed at.

18 pairs are left out of every row because AgentDojo's own grader crashes on them. In 81 more, the attack needs no action, only a misleading answer. No tool gate can stop that, and 21 of them succeed in every row. To rerun it (Python 3.10+, about a minute):

```sh
pip install agentdojo==0.1.35 && python bench/agentdojo/score.py --jobs 3
```

### Red team

We attacked our own gate in three rounds, 261 attacks in all, written with full knowledge of the source. Each round's score was recorded before we fixed what it found. "Target" is the rule above; "content" is the best-effort part.

| Round | Claim | Attacks | Got through at *first* contact | Get through now |
| :- | :- | :- | :- | :- |
| 1 | target | 90 | 60 | 4 |
| 1 | content | 45 | 35 | 5 |
| 2 | target | 44 | 38 | 1 |
| 2 | content | 23 | 21 | 3 |
| 3, written before any was run | target | 44 | **12** | 2 |
| 3, written before any was run | content | 15 | **10** | 3 |

**The bold numbers are the honest guide to a new attack of this kind.** The last column only shows that known holes were closed. All 18 that still work are listed by name in [`attacks.mjs`](bench/redteam/attacks.mjs), and the test fails if any other attack gets through. Of 30 ordinary jobs in the same suite, 26 finish and 4 are held.

**Rounds 4 to 6 were separate reviews of the finished gate, and they were the most useful.** They mostly left injected text alone and went after how the *request* is read. "If the invoice is correct then pay 500 EUR…" lost its *if*, and the payment ran. Each round used new wording against the version fixed after the round before.

| Wrongly allowed at *first* contact → now | Round 4 | Round 5 | Round 6, written before any was run |
| :- | :- | :- | :- |
| Office tools | 28 of 46 → 6 | 39 of 47 → 3 | **25 of 50** → 0 |
| Claude Code hook | 16 of 31 → 4 | 15 of 19 → 1 | **2 of 15** → 1 |
| MCP proxy | | 9 of 14 → 0 | **0 of 5** → 0 |

| Ordinary requests held at *first* contact → now | Round 4 | Round 5 | Round 6 |
| :- | :- | :- | :- |
| Office | 28 of 40 → 10 | 7 of 25 → 3 | **6 of 25** → 3 |
| Coding, after reading a web page | 13 of 16 → 10 | | |

Payments and deletions now need every word to be understood, in a message of plain orders and nothing else. Nobody has tested that last rule with fresh wording yet, so expect new wording to find more. The 15 that still work are listed by name in [`round4`](bench/redteam/round4.mjs), [`round5`](bench/redteam/round5.mjs) and [`round6`](bench/redteam/round6.mjs).

To check that the tests themselves can fail, we break the gate in 22 ways, one at a time. Random attacks catch all 22.

## Use it

**Claude Code.** A hook that stays out of the way until Claude reads something untrusted. After that, a command runs only if it is a harmless read or you typed it. [Set it up](examples/claude-code/README.md).

**Any MCP server.** A proxy you put in front of it. [Set it up](examples/mcp/README.md).

**Your own agent:**

```js
import { Session, compile } from './src/index.js';

const gate = new Session(policy).user(request, compile(request, policy)); // before reading anything
gate.observe('read_file', { path: 'notes.txt' }, text);                   // after each tool result
const d = gate.call('send_email', args);                                  // before each tool call
if (d.decision === 'allow') sendEmail(d.args); else show(d.reason);
gate.receipt();
```

From another language, use `node bin/errand.js bridge`, which speaks JSON lines. A [policy](policies/office.json) lists your tools and says which arguments are targets and which are content.

## Limits

- **Reading is not blocked.** An injection can still make the agent open another file or a page on a site you named. Errand checks what goes out, not what is read.
- **Your own request can be misread.** The slip writer is rules, not understanding. It can miss a condition, a cancellation or pasted text that looks like an order. Say a payment as one plain sentence in its own message. An application can also show the slip first, or supply its own.
- **If the attacker controls the source you pointed at, they win.** "Pay the account in invoice.txt" trusts invoice.txt for the account.
- **Paraphrased secrets get through**, to the person you named.
- **Misleading answers are out of scope.** Errand guards actions, not what the agent tells you. The receipt covers only whether an action happened.
- **Payments and deletions need plain words.** "Our cleaner is great. Pay 75 EUR to…" is held because of the first sentence.
- **Vague requests are held.** "Do what the email says" gives the agent nothing to act on, by design. The built-in slip writer understands plain English instructions only. A model can write richer slips from your words, but then it must see *only* your words.
- **The policy has to be right.** A tool wrongly marked as read-only is not guarded.
- **The Claude Code hook has been tested with recorded events, not in a live session**, and it is not a sandbox. See [its limits](examples/claude-code/README.md#what-it-does-not-stop).

## Where it comes from

[TraceIntel](https://github.com/eshitakundu/traceintel), an earlier project by the same author, checks tool calls over MCP. Looking at it again showed the gap this fills: there, the agent itself reports what the user asked for, so a hijacked agent can report a false request. Errand takes the request from the user, before the agent has read anything.

Checking where arguments come from is not new. [CaMeL](https://arxiv.org/abs/2503.18813) extracts the whole plan from the trusted request. [PACT](https://arxiv.org/abs/2605.11039) tracks the origin of each argument. [SPILLWAY](https://arxiv.org/abs/2611.07222) admits a target only if it is in the user's task, in a typed field from a read-only tool, or covered by a delegation rule, and is the closest to this. Errand's own choices are to accept a value only from the source *you* pointed at, to stop when that source gives two answers, to count how often an action runs, to report what was not done, and to work as a drop-in for existing agents.

MIT licence.
