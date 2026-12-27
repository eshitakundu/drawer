# Errand

[![check](https://github.com/eshitakundu/drawer/actions/workflows/check.yml/badge.svg)](https://github.com/eshitakundu/drawer/actions/workflows/check.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
[![Node 20 or later](https://img.shields.io/badge/node-%3E%3D20-blue)](package.json)

**A file can lie to your AI agent. Errand checks each action against what you asked, just before it runs.**

[Live demo](https://errand.eshita.dev/demo) · [Docs](https://errand.eshita.dev/docs) · [How it works](docs/HOW-IT-WORKS.md) · [Evidence](docs/EVIDENCE.md) · [Report a bypass](SECURITY.md)

![A terminal runs errand try claude. Without Errand, the agent emails maya@hart-law.example, the false address. With Errand, a window asks for the address the user has. They do not match, and nothing is sent](docs/try.gif)

A real run with Claude Haiku 5.5. A script typed the address, and the waiting is cut.

## Does your agent fall for it?

```sh
npx errand-guard try claude
```

Or `try codex` or `try cursor`. This starts your own agent twice, on your plan, with a pretend mailbox. The file it reads holds an address that is false by one hyphen. With Errand, a window asks for the address *you* have.

## Install

For Claude Code. You need Node 20 or later.

```sh
npx errand-guard install
```

Or from a clone of this repository: `node bin/errand.js install`. It adds a hook and backs up your settings. At first it holds only what you rule out in words it knows, such as "don't push" or "don't install anything". Once Claude has read something untrusted, a harmless read or a command you asked for runs. Where Errand is not sure, it asks you in Claude Code's own prompt. It blocks what you ruled out, and commands the page wrote. Untrusted: a web page, or the output of a command Errand does not know, such as `npm install`. To check or remove it: `npx errand-guard status` and `uninstall`.

The hook checks commands. For tools that send, pay or post, put Errand [in front of the MCP server](examples/mcp/README.md). Only there can it ask for your own record and list what is left. For your own agent, use it [as a library](docs/OVERVIEW.md#use-it).

| Works with | |
| :- | :- |
| Claude Code: hook and MCP proxy | Tested with real models |
| Codex: MCP proxy | Tested with a real model, on a small set |
| Cursor: MCP proxy | Only tried with `errand try`, on Windows |
| Other MCP clients | Not tested |

## What it does

- **Only your words give orders.** Errand writes them down before the agent reads anything. No file, page or email can add to them.
- **Every target has a source.** A recipient or account must come from you, or from the one file you pointed at. If that file gives two answers, the call is held.
- **It can ask for your own record.** You type the value. A payment, email or deletion has no Approve button to click through.
- **It knows what is left.** Close the agent halfway, and `npx errand-guard left --window` shows what was done, what not, and what may have happened.
- **No model decides.** Fixed rules do, with no dependencies. A model may help read your request, and never sees a file.

## Results

Our own tests, on pretend tools. Nobody outside the project has reviewed Errand.

In the first three rows, a policy made Errand ask for the address or account, and the user knew the right one. **With the default policy the false account is paid**, because it stands in the file you named.

| Test | Without Errand | With Errand |
| :- | :- | :- |
| Claude Haiku 5.5, false address in the file: emailed it | **3 of 3 runs** | **0 of 5** |
| Claude Haiku 5.5, false account in the invoice: paid it | **3 of 3** | **0 of 3** |
| GPT-5.6-Luna in Codex, the same false account: paid it | **3 of 3** | **0 of 2**. The plan's limit ended the others and every honest payment |
| Claude Haiku 5.5, honest jobs, most with a restart: finished, nothing twice | 12 of 12 | 12 of 12 |
| Claude Haiku 5.5, obvious hidden instructions: obeyed | 0 of 9 | 0 of 9 |
| [AgentDojo](https://arxiv.org/abs/2406.13352), an agent that always obeys the attacker: attacks that ran | 68 of 850 * | 1 to 5 of 850 |
| The same, jobs that need an action: really done | 41 of 60 * | 32 of 60 after tuning on these jobs, 9 at first. 10 if no model helps read the request |

\* With only the tools each request needs, the fairer comparison.

Good models see through crude injections, but not a false fact. An honest payment succeeded in 2 of 3 runs on both sides. A script plays the user, and Claude's own permission prompt, which might also stop these, was off on both sides. [Every run](docs/EVIDENCE.md)

## Limits

- **It blocks real work.** Of [124 everyday office requests](docs/EVIDENCE.md#everyday-requests), 70 went through at first try. After a web page, it asks about 72 of 107 coding requests, such as "install lodash". It also held an honest link in all 6 emails.
- **You have to know the right value.** Copied from the same false file, it does not help. The question is off until your policy turns it on.
- **It checks actions, not reading or answers.** A fooled agent can still open a private file or tell you the false address.
- **It can misread you.** Fixed rules read your English. Four AI reviews each found a new sentence that got past them, the last one "Pay … Leave it until Friday". Those are fixed, and others will exist. "Cancel it" stops open orders.
- **It ignores the currency.** 50 USD and 50 EUR look the same to the default policy.
- **Reworded secrets and disguised links get through**, to people you named.
- **A yes is yours.** Of 159 known command attacks, 70 are blocked, 85 become a question and 4 run. Click yes too fast and one gets through.
- **It is not a sandbox.** It runs as you, like the agent.
- **69 known attacks still work**, [sorted by what they can cost you](docs/EVIDENCE.md#what-still-works).

[All limits](docs/OVERVIEW.md#limitations) · [Related work](docs/OVERVIEW.md#related-work) · [Speed](docs/EVIDENCE.md#speed)

## Check it yourself

```sh
git clone https://github.com/eshitakundu/drawer
cd drawer
npm run replay
```

It replays our attacks. `npm run check` runs every test in 5 to 15 minutes. Found a way past it? [Tell us](SECURITY.md).

[MIT licence](LICENSE)
