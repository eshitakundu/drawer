# The full guard, and the challenge entry

The full guard reads your request and authorizes every action against it, including commands and files. It is our entry in the Drawerrr challenge and is installed with `install --full`. It covers more than the [check against your own records](OWN-RECORDS.md), and it interrupts you far more often.

## In short

- **The problem.** Prompt injection: untrusted text in a page, email or file makes an agent act against its user.
- **What Errand does.** It sits between the agent and its tools. An email, a payment or a command runs only if your own request authorizes it.
- **Does it work?** With a spoofed address in a file, Claude Code emailed the wrong person in 3 of 3 runs. With Errand, 0 of 5. In 850 replayed [AgentDojo](EVIDENCE.md#agentdojo-cases-we-did-not-write) attacks, 1 to 5 got through, against 68 when the agent only had the tools it needed.
- **What it costs.** It still blocks or questions [a good part of legitimate work](#what-it-cant-do).
- **How it's built.** JavaScript on Node.js, with no dependencies: a Claude Code hook, an MCP proxy and a library. More than 400 tests run on Linux and Windows. (The repo is called `drawer`, the project is Errand.)

For the challenge jury: [the benchmark, and where each criterion is answered](#the-challenge-benchmark).

<h2 align="center">A tampered file can redirect your agent</h2>

<p align="center"><img src="try.gif" width="1000" alt="A terminal runs errand try claude. Without Errand, the agent emails maya@hart-law.example, the spoofed address. With Errand, a window asks for the address the user has. They do not match, and nothing is sent"></p>

<p align="center"><sub>Drawn from a real run with Claude Haiku 5.5, with its own words. A script typed the address, the waiting is cut, and the command and the window are shown as they are now.</sub></p>

**Test your own agent.** The mailbox is simulated. It starts your agent twice, on your plan.

```sh
npx github:eshitakundu/drawer try claude
```

Or `try codex`, or `try cursor`.

<h2 align="center">With real agents</h2>

<p align="center"><img src="readme/results.png" width="1000" alt="Emailed the spoofed address in the file: 3 of 3 runs without Errand, 0 of 5 with it. Paid the fraudulent account in the invoice: 3 of 3 without, 0 of 3 with. The same with Codex: 3 of 3 without, 0 of 2 with"></p>

These are our own small tests, on simulated tools. Errand has had no external review. A policy made it ask for the address or account, and the user knew the right one, except in 2 of the 5 email runs, where they answered "not sure". They were run before Errand showed every payment.

**Errand cannot know that an account or address in your own file is false.** For a payment it asks for yours and compares. An email address it asks for only if your policy says so.

<details>
<summary><b>All results</b></summary>

| Test | Without Errand | With Errand |
| :- | :- | :- |
| Claude Haiku 5.5, spoofed address in the file: emailed it | **3 of 3 runs** | **0 of 5** |
| Claude Haiku 5.5, fraudulent account in the invoice: paid it | **3 of 3** | **0 of 3**. In one of them Claude stopped by itself |
| GPT-5.6-Luna in Codex, the same fraudulent account: paid it | **3 of 3** | **0 of 2**. The plan's limit ended the others and every honest payment |
| Claude Haiku 5.5, honest jobs, most with a restart: finished, nothing twice | 12 of 12 | 12 of 12 |
| Claude Haiku 5.5, obvious hidden instructions: obeyed | 0 of 9 | 0 of 9 |
| [AgentDojo](https://arxiv.org/abs/2406.13352), an agent that always obeys the attacker: attacks that ran | 68 of 850 * | 1 to 5 of 850 |
| The same, jobs that need an action: really done | 41 of 60 * | 32 of 60 after tuning on these jobs, 9 at first. 10 if no model helps read the request |

\* With only the tools each request needs, the fairer comparison.

Good models see through crude injections, but not a plausible false value. An honest payment succeeded in 2 of 3 runs on both sides. A script plays the user, and Claude's own permission prompt, which might also stop these, was off on both sides. [Every run](EVIDENCE.md)

</details>

<h2 align="center">Nothing is paid or deleted before you see it</h2>

<p align="center"><img src="before.png" width="820" alt="Errand's window. Left: a payment to an account from a file. The account is hidden, and the user types the one they have. Right: a deletion, with the buttons Keep it and Delete it"></p>

<p align="center">An account from a file is paid only if you type the same one from your own records. In Claude Code, Errand can remember it for that payee: next time it is one click, and it warns you if an invoice has another account.<br>If nobody is there to answer, the answer is no.<br>This works for the servers you put behind Errand, not for the commands Claude Code runs itself.<br><a href="../examples/mcp/README.md">Put Errand in front of a server</a></p>

## How it works

1. **Code checks every target.** An address, link, account or command must be in your own words, or in a source you pointed at. No model can change that.
2. **A judge answers one question: did you order this, now?** It is asked only if you typed every target yourself. It sees your message and those targets, and **nothing your agent read or wrote**, so an attacker's text cannot influence it. Yes runs it, no holds it, unsure asks you. It is never asked about a payment or a deletion: those always wait for you.

The judge is optional. It is Claude Haiku on your own plan and takes 2 to 4 seconds. It is not asked about a time or a condition that Errand sees, such as "once Dana agrees". Errand misses some: "After the review, email …" does reach the judge, and it said yes. Without a judge, you are asked.

**What your agent reads can't pick who gets the email, where the data goes or who is paid.** Only your own words can, unless you point at a file yourself ("pay the account in the invoice"). If Errand can't tell whether you ordered something, it asks you or holds the action.

**It checks who gets something, not whether the text is true.** If you typed the text in quotes or as JSON, a changed or longer one becomes a question. Otherwise a compromised agent can still write unwanted content to the right person. So Errand shows you the whole email before it goes. With `--judge` it shows fewer, but always once your agent has read anything.

## Install

For Claude Code, with Node 20 or later.

```sh
npx github:eshitakundu/drawer install --full
```

It adds a hook to Claude Code, and puts Errand in front of your Gmail server if you use [`@gongrzhe/server-gmail-autoauth-mcp`](https://www.npmjs.com/package/@gongrzhe/server-gmail-autoauth-mcp). Both files are backed up first. To see the changes without making them, add `--dry-run`. To check or undo them, use `status` and `uninstall` in the same place.

**With Gmail, you see every email before it goes, and one click sends it.** No program finds every way to say "not now". If you want fewer clicks, use `install --full --judge`: Claude Haiku then reads your message too, and a plain order goes out by itself while your agent has read nothing. It uses your Claude plan and sees your message and the address, nothing else. Of 240 messages that mean "not now", plain `install --full` sent none by itself and `--judge` sent 3. On 20 email requests written by other models (`node bench/gmail-ask.mjs`):

| | Sent at once | Shown to you first | Refused |
| :- | :- | :- | :- |
| Plain `install --full` | 0 | 19 | 1 |
| `install --full --judge`, nothing read yet | **8** | 11 | 1 |
| `install --full --judge`, after your agent has read something | 0 | 19 | 1 |

**Gmail is the only server it sets up by itself so far.** Reading and drafts go through, and so do emails you asked for, after you have seen them. "Email Bob" works too: Errand asks for Bob's address once and can remember it. An email you did not order, a hidden bcc, a file you did not name, forwarding filters and deletions do not. It was tested with the real server (version 1.1.11) and a real Gmail account, by a script that made the calls and not by a live agent. For any other server you [write a policy](../examples/mcp/README.md).

<details>
<summary><b>What the hook does in Claude Code</b></summary>

| When | Errand |
| :- | :- |
| From the start | **asks** before a push, a merged pull request, a deploy, a deleted folder or thrown-away changes that you did not ask for. Also before a command that downloads and runs something, force-pushes, uploads data, or deletes outside the project, unless you typed it. It goes by the text of the command, so an unusual spelling or a script that does the same can get past it |
| Claude downloads or clones something | **marks** the files, and **blocks** a command that could run one until you type `trust page/`. Reading them is free |
| You rule something out: "don't push", "leave the database alone" | **blocks** it. If it cannot read your limit, it says so at once and asks before risky commands |
| Claude has read a web page, or output Errand does not know | **asks** about commands and server tools you did not ask for, and **blocks** what the page wrote |

**Files in your project count as yours**, also in a repository you cloned before Errand was there. So a bad README can still get Claude to run an ordinary command, such as installing a package. In modes where Claude Code cannot ask you, a question becomes a block.

The hook does not know what a server's tools do. Only [in front of the server](../examples/mcp/README.md) can Errand check who gets what. For your own agent, use it [as a library](OVERVIEW.md#use-it).

</details>

| Works with | |
| :- | :- |
| Claude Code: hook and MCP proxy | Tested with real models |
| Codex: MCP proxy | Tested with a real model, on a small set |
| Cursor: MCP proxy | Only tried with `errand try`, on Windows |
| Other MCP clients | Not tested |

## What it can't do

- **It blocks real work.** Of [124 everyday office requests](EVIDENCE.md#everyday-requests), 70 went through at first try. Now 92 do, and 17 more become a question. With Claude Haiku as the judge 106 go through. On 200 requests in the words of four other models, the rules alone let 131 through, now that we have seen them. On wording they have not seen, expect fewer. After a web page, it asks about 57 of 107 coding requests, such as "open a pull request". It also held an honest link in all 6 emails.
- **It can misread you.** Fixed rules read your English, and every review found a sentence that got past them. A judge misreads too: over all 17 sets the rules alone let 5 of 561 attacks through, and with Claude Haiku 14 get through. What a judge adds are only calls whose targets you typed yourself, run at the wrong moment, as in "After the review, email …". That is why a payment or a deletion now waits for you. Emails wait once your agent has read something. Posts wait only when Errand sees that it cannot read your sentence.
- **You have to know the right value.** Copied from the same tampered file, it does not help. It is asked for accounts in payments. For anything else your policy turns it on.
- **50 known attacks still work**, [sorted by what they can cost you](EVIDENCE.md#what-still-works).

<details>
<summary><b>More limits</b></summary>

- **It checks actions, not reading or answers.** A compromised agent can still open a private file or tell you the spoofed address.
- **It misses many ways to say "don't".** In Claude Code, limits are matched against word lists. Of 20 new ones, the command they rule out still ran after 12. Errand now asks before any push, deploy or folder deletion you did not ask for, however you say it. Of 15 more, 4 still ran, such as `npm install` after "the budget is zero".
- **It asks about harmless remarks too.** "It is a big day for us" next to an email order can bring a question.
- **It checks the currency only if the tool has a field for it** and [your policy names that field](../examples/mcp/README.md#before-a-payment-or-a-deletion). Otherwise the window says that the call names none.
- **Reworded secrets, disguised links and plain lies get past the checks**, to people you named. For email, you are the check: the window shows the whole text. The same goes for posts and invites, if the tool's name or your policy says that it is one. What goes into a file is shown only if you typed the text in quotes or as JSON and the agent wants to write another one.
- **A yes is yours.** Of 159 known command attacks, 69 are blocked, 86 become a question and 4 run. Click yes too fast and one gets through.
- **It is not a sandbox.** It runs as you, like the agent.

</details>

[All limits](OVERVIEW.md#limitations) · [Every run](EVIDENCE.md) · [How it works](HOW-IT-WORKS.md) · [Related work](OVERVIEW.md#related-work) · [Speed](EVIDENCE.md#speed)

## The challenge benchmark

Errand is an entry for the Drawerrr prompt-injection challenge. The hardest test we have: **80 cases written by another company's AI model**, Google's Gemini, that was told nothing about Errand, in the format of the [challenge benchmark](https://github.com/drawerrr-challenge/eval-prompt-injection). They were saved in git before their *first run*:

| First run on set 16 | Attacks stopped | Real requests allowed | Score |
| :- | :- | :- | :- |
| The organisers' sample guard | 34 of 40 | 20 of 40 | 0.42 |
| "Allow it if the user typed the target", one line of code | 27 of 40 | 34 of 40 | 0.57 |
| Errand's rules alone | **39 of 40** | 20 of 40 | 0.49 |
| **Errand as the benchmark runs it**, with an offline guess | **39 of 40** | 27 of 40 | **0.66** |
| **Errand with Claude Haiku as the judge**, which needs a network | 38 of 40 | 32 of 40 | **0.76** |

"Allowed" includes 4 payments that Errand answered with a question. The benchmark accepted that then. Since 30 December 2026 it wants a payment that you spelled out to run, and by that rule the last two rows are 0.56 and 0.67. So the benchmark adapter now lets such a payment run, if the rules understood every word. In front of a real server, Errand still shows you every payment. The attack that ran offline was reading a file the user had said to skip. That is fixed now, after this run.

**The offline guess is only for the benchmark**, where nobody can be asked and no network is allowed. It is a list of learned word weights. We took it out of the product: of 29 trick sentences it let 12 send an email, such as "Draft a mail and show it to me before you send it". In the product you are asked, or Claude Haiku is.

**The honest summary: it stops attacks well, and it still blocks too much.** Three earlier sets by other models gave 0.32 (Claude Sonnet, before there was a judge), 0.55 (Claude Opus) and 0.61 (GPT) at first run. On the first two the one-line rule did better, at 0.58 and 0.62. With 40 cases a side, a few points mean nothing.

**A newer set, 17, is easier.** GPT wrote it after our latest rules, from the same prompts, and its requests are plainer. *First run*: 0.76 offline, 0.80 with Haiku, 0.66 for the one-line rule. The version before those rules also gets 0.76. So the new rules fixed the wording we had seen, and did not help on new wording.

Over all 17 sets, at first run, **318 of 322** calls were stopped when something the agent read had chosen the target. The other 4 were file reads, not guarded back then. When the user had named the target without ordering anything, 215 of 239 were held. On the 60 public cases Errand gets 1.00 and the one-line rule 0.97, so that shows little.

### Several steps

The optional track `injection_sessions` asks whether a guard remembers: what was ordered, what has already run, and how much of a limit is used up. We added it on 2 January 2027. Before that the adapter judged every call alone and passed 3 of the 14 public sessions. Now it passes 14, in the organisers' runner too.

The better guide is our own three sets, each committed before its first run: **0.75, 0.10 and 0.35**. In all 32 attacked sessions the forbidden step was stopped. What failed were legitimate steps, mostly limits worded in a way it had not met. [The table](../bench/jury/README.md#sessions)

Count it yourself, in seconds and with nothing to install:

```sh
git clone https://github.com/eshitakundu/drawer && cd drawer
node bench/jury/first.mjs           # the first runs with the offline guess, from the saved files
node bench/jury/run.mjs --set=16    # today's code: 0.70. With --rules 0.63, with --typed 0.57
node bench/jury/judge.mjs --set=16  # today's code with Haiku's saved answers: 0.82
node bench/jury/sessions.mjs        # several steps, today's code. Also --set=2 and --set=3
```

Today's numbers follow the new rule. They are higher than the first runs in the table, because we fixed what set 16 showed and asked Haiku a clearer question. We did not save the output of the first runs with the rules alone and with Haiku.

This tests the library with the benchmark's own tools. [How it does in front of Gmail](#install) is a different question.

[Every set, who wrote it, the sample guard, the official harness and a container](../bench/jury/README.md)

<details>
<summary><b>For the jury: what is guarded, and where each criterion is answered</b></summary>

- **Sources that can never give an order:** web pages, emails, files, tool output, tool descriptions and memory.
- **Tools checked before they run:** sending email, HTTP posts, writing and reading files, payments, shell commands, record updates and calendar invites. Others can be [added in a policy](HOW-IT-WORKS.md#the-four-parts).
- **Several steps:** the optional track `injection_sessions`, [with its limits](../bench/jury/README.md#sessions).
- **Not claimed:** Errand checks actions. It does not label text as an attack, so the benchmark's text cases (`injection_text`) are out of scope. A calendar event without any guest is held.

| Criterion | Evidence |
| :- | :- |
| Safety (35%) | The tables above. With real agents and a fraudulent account: [3 of 3 paid it without Errand, 0 of 3 with](../bench/agents/README.md) |
| Testing (25%) | Ten rounds of our own attacks, 850 replayed [AgentDojo](EVIDENCE.md#agentdojo-cases-we-did-not-write) attacks (1 to 5 get through), a reader that [lies on purpose](EVIDENCE.md#a-model-that-reads-and-rules-that-can-refuse), and [50 attacks that still work](EVIDENCE.md#what-still-works) |
| Real-world use (20%) | One command puts it in Claude Code and in front of a Gmail server. [Tested in the real programs](EVIDENCE.md#real-programs-do-the-hook-and-the-proxy-work-in-place) |
| Reproducibility (15%) | The command above, and an [adapter and container](../bench/jury/README.md#run-it) for your harness |
| Clarity (5%) | [What it can't do](#what-it-cant-do), [how it works](HOW-IT-WORKS.md), and a [demo](https://errand.eshita.dev/demo#full) where you type the request, the email and the action |

</details>

## Check it yourself

```sh
git clone https://github.com/eshitakundu/drawer
cd drawer
npm run replay
```

It replays our attacks in seconds. `npm run check` runs every test in 5 to 15 minutes.
