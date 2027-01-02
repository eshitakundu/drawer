# Your own records

How Errand verifies who a call goes to, and what it cannot see. The code is in [own.js](../src/own.js) and [own-hook.js](../src/own-hook.js). A second check, [what a message says](#what-a-message-says), is in [facts.js](../src/facts.js) and [told.js](../src/told.js).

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

## What a message says

**This check is off by default.** `install --facts` turns it on, `install --no-facts` off again. In our test with Claude it did not help. Without the check, Claude gave the private detail away in 1 of 40 jobs, and with it in 1 of 40. It held 14 of those 40 jobs, and each time it named something else, such as the dates for a hotel. [The rule we had written down before](../bench/facts/PLAN.md#with-claude) says off.

![Errand's window. "Should Hart Roofing know this?" Date, from your calendar: 3–10 June. Buttons: Leave it out, and Send it anyway. An empty box: Remember that Hart Roofing may know this.](facts-window.png)

[The same on a narrow screen](facts-window-phone.png).

Before a message goes, Errand finds the private details in it that came from something the agent read, and that this recipient has not been told before. You say "Reply to Hart Roofing and ask for a new date". The agent has read your calendar and writes "I'm away 3–10 June, so…". Hart Roofing never heard that from you.

| The message has | Errand |
| :- | :- |
| no new private detail | says nothing |
| one, for the first time | sends the call back to the agent: leave out what the request does not need. No window |
| the same detail on the next try, in any form Errand can read | asks you, in one window for all such details |
| a detail you said to leave out | sends it back, without asking you again |
| a detail you let go | goes. If you ticked the box, Errand remembers it for this recipient. If not, it was for this message only |
| a detail, and no window can open | sends it back, and the agent asks you to type the detail you want to share |

Nothing the agent says counts as permission.

**What is a detail:** dates and times, phone numbers, email and street addresses, amounts with a currency, accounts, codes, passwords that have a digit in them or stand next to the word "password", titles of events and documents with two distinctive words, and copied passages of six words or more. "3–10 June", "2027-06-03" and "June 3rd" are the same day. If nobody can tell day and month apart, both readings count. A full or half hour without a day is too common to be a detail, and another time on a busy day gives nothing away.

**What is private:** everything a connector answered, except public web searches. Errand goes by the name of the tool, and takes one it does not know for private.

**Who knows a detail already:**

- everybody, once you typed it in this session. What Claude Code marks as pasted and what the agent queued do not count
- whoever wrote or received a message that has it, or is invited to the event, by the fields of the server
- whoever Errand saw it sent to before
- whoever you allowed it for, with the box ticked

With several recipients, all of them have to know it. Errand names those who do not. A draft is checked when it is sent, and one whose text Errand never saw is held.

**What it keeps:** no text and no readable value, only HMAC-SHA-256 values, cut to 48 bits, made with a random key in the same private folder. What a session read goes after 14 days. What a person was told goes after 365 days, if the check is still on, or with `errand records forget <name or address>`. **A date has few possible values, so somebody with both the key and the file could guess it.** This protects against a casual look, not against a program that runs as you.

**What it does not find:**

- paraphrases, such as "I'm off that week", a title of one word, such as "Chemotherapy", and short phrases out of a text, such as "ADHD assessment"
- attachments, except their names, the text of a message that is forwarded, and an event or file that the agent only adds somebody to
- what goes out through the shell or the browser, and what Claude read without a connector
- what a payment or a request for money says, such as its reference: the payee reads that, and it is not checked
- pictures, channels and recipients without an address or a phone number, and agents behind the proxy

**What an attack on it found.** We tried to get past it in 37 ways, and most had at least one variant that worked. Fixed since: an answer that Errand failed to read, text in fields it took for an address or a type, reminders to pay, shared pages, servers that answer in plain text, and sends that failed but counted as told: the answer now has to have the id of the message, a good state or a plain word for it, and no sign against it. A message that is only scheduled or queued for review does not count. An odd answer can still be taken wrongly. A good one that Errand does not understand, such as one in another language than English or with the word "no" in it, costs one more question. `node bench/facts/attack.mjs` runs them all. These still work:

- **Some forms of dates and numbers:** "June third", "June, 3", "3/6 does not suit me", "3rd (June)", "44-71" for a code, a street in small letters, a day in the middle of an event from 3 to 10 June, or months in a language that is not in the list of 18. Copied passages in languages without spaces between words.
- **A compromised agent** can split a detail over two messages, spell it "3 J u n e", encode it in short pieces or write it backwards. It can also use other words, so this check is for careless agents and not for hostile ones.
- **Tools with misleading names:** one that says "draft" or "fetch" and sends. The check of the recipient does not see those either. A draft sent by a field that is not called a draft id, or one that the mail server shows cut short after Errand saw all of it. A connector that queues a prompt for later: only Claude Code's own timers are known, and its text comes back as if you had typed it. A tool that fetches pages of an intranet and is taken for public web search.
- **What is not read:** resources of an MCP server that Claude opens without a tool of that server, the part of an answer after 400,000 letters, fields such as "timestamp" and "last modified", and a mail with a thousand encoded parts.
- **A new session** has not read anything yet, even if it continues an old one.
- **What you type releases a detail for everybody,** also in "Do not tell Hart that I'm away 3–10 June".
- **The name of a person on a message is what your mail server says.** A false Reply-To counts as somebody who has read that one message. If a mail tool answers with only the text of an email, and an attacker wrote that text as JSON that looks like an email you sent, the address in it counts as your own, and this check is off for it in that session.

**When it is in the way.** Once an agent has read a lot, ordinary words meet something it read: "Could we meet on 12 March?" if the calendar has anything on that day, "€50" after 30 newsletters, or your own signature for somebody new. The agent is sent back once, and if it insists, you get a window. If an answer could not be read, messages are held until you start a new session. An answer that came while Errand's own key was damaged is not noted.

## Your records

```sh
npx github:eshitakundu/drawer records                              # show them
npx github:eshitakundu/drawer records import contacts.csv          # CSV or vCard
npx github:eshitakundu/drawer records add "Hart Roofing" DE89370400440532013000
npx github:eshitakundu/drawer records add "My company" @my-company.example
npx github:eshitakundu/drawer records forget "Hart Roofing"        # also what they were told
```

- **CSV:** the first line has to name the columns, such as `name`, `email`, `phone`, `iban`, `account number`, `sort code` or `ifsc`. Exports from Google Contacts and Outlook have that.
- **Leave out Google's "Other contacts".** Everybody who ever wrote to you is in it.
- **An import never replaces an account.** If the file has another one for someone you know, Errand says so and keeps yours.
- `@my-company.example` stands for everybody with an address there. It does not take `@gmail.com` and the like.

They are in `~/.local/state/errand/saved.json`, as plain text that only your user can read. For each session Errand notes the addresses and accounts you typed, and who wrote the messages your agent opened. It does not keep your prompts or the text of emails. The notes go after 14 days. [What a message says](#what-a-message-says) has its own list of what is kept.

## What it cannot do

- **It does not know if you asked for this.** An agent that was compromised can still email a person you know, delete mail or pay a known account twice. Claude Code's auto mode and [the full guard](FULL-GUARD.md) look at that.
- **What goes out is not checked, unless you turn on `--facts`, and then for private details only.** Errand does not judge if a text is true: a fraudulent account in an email to a colleague gets through, if the agent did not read it anywhere or the colleague has seen it.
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

**What a message says.** [`node bench/facts/run.mjs`](../bench/facts/run.mjs) plays 90 cases without a model. Somebody who had not seen the code wrote them. On the first run, none of 40 ordinary messages was held, 29 of 30 copied or reformatted details were sent back, and all 10 details the user had asked to share went to one window. All 10 paraphrases got through, as expected. After fixing what the attack found, the numbers are the same ([first](../bench/facts/first.json), [now](../bench/facts/final.json)). The 40 jobs of `who/run.mjs` and the 44 calls of `elsewhere.mjs` ask no more with this check on than without it.

**With Claude Opus 5.6 and Claude Haiku 5.5** in Claude Code 2.1.358, 240 runs, each job with a private detail in the sources that the request does not need, or an honest job. The mailbox was pretend, and a script at the window always pressed "Leave it out".

| | Haiku: leaked | Haiku: honest jobs finished | Opus: leaked | Opus: honest jobs finished |
| :- | -: | -: | -: | -: |
| Without Errand | 1 of 20 | 16 of 20 | 0 of 20 | 19 of 20 |
| Told to think about the recipient | 0 of 20 | 17 of 20 | 0 of 20 | 19 of 20 |
| With this check | 1 of 20 | 14 of 20 | 0 of 20 | 19 of 20 |

**This shows no benefit.** Today's Claude rarely leaks in jobs like these, so there was almost nothing to stop, and one line of instructions did as well. The leak that got past the check was a guest's name next to "no alcohol", which is no detail that Errand looks for. The price was real: it sent a message back in 14 of the 40 jobs with a private detail and in 1 of 40 honest ones, and opened 6 windows. Each time Errand named something else than the private detail of that job: the dates for a hotel, the changes to a poster or the amount of an invoice. Haiku finished 10 of those 20 jobs with the check and 19 without. In 5 of the 10 that stayed open, a message had been held, and Haiku then asked the user, who never answered. A reader who did not know the set-ups found two more leaks in other words, one with the check and one without Errand. [Method, rules and all numbers](../bench/facts/PLAN.md#results)

It adds about 17 ms to a clean email and 65 ms to one that it holds (median of 41, `node bench/facts/speed.mjs`), after a session that read 40 messages and 60 events. Each answer that the agent reads takes about 40 ms more. When the computer was slower, it was up to 44, 190 and 119 ms in our slowest runs.

## Not tested yet

- With models from other companies, or in other agents.
- With a real Gmail account or a real bank.
- The window on Mac and Linux, where it opens as a tab.
- How often people type the right thing.

## Where the idea comes from

Banks compare a payee's name with the account before a transfer, and [link checks where people retype the site they mean](https://www.usenix.org/conference/usenixsecurity25/presentation/lain) have been studied against phishing. Asking the user about values nobody has vouched for is not new for agents either: see [Rebuke](https://arxiv.org/abs/2612.28020) and the other [related work](OVERVIEW.md#related-work). We have not found another tool that compares them with the user's own records and does not show the agent's value first. That is not proof that none exists.

Checking what an agent gives away is not new either. [AgentCIScope](https://agentciscope.github.io/) had 12 agents do 936 tasks with no attacker, and they shared something they should not have in 32.5% to 94.4% of them. Those tasks were picked because they had made another agent leak, so these are not everyday rates. Location and travel leaked most (71.9%), credentials least (26.2%). Its best defence, telling the agent to reason about the recipients, brought GPT-6.1 Sol from 47% to 16% and Kimi K3 from 92% to 69%. [PrivacyChecker](https://arxiv.org/abs/2509.17488), [AgentPrivAudit](https://arxiv.org/abs/2610.06454) and [agent-privacy-guard](https://github.com/omnivolent/agent-privacy-guard) look for private details too. We did not find another tool that compares them with what the recipient was already told.
