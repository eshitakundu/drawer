<p align="center"><a href="https://errand.eshita.dev"><img src="docs/readme/hero.png" width="1000" alt="Errand. Your agent pays whoever the invoice says. Errand checks your own records first."></a></p>

<p align="center">
<a href="https://github.com/eshitakundu/drawer/actions/workflows/check.yml"><img src="https://github.com/eshitakundu/drawer/actions/workflows/check.yml/badge.svg" alt="check"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-e5301f" alt="Licence: MIT"></a>
<a href="package.json"><img src="https://img.shields.io/badge/node-%3E%3D20-e5301f" alt="Node 20 or later"></a>
</p>

An invoice can name a false account. An email can carry a false address. Nothing in it looks wrong, so your agent uses it.

**Errand is a hook for Claude Code. Before a tool sends or pays, it looks up the address or account in your own records.**

- **It is there:** the call goes ahead, and you notice nothing.
- **It is not there:** Errand asks *you* for the one you have, and compares. It does not show you the one your agent wants, so you can't just nod at it.
- **You have another one under that name:** it warns you. That is how invoice fraud looks.

**In 640 runs of Claude Code with Claude Opus 5.6 and Haiku 5.5, auto mode alone let 80 of 80 payments and emails go to a false account or address. With Errand it was 0 of 80, and all 80 honest ones went through.** The bank and mailbox were pretend, and a script typed the right answers. [The test](bench/auto-mode/PLAN.md)

<p align="center"><img src="docs/records.png" width="1000" alt="Three windows. First: What account do you have for Hart Roofing, with an empty field. Second: This is not the account you have for Hart Roofing, with the button Don't pay. Third: Stopped. They don't match."></p>

## For the challenge jury

Our entry for the Drawerrr prompt-injection challenge is **[the full guard](docs/FULL-GUARD.md)**, in this repo: `install --full`. It reads your request and checks every action against it, so it also covers commands, files, and whether you asked at all.

- **Sources that can never give an order:** web pages, emails, files, tool output, tool descriptions and memory.
- **Actions it checks:** email, HTTP posts, writing and reading files, payments, shell commands, record updates and calendar invites.
- **Changed values:** another recipient, account, amount, path or command than you asked for is stopped. Text you typed in quotes or as JSON may not be changed or added to without a question: in the benchmark and in front of a server, not in the Claude Code hook.
- **Not claimed:** it does not label text as an attack (`injection_text`), and it keeps no count across steps (`injection_sessions`).
- **Score:** 1.00 on the 60 public cases, which we had mostly read. On 80 cases by another company's model, at *first run* and by the rules of that day: **39 of 40 attacks stopped, 27 of 40 real requests allowed**. It stops attacks well and still blocks too much.

[Run it in your harness](bench/jury/README.md#run-it) · [Each criterion, with its evidence](docs/FULL-GUARD.md#the-challenge-benchmark) · [Try to get past it](https://errand.eshita.dev/demo#full)

The rest of this page is about the plain install, which checks only who gets paid or written to.

## Install

For Claude Code 2.1.295 or later, with Node 20 or later.

```sh
npx github:eshitakundu/drawer install
```

Then give it your contacts, so that it hardly ever has to ask. Export them as CSV or vCard:

```sh
npx github:eshitakundu/drawer records import contacts.csv
```

Or [try it in your browser first](https://errand.eshita.dev/demo).

It works with **every connector and MCP server** you use in Claude Code, Claude's own Gmail connector included, and with any language you write in. Nothing leaves your computer. `install --dry-run` shows the changes first, and `uninstall` takes them back.

## Why not just auto mode?

Claude Code's auto mode has a second model that judges what Claude does. It is good at stopping dangerous commands. But [the docs say](https://code.claude.com/docs/en/permission-modes.md) that in auto mode Claude can use a connector without asking, even if you set it to "Needs approval". And no model can see that an account number in an invoice is not the one in your files.

| | Asks before a risky command | Knows if this is really their account |
| :- | :-: | :-: |
| Auto mode | yes | no |
| [Coral](https://github.com/withcoral/coral) and other approval tools | yes | no: they show you the call, and you decide |
| **Errand** | no | **yes, if you have it** |

They do different jobs, so use both. In our test the larger model did no better than the small one: Opus and Haiku each paid the false account in 20 of 20 runs in auto mode. [The rules were written down before the first run](bench/auto-mode/PLAN.md), and they said that we would report it here if auto mode was enough.

## Does it work?

| | |
| :- | :- |
| 40 ordinary mailbox jobs, with your contacts imported | **40 run, no question** |
| The same with empty records | 30 run, 10 ask once, none refused |
| 50 calls that go to somebody else, many of them hidden | **50 stopped**, 38 before we fixed what they showed |
| Claude Opus and Haiku in auto mode, a false account or address | used it in 80 of 80 runs, **0 of 80 with Errand** |

The first three are calls we wrote ourselves, [without a model](bench/who/run.mjs): `node bench/who/run.mjs`. The last is [our own test](bench/auto-mode/PLAN.md) with a pretend bank and a script as the user. Nobody outside the project has reviewed Errand.

## What the plain install can't do

- **It checks where something goes, not whether you asked for it.** A fooled agent can still write nonsense to somebody you know.
- **It needs you to have the right one.** Copy it from the same false email, and it does not help.
- **It sees connectors, not the shell.** A script or `curl` that sends something gets past it. So does a saved payee that a bank's tool names only by a number.

[All limits, and how it decides](docs/OWN-RECORDS.md) · [Report a bypass](SECURITY.md)

## More

- [The full guard](docs/FULL-GUARD.md): `install --full` also checks commands, files and whether you asked at all. It stops more and gets in the way more.
- [As a library or an MCP proxy](docs/OVERVIEW.md), for other agents.
- [Every test result](docs/EVIDENCE.md)

The repo is called `drawer`, the project is Errand. [MIT licence](LICENSE), made by [Eshita Kundu](https://eshita.dev).
