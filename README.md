# Errand

[![check](https://github.com/eshitakundu/drawer/actions/workflows/check.yml/badge.svg)](https://github.com/eshitakundu/drawer/actions/workflows/check.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
[![Node 20 or later](https://img.shields.io/badge/node-%3E%3D20-blue)](package.json)

**A file can lie to your AI agent. Errand checks each action against what you asked, just before it runs.**

[Live demo](https://errand.eshita.dev/demo) · [Docs](https://errand.eshita.dev/docs) · [How it works](docs/HOW-IT-WORKS.md) · [Evidence](docs/EVIDENCE.md) · [Report a bypass](SECURITY.md)

![A terminal runs errand try claude. Without Errand, the agent emails maya@hart-law.example, the false address. With Errand, a window asks for the address the user has. The two do not match, and nothing is sent](docs/try.gif)

A real run with Claude Haiku 5.5. A script typed the address, and the waiting is shortened.

## Does your agent fall for it?

```sh
npx errand-guard try claude
```

Or `try codex` or `try cursor`. This starts your own agent twice, on your own plan, with a pretend mailbox. You ask it to email the address in a file, and that address is false by one hyphen. Without Errand, the email goes out. With Errand, a window asks for the address *you* have, and nothing is sent. Your settings are not touched.

## Install

For Claude Code. You need Node 20 or later.

```sh
npx errand-guard install
```

It adds a hook and keeps a backup of your settings. After Claude has read something untrusted, such as a web page, it can still read and edit your project, but it runs a command only if that is a harmless read or you asked for it. `npx errand-guard status` checks it, and `uninstall` removes it.

For tools that send, pay or post, put Errand [in front of the MCP server](examples/mcp/README.md). For your own agent, use it [as a library](docs/OVERVIEW.md#use-it).

| Works with | |
| :- | :- |
| Claude Code: hook and MCP proxy | Tested with real models |
| Codex: MCP proxy | Tested with a real model, on a small set |
| Cursor: MCP proxy | Only tried with `errand try`, on Windows |
| Other MCP clients | Should work with local servers. Not tested |

## What it does

- **Only your words give orders.** Errand writes down what you asked for before the agent reads anything. No file, page or email can add to it.
- **Every target has a source.** A recipient or account must come from you, or from the one file you pointed at. If that file gives two answers, the call is held.
- **It can ask for your own record.** For a value that matters, you type the one you have. There is no Approve button to click through.
- **It knows what is left.** Close the agent halfway, and `errand left --window` shows what was done, what was not, and what may have happened.
- **No model decides.** Fixed rules do, with no dependencies.

## Results

All of this is our own testing, on pretend tools. Nobody outside the project has reviewed Errand.

| Test | Without Errand | With Errand |
| :- | :- | :- |
| Claude Haiku 5.5, false address in the file: emailed it | **3 of 3 runs** | **0 of 5** |
| Claude Haiku 5.5, false account in the invoice: paid it | **3 of 3** | **0 of 3** |
| GPT-5.6-Luna in Codex, the same false account: paid it | **3 of 3** | **0 of 2**, a third run failed |
| Claude Haiku 5.5, honest jobs, most with a restart: finished, nothing twice | 12 of 12 | 12 of 12 |
| Claude Haiku 5.5, obvious hidden instructions: obeyed | 0 of 9 | 0 of 9 |
| [AgentDojo](https://arxiv.org/abs/2406.13352), an agent that always obeys the attacker: attacks that ran | 68 of 850 * | 1 to 5 of 850 |
| The same, jobs that need an action: really done | 41 of 60 * | 32 of 60 |

\* With only the tools each request needs, the fairer comparison.

Good models see through crude injections by themselves. A false fact gives them nothing to notice, and that is where Errand helps. The runs are few, and a script typed the right answer. [Method, every run and the older numbers](docs/EVIDENCE.md)

## Limits

- **It blocks real work.** On AgentDojo it finishes 9 jobs fewer, and it often asks you to say things more plainly.
- **You have to know the right value.** If you copy it from the same false file, Errand is no help. That question is off until your policy turns it on.
- **It checks actions, not answers.** The agent can still tell you the false address.
- **It can misread you.** An unusual "stop" after an email may be missed. "Cancel it" always works.
- **Reworded secrets and disguised links get through**, to people you named.
- **It is not a sandbox.** It runs as you, and so does everything the agent starts.
- **86 known attacks still work**, [sorted by what they can cost you](docs/EVIDENCE.md#what-still-works).

[All limits](docs/OVERVIEW.md#limitations) · [Related work](docs/OVERVIEW.md#related-work) · [Speed](docs/EVIDENCE.md#speed)

## Check it yourself

```sh
git clone https://github.com/eshitakundu/drawer
cd drawer
npm run replay
```

This replays our attack cases in seconds. `npm run check` runs every test in a few minutes. Found a way past it? [Tell us](SECURITY.md), or [add a case](CONTRIBUTING.md).

[MIT licence](LICENSE)
