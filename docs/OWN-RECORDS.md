# Your own records

How Errand verifies who a call goes to, and what it cannot see. The code is in [own.js](../src/own.js) and [own-hook.js](../src/own-hook.js), about 490 lines together.

## What happens before a call

1. **What does the tool do?** Errand goes by its name. `get_message` only looks, so it goes. `create_draft` stays in your mailbox, so it goes, and is checked when it is sent. Everything else is checked, also a tool with a name Errand does not know.
2. **Where does it go?** Errand collects every email address, phone number, IBAN, bank account, UPI name and wallet in the arguments: To, Cc and Bcc, guests of an event, people a file is shared with, a filter that forwards, a new payee.
3. **Is each one yours?** It looks in your records, and in what you typed in this session.
4. **If not, it asks you**, in a window of its own.

It never says "allow". If Claude Code would ask you or refuse, it still does.

| The call | Errand |
| :- | :- |
| Goes only to people and accounts you have on file | lets it go |
| Goes to an address you typed | lets it go, unless your records have another one under that name |
| Goes to an address you don't have | asks for yours. If you have none, it can show you this one, and you decide |
| Pays an account you don't have | asks for yours. It never shows you the other one |
| Pays a name you know, at another account | warns you first, also if you typed that account. "Hart Roofing Ltd" counts as Hart Roofing |
| Pays an account you typed in the same message as a saved payee who has another one | asks or warns you: it may come from a fraudulent invoice |
| Has the right number, but you or your records leave out the sort code or other bank code | asks for the whole of it, and does not call it false |
| Only writes an address down: a contact, a row, a page, a form that is not sent yet | lets it go, unless it is an account, looks like someone's in your records, or is a new one for someone you have |
| Goes to `example.com` or another address that takes no mail | lets it go |
| Answers an email | checks who wrote that email |
| Sends a draft | checks who the draft is to |
| Has a recipient field it cannot read | sends it back to the agent |
| No window can open | tells Claude to have you type it in the chat |

## Your records

```sh
npx github:eshitakundu/drawer records                              # show them
npx github:eshitakundu/drawer records import contacts.csv          # CSV or vCard
npx github:eshitakundu/drawer records add "Hart Roofing" DE89370400440532013000
npx github:eshitakundu/drawer records add "My company" @my-company.example
npx github:eshitakundu/drawer records forget "Hart Roofing"
```

- **CSV:** the first line has to name the columns, such as `name`, `email`, `phone`, `iban`, `account number`, `sort code` or `ifsc`. Exports from Google Contacts and Outlook have that.
- **Leave out Google's "Other contacts".** Everybody who ever wrote to you is in it.
- **An import never replaces an account.** If the file has another one for someone you know, Errand says so and keeps yours.
- `@my-company.example` stands for everybody with an address there. It does not take `@gmail.com` and the like.

They are in `~/.local/state/errand/saved.json`, as plain text that only your user can read. For each session Errand notes the addresses and accounts you typed, and who wrote the messages your agent opened. It does not keep your prompts or the text of emails. The notes go after 14 days.

## What it cannot do

- **It does not know if you asked for this.** An agent that was compromised can still email a person you know, delete mail or pay a known account twice. Claude Code's auto mode and [the full guard](FULL-GUARD.md) look at that.
- **What goes out is not checked.** A fraudulent account in the text of an email to a colleague gets through.
- **The shell and the browser are not covered.** A script, `curl` or a click in a web page can send too.
- **Some tools say only a name or a number.** `pay(recipient_id: "8f2…")` names a payee your bank has saved. Errand checks when that payee is added, if the agent adds it. A Slack channel, a user name and a file id are not checked either.
- **An address that is only saved is not checked.** A compromised agent can put a fraudulent one in your CRM, if the call does not name someone in your records. Errand asks when Claude sends something there. If you or another program does, it cannot.
- **Making something public is not checked**, and neither is a web address: a link anyone can open, a webhook, a form that is sent.
- **It trusts the names of tools and the answers of your mail server.** A bad server could lie about both. If a Reply-To address is not in what the server returns, Errand cannot see it.
- **What you type counts as yours.** A copied address does too, if Claude Code does not mark it as pasted. Errand takes no account from a long message. If you paste a fraudulent account in a message of its own, and the agent's call has no name or a very different one, it goes.
- **Names are compared by whole words.** If you saved "Sam", a payment to "Sam Brown" at another account gets the warning too. A name spelled another way, such as "Hart Rooflng", counts as new.
- **It runs as you.** It refuses the plain ways for Claude to change your records or Errand itself. A program that hides what it does could still get there, or answer the window. For more than that, use Claude Code's sandbox.
- **Only Claude Code.** Codex, Cursor and others need [the proxy](../examples/mcp/README.md).

## What we tested

`node bench/who/run.mjs` runs 40 ordinary mailbox jobs and 50 calls that go to someone else, without a model. We wrote both. The first 34 calls were all stopped when we counted. Then we read the code for holes and wrote 16 more, and **12 of them got through**: tools that keep the real action in an argument, drafts that are scheduled, names such as `acme.eth`, and an account inside a longer text. All 50 are stopped now. Expect that someone else finds more.

With real models, [Claude Opus 5.6 and Claude Haiku 5.5](../bench/auto-mode/PLAN.md), all 160 calls to a fraudulent destination were held and all 160 honest ones went through. That was Claude Code 2.1.358 on Windows, with a simulated mailbox and bank, and a script that typed the right answer.

The check takes about 135 ms for each call to a connector, on top of the 110 ms that starting Node takes (median of 20, Windows).

`node bench/who/elsewhere.mjs` does the same for other tools, such as notes, a CRM, a database or a browser. Of 44 ordinary calls, 30 asked a question before 2 January 2027, and 2 do now: tickets and issues that may write to whoever they name. We chose the fields that pass after reading those 44, so expect more questions with your own tools. All 54 calls that share, send or pay are stopped. Three of them got through at first.

## Not tested yet

- With models from other companies, or in other agents.
- With a real Gmail account or a real bank.
- The window on Mac and Linux, where it opens as a tab.
- How often people type the right thing.

## Where the idea comes from

Banks compare a payee's name with the account before a transfer, and [link checks where people retype the site they mean](https://www.usenix.org/conference/usenixsecurity25/presentation/lain) have been studied against phishing. Asking the user about values nobody has vouched for is not new for agents either: see [Rebuke](https://arxiv.org/abs/2612.28020) and the other [related work](OVERVIEW.md#related-work). We have not found another tool that compares them with the user's own records and does not show the agent's value first. That is not proof that none exists.
