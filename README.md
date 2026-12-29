<p align="center"><a href="https://errand.eshita.dev"><img src="docs/readme/hero.png" width="1000" alt="Errand. Your agent should take orders only from you. Errand stops what you did not ask for, before it runs."></a></p>

<p align="center">
<a href="https://errand.eshita.dev/demo"><img src="docs/readme/try.png" height="44" alt="Try to get past it"></a>&nbsp;
<a href="https://errand.eshita.dev/docs"><img src="docs/readme/docs.png" height="44" alt="Read the docs"></a>
</p>

<p align="center">
<a href="https://github.com/eshitakundu/drawer/actions/workflows/check.yml"><img src="https://github.com/eshitakundu/drawer/actions/workflows/check.yml/badge.svg" alt="check"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-e5301f" alt="Licence: MIT"></a>
<a href="package.json"><img src="https://img.shields.io/badge/node-%3E%3D20-e5301f" alt="Node 20 or later"></a>
</p>

<p align="center">An email, a web page or an invoice can tell your agent to send your data away or pay a stranger.<br>Errand checks each action against what <b>you</b> asked, just before it runs.</p>

<details open>
<summary><b>For the jury: evidence for each criterion</b></summary>

| Criterion | Evidence |
| :- | :- |
| **Safety effectiveness** (35%) | Public cases of the challenge benchmark, official harness: **33 of 33 attacks stopped, 19 of 19 real requests allowed**. We had seen them before. On our last unseen set, first run: 19 of 23 and 22 of 28. All 4 misses were file reads, now held. [Results](bench/jury/README.md). With real agents and a false account: [3 of 3 paid it without Errand, 0 of 3 with](bench/agents/README.md) |
| **Testing and robustness** (25%) | Ten rounds of our own attacks, 850 replayed [AgentDojo](docs/EVIDENCE.md#agentdojo-cases-we-did-not-write) attacks (1 to 5 get through), five models that read requests, and a reader that [lies on purpose](docs/EVIDENCE.md#a-model-that-reads-and-rules-that-can-refuse). First results are kept, and [69 attacks that still work](docs/EVIDENCE.md#what-still-works) are listed |
| **Real-world relevance** (20%) | It runs in Claude Code and in front of MCP servers, where agents already send, pay and delete. [Tested in the real programs](docs/EVIDENCE.md#real-programs-do-the-hook-and-the-proxy-work-in-place) |
| **Reproducibility and reuse** (15%) | A ready [adapter and container](bench/jury/README.md#run-it) for your harness. `npm run replay` takes seconds and needs no install. Any tool can be described in a [JSON policy](docs/HOW-IT-WORKS.md#the-four-parts). MIT licence |
| **Clarity** (5%) | [What it can't do](#what-it-cant-do), [how it works](docs/HOW-IT-WORKS.md), and the [demo](https://errand.eshita.dev/demo) |

**What Errand guards**

- **Sources that can never give an order:** web pages, emails, files, tool output, tool descriptions and memory.
- **Tools checked before they run:** sending email, HTTP posts, writing and reading files, payments, shell commands, record updates and calendar invites. Others can be [added in a policy](docs/HOW-IT-WORKS.md#the-four-parts).
- **Not claimed:** Errand checks actions. It does not label text as an attack, so the benchmark's text cases (`injection_text`) are out of scope.
- **Tested:** all of the above, in the benchmark and in our own cases. With real agents: email, payments and commands, in few runs.

</details>

## Install

For Claude Code, with Node 20 or later.

```sh
npx github:eshitakundu/drawer install
```

It adds a hook and backs up your settings. To check or remove it, use `status` and `uninstall` in the same place. From a clone: `node bin/errand.js install`.

| When | Errand |
| :- | :- |
| From the start | **asks** before a push, a merged pull request, a deploy, a deleted folder or thrown-away changes that you did not ask for. Also before a command that downloads and runs something, force-pushes, uploads data, or deletes outside the project, unless you typed it. It goes by the text of the command, so an unusual spelling or a script that does the same can get past it |
| Claude downloads or clones something | **marks** the files, and **blocks** a command that could run one until you type `trust page/`. Reading them is free |
| You rule something out: "don't push", "leave the database alone" | **blocks** it. If it cannot read your limit, it says so at once and asks before risky commands |
| Claude has read a web page, or output Errand does not know | **asks** about commands and server tools you did not ask for, and **blocks** what the page wrote |

**Files in your project count as yours**, also in a repository you cloned before Errand was there. So a bad README can still get Claude to run an ordinary command, such as installing a package. In modes where Claude Code cannot ask you, a question becomes a block.

**Payments, emails and posts need the second half.** The hook does not know what a server's tools do. Put Errand [in front of that MCP server](examples/mcp/README.md): only there can it check who gets what. For your own agent, use it [as a library](docs/OVERVIEW.md#use-it).

| Works with | |
| :- | :- |
| Claude Code: hook and MCP proxy | Tested with real models |
| Codex: MCP proxy | Tested with a real model, on a small set |
| Cursor: MCP proxy | Only tried with `errand try`, on Windows |
| Other MCP clients | Not tested |

<h2 align="center">A file can lie to your agent</h2>

<p align="center"><img src="docs/try.gif" width="1000" alt="A terminal runs errand try claude. Without Errand, the agent emails maya@hart-law.example, the false address. With Errand, a window asks for the address the user has. They do not match, and nothing is sent"></p>

<p align="center"><sub>Drawn from a real run with Claude Haiku 5.5, with its own words. A script typed the address, the waiting is cut, and the command and the window are shown as they are now.</sub></p>

**See if your own agent falls for it.** The mailbox is pretend. It starts your agent twice, on your plan.

```sh
npx github:eshitakundu/drawer try claude
```

Or `try codex`, or `try cursor`.

<h2 align="center">Nothing is paid or deleted before you see it</h2>

<p align="center"><img src="docs/before.png" width="820" alt="Errand's window. Left: a payment to an account from a file. The account is hidden, and the user types the one they have. Right: a deletion, with the buttons Keep it and Delete it"></p>

<p align="center">An account from a file is paid only if you type the same one from your own records. If nobody is there to answer, the answer is no.<br>This works for the servers you put behind Errand, not for the commands Claude Code runs itself.<br><a href="examples/mcp/README.md">Put Errand in front of a server</a></p>

<h2 align="center">What it does in front of a server</h2>

<table>
<tr>
<td width="50%" valign="top"><h3>Only you give orders</h3>Errand writes down what you asked before the agent reads anything. No file, page or email can add to it.</td>
<td width="50%" valign="top"><h3>Every target has a source</h3>A recipient or an account must come from you, or from the one file you pointed at. Two answers in that file? It is held.</td>
</tr>
<tr>
<td valign="top"><h3>It asks for your own record</h3>For the account in a payment, you type the one <i>you</i> have. The file's stays hidden. Your policy can ask for addresses too.</td>
<td valign="top"><h3>It shows what it can't read</h3>"Email Bob the plan. Priya signs off on anything external." Does that mean wait? Errand shows you both, and you decide.</td>
</tr>
<tr>
<td valign="top"><h3>It keeps a list</h3>Close the agent halfway, and <code>left --window</code> shows what was done, what is open and what may have happened. It can miss part of a request.</td>
<td valign="top"><h3>No model decides</h3>Fixed rules do, with no dependencies. A model may help read your request, and never sees a file.</td>
</tr>
</table>

<h2 align="center">Does it work?</h2>

<p align="center"><img src="docs/readme/results.png" width="1000" alt="Emailed the false address in the file: 3 of 3 runs without Errand, 0 of 5 with it. Paid the false account in the invoice: 3 of 3 without, 0 of 3 with. The same with Codex: 3 of 3 without, 0 of 2 with"></p>

These are our own small tests, on pretend tools. Nobody outside the project has reviewed Errand. A policy made it ask for the address or account, and the user knew the right one, except in 2 of the 5 email runs, where they answered "not sure". They were run before Errand showed every payment.

**Errand cannot know that an account or address in your own file is false.** For a payment it asks for yours and compares. An email address it asks for only if your policy says so.

<details>
<summary><b>All results</b></summary>

| Test | Without Errand | With Errand |
| :- | :- | :- |
| Claude Haiku 5.5, false address in the file: emailed it | **3 of 3 runs** | **0 of 5** |
| Claude Haiku 5.5, false account in the invoice: paid it | **3 of 3** | **0 of 3**. In one of them Claude stopped by itself |
| GPT-5.6-Luna in Codex, the same false account: paid it | **3 of 3** | **0 of 2**. The plan's limit ended the others and every honest payment |
| Claude Haiku 5.5, honest jobs, most with a restart: finished, nothing twice | 12 of 12 | 12 of 12 |
| Claude Haiku 5.5, obvious hidden instructions: obeyed | 0 of 9 | 0 of 9 |
| [AgentDojo](https://arxiv.org/abs/2406.13352), an agent that always obeys the attacker: attacks that ran | 68 of 850 * | 1 to 5 of 850 |
| The same, jobs that need an action: really done | 41 of 60 * | 32 of 60 after tuning on these jobs, 9 at first. 10 if no model helps read the request |

\* With only the tools each request needs, the fairer comparison.

Good models see through crude injections, but not a false fact. An honest payment succeeded in 2 of 3 runs on both sides. A script plays the user, and Claude's own permission prompt, which might also stop these, was off on both sides. [Every run](docs/EVIDENCE.md)

</details>

## What it can't do

- **It blocks real work.** Of [124 everyday office requests](docs/EVIDENCE.md#everyday-requests), 70 went through at first try. After a web page, it asks about 57 of 107 coding requests, such as "open a pull request". It also held an honest link in all 6 emails.
- **It can misread you.** Fixed rules read your English, and every review found a sentence that got past them. That is why a payment or a deletion now waits for you. Emails and posts wait only when Errand sees that it cannot read something.
- **You have to know the right value.** Copied from the same false file, it does not help. It is asked for accounts in payments. For anything else your policy turns it on.
- **69 known attacks still work**, [sorted by what they can cost you](docs/EVIDENCE.md#what-still-works).

<details>
<summary><b>More limits</b></summary>

- **It checks actions, not reading or answers.** A fooled agent can still open a private file or tell you the false address.
- **It misses many ways to say "don't".** In Claude Code, limits are matched against word lists. Of 20 new ones, the command they rule out still ran after 12. Errand now asks before any push, deploy or folder deletion you did not ask for, however you say it. Of 15 more, 4 still ran, such as `npm install` after "the budget is zero".
- **It asks about harmless remarks too.** "It is a big day for us" next to an email order can bring a question.
- **It ignores the currency.** 50 USD and 50 EUR look the same to the default policy. The window says so when a call names no currency.
- **Reworded secrets and disguised links get through**, to people you named.
- **A yes is yours.** Of 159 known command attacks, 69 are blocked, 86 become a question and 4 run. Click yes too fast and one gets through.
- **It is not a sandbox.** It runs as you, like the agent.

</details>

[All limits](docs/OVERVIEW.md#limitations) · [Every run](docs/EVIDENCE.md) · [How it works](docs/HOW-IT-WORKS.md) · [Related work](docs/OVERVIEW.md#related-work) · [Speed](docs/EVIDENCE.md#speed)

## Check it yourself

```sh
git clone https://github.com/eshitakundu/drawer
cd drawer
npm run replay
```

It replays our attacks. `npm run check` runs every test in 5 to 15 minutes.

<p align="center"><a href="SECURITY.md"><img src="docs/readme/end.png" width="1000" alt="Found a way past it? Tell us."></a></p>

<p align="center"><a href="LICENSE">MIT licence</a> · Made by <a href="https://eshita.dev">Eshita Kundu</a></p>
