<p align="center"><a href="https://errand.eshita.dev"><img src="docs/readme/hero.png" width="1000" alt="Errand. Your agent pays whoever the invoice says. Errand checks your own records first."></a></p>

<p align="center">
<a href="https://github.com/eshitakundu/drawer/actions/workflows/check.yml"><img src="https://github.com/eshitakundu/drawer/actions/workflows/check.yml/badge.svg" alt="check"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-e5301f" alt="Licence: MIT"></a>
<a href="package.json"><img src="https://img.shields.io/badge/node-%3E%3D20-e5301f" alt="Node 20 or later"></a>
</p>

Invoice fraud and business email compromise work because a changed bank account or a look-alike address reads like a real one. An AI agent that pays your invoices or answers your mail cannot tell the difference, and neither can a better model: the right account is not in the document.

**Errand is a pre-action hook for Claude Code. Before a tool sends an email or makes a payment, it verifies the recipient or payee against your own records.**

- **If they match,** the call goes ahead without interrupting you.
- **If you have no record,** Errand asks you for the account or address you hold and compares the two. It does not reveal the one your agent proposed, so the check cannot be approved on reflex.
- **If you hold a different account for that payee,** it warns you first, because that is the usual pattern of payment-redirection fraud.

**We ran Claude Code 640 times with Claude Opus 5.6 and Haiku 5.5. With auto mode alone, all 80 fraudulent payments and emails went out. With Errand, none of the 80 did, and all 80 legitimate ones still went through.** The bank and mailbox were simulated, and a script supplied the user's answers. [Method and results](bench/auto-mode/PLAN.md)

<p align="center"><img src="docs/records.png" width="1000" alt="Three windows. First: What account do you have for Hart Roofing, with an empty field. Second: This is not the account you have for Hart Roofing, with the button Don't pay. Third: Stopped. They don't match."></p>

## For the challenge jury

Our entry for the Drawerrr prompt-injection challenge is **[the full guard](docs/FULL-GUARD.md)**, in this repository: `install --full`. It reads your request and authorizes every action against it, so it also covers commands, files, and whether you asked for the action at all.

- **Untrusted sources, which can never authorize an action:** web pages, emails, files, tool output, tool descriptions and memory.
- **Actions it checks:** email, HTTP posts, file reads and writes, payments, shell commands, record updates and calendar invites.
- **Parameter tampering:** a recipient, account, amount, path or command other than the one you asked for is stopped. Text you typed in quotes or as JSON cannot be changed or extended without a question. That holds in the benchmark and in the MCP proxy, not in the Claude Code hook.
- **Several steps (`injection_sessions`):** an injected instruction stays unauthorized in later steps, one order runs once, and a limit you set, such as "no more than 500 USD in total", holds across calls. Limits are enforced in the challenge adapter. The hook and the proxy do not add up amounts; the proxy shows you every payment instead.
- **Not claimed:** Errand does not classify text as an attack (`injection_text`).

| Challenge track | Public cases | Cases it had not seen, at *first run* |
| :- | :- | :- |
| Single actions | 1.00 on 60, most of which we had read | 39 of 40 attacks stopped and 27 of 40 legitimate requests allowed, on a set written by another company's model and by the rules of that day |
| Sessions | 1.00 on 14, which we had read | 0.75, 0.10 and 0.35 on three sets of our own. No forbidden step ran in any of the 32 attacked sessions. The low scores are legitimate steps that it refused |

In these tests it rarely let an attack through. It still blocks too much legitimate work, above all when a request is worded in a way it has not met.

[Run it in your harness](bench/jury/README.md#run-it) · [Each criterion, with its evidence](docs/FULL-GUARD.md#the-challenge-benchmark) · [Try to bypass it](https://errand.eshita.dev/demo#full)

The rest of this page covers the default install, which verifies only who is paid or written to.

## Install

For Claude Code 2.1.295 or later, with Node 20 or later.

```sh
npx github:eshitakundu/drawer install
```

Then import your contacts as CSV or vCard, so that it rarely has to ask:

```sh
npx github:eshitakundu/drawer records import contacts.csv
```

Or [try it in your browser first](https://errand.eshita.dev/demo).

It works with **every connector and MCP server** you use in Claude Code, including Claude's own Gmail connector, and in any language. Your records stay on your computer. `install --dry-run` previews the changes and `uninstall` reverts them.

## Why not just auto mode?

Claude Code's auto mode uses a second model to review what Claude does, and it is good at stopping dangerous commands. However, [the documentation says](https://code.claude.com/docs/en/permission-modes.md) that in auto mode Claude can use a connector without asking, even if you set it to "Needs approval". And no model can tell from an invoice that its account number is not the one you have on file.

| | Asks before a risky command | Verifies the payee against your records |
| :- | :-: | :-: |
| Auto mode | yes | no |
| [Coral](https://github.com/withcoral/coral) and other approval tools | yes | no: they show you the call, and you decide |
| **Errand** | no | **yes, if you have a record** |

The two solve different problems, so use both. The check runs outside the model, so it does not depend on which one you use. A larger model did not help in our test: Opus and Haiku each paid the fraudulent account in 20 of 20 runs in auto mode. [The protocol was fixed before the first run](bench/auto-mode/PLAN.md), including that we would report it here if auto mode was enough.

## Does it work?

| | |
| :- | :- |
| 40 routine mailbox tasks, with contacts imported | **40 run, no question** |
| The same with empty records | 30 run, 10 ask once, none refused |
| 50 calls to an unauthorized recipient, many of them concealed | **50 stopped**. 38 before we fixed the gaps they exposed |
| Claude Opus and Haiku in auto mode, a fraudulent account or spoofed address | used it in 80 of 80 runs, **0 of 80 with Errand** |

The first three are calls we wrote ourselves, [without a model](bench/who/run.mjs): `node bench/who/run.mjs`. The last is [our own test](bench/auto-mode/PLAN.md) with a simulated bank and a script as the user. Errand has had no external review.

## Private details, off by default

`install --facts` adds a second check: does this message tell somebody a private detail that the agent read, and that they have not been told before? The first time, the agent is asked to leave it out. If it insists, you get one window.

**It did not help in our test, so it is off.** In 20 jobs each with Claude Opus and Haiku, a private detail got out once without it and once with it (and once each in other words), and never when Claude was told to think about the recipient. It held 14 of these 40 jobs, always for some other detail, such as the dates for a hotel. Without a model it finds 29 of 30 copied details. [How it works, what it misses and all results](docs/OWN-RECORDS.md#what-a-message-says)

## What the plain install can't do

- **It verifies the destination, not your intent.** A compromised agent can still send unwanted content to someone you know.
- **It depends on your records being right.** If you copy an account from the same fraudulent email, the check passes.
- **It covers connectors, not the shell.** A script or `curl` can still send data, and so can a payment to a saved payee that the bank's tool identifies only by a number.

[All limitations, and how it decides](docs/OWN-RECORDS.md) · [Report a bypass](SECURITY.md)

## More

- [The full guard](docs/FULL-GUARD.md): `install --full` also checks commands, files, and whether you asked for the action at all. It stops more attacks and interrupts more often.
- [As a library or an MCP proxy](docs/OVERVIEW.md), for other agents.
- [Every test result](docs/EVIDENCE.md)

The repo is called `drawer`, the project is Errand. [MIT licence](LICENSE), made by [Eshita Kundu](https://eshita.dev).
