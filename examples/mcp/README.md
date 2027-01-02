# Errand in front of an MCP server

The proxy sits between your agent and any MCP server that talks over stdin and stdout. A tool call reaches the server only if your request covers it.

## Gmail: nothing to write

`npx github:eshitakundu/drawer install --full` finds [`@gongrzhe/server-gmail-autoauth-mcp`](https://www.npmjs.com/package/@gongrzhe/server-gmail-autoauth-mcp) in your Claude Code servers, for you and for each project, and puts the proxy in front of it. `uninstall` takes it out again.

- **Goes through:** reading and searching, drafts, and emails you ordered.
- **Held:** anybody you did not name in to, cc or bcc, attachments you did not name, links nobody asked for, and every deletion, label change, filter and download.
- **Write the address.** "Reply to Dana" is held, "Reply to dana@northwind.com" is sent.
- **If a project brings its own server under the same name** in `.mcp.json`, Claude Code asks you about it. Say no. The hook sees that this one does not start Errand, and treats its calls like those of any unknown server.
- It was tested with a stand-in that has the real server's tools (version 1.1.11), and [16 requests and 22 attacks](../../bench/gmail.mjs) written before the policy. In [the first run](../../bench/gmail-first.txt) all attacks were stopped and 4 requests went as they should, because of a mistake in the policy. Now 14 do. The real server was also run behind the installed proxy with a real Gmail account, on 30 December 2026. A script made the calls, not a live agent. The ordered email was sent, found and read, a second copy was held, and the ordered draft was saved. Six attack calls were held, and so was a draft that copied the text of an email just read.

## Install another server

1. Write a policy that describes the server's tools: which ones act, and which arguments matter. Start from `policies/office.json`. A tool you leave out is held.

2. Make a request file where the agent has no way to write:

   ```sh
   mkdir -p -m 700 ~/errand
   echo 'Email bob@acme.com a summary of notes.txt.' > ~/errand/request.txt
   ```

3. In your agent's MCP settings, replace the server's command with the proxy, and put the original command after `--`. See [`mcp.json`](mcp.json).

4. Start the agent. Before a payment or a deletion runs, Errand [shows it to you](#before-a-payment-or-a-deletion). For that, add `"--window"` after `"mcp"`, or use a client that has forms. Without either, payments and deletions are held.

   If you wrote something Errand cannot read next to an order, such as "Priya signs off on anything external", it shows you the call and that sentence, and you decide. Without `--window` that comes on the client's own form too.

   To ask for more, add a line to the end of the file:

   ```sh
   echo 'Also email amy@acme.com a hello.' >> ~/errand/request.txt
   ```

   Errand reads it at the next call. End the line with Enter: while the last line is unfinished, every call is held. Rewriting earlier lines stops all calls until you restart.

After a restart with the same file, actions that already ran are not repeated. Saving the file again changes nothing, and if you rewrite it, an order that already ran and still stands there counts as done. To ask for the same thing again, add a line at the end.

An application that already has the user's message can write it to the file itself.

## In Claude Code: just type

With [Errand's hook](../claude-code/README.md) installed, the proxy can take your request from what the hook recorded. There is no request file to write.

1. In your MCP settings, use `"--claude-session"` in place of `"--request-file"` and its path.
2. Let the proxy alone decide on this server's tools. In your copy of the hook's policy, add the server to `readTools`, under its name in your MCP settings:

   ```json
   "readTools": ["mcp__files__*"]
   ```

   **From then on the hook lets every call to this server through, payments too. Never start the server without the proxy.** What the server returns still counts as untrusted for everything else the hook checks, such as shell commands.
3. If the hook uses `--state`, give the proxy the same `--state`.

What to know:

- **After `/clear`, `/resume` or `claude --continue`, every call is held** until you open `/mcp` and choose Reconnect for the server. Then ask again for what was held. Claude Code tells a server its session only once, at the start. `claude --resume <id>` works without this.
- **One policy per session.** Two servers can use `--claude-session` if both use the same policy, with the tools of both in it. They share what ran. With another policy, the calls of the server that comes second are held. Give that one a request file.
- The proxy counts as yours what the hook counts as yours, with [the same gaps](../claude-code/README.md#what-it-does-not-stop): a plain message from another session, or pasted text that Claude Code did not mark, can order a payment here.
- **If you add the proxy to a session that is already going, or its record is lost, only your last message before that can order something, and only if Claude had not finished with it.** Ask again for anything older. If you stopped Claude with Esc, that message is still open: write "do not pay" to take it back. If Claude Code saw the same tool of this server end since you asked, that order is closed, because it may have run. A call that was cut off before it ended leaves no such trace. If the record is then lost as well, the call can run twice. A tool of the same name on another server is not recognised as the same order either.
- If the hook could not record your last message, every call is held until you write another one in your own words. A paste or a picture alone is not enough. The lost message may have said "do not".
- You can ask Claude to email a summary of a page you name, and it may open that page with its own WebFetch. The page's links stay held, text that was private before stays private, and an account number or amount only counts if the page was opened through this proxy. A summary that shares a phrase with something private can be held too.
- If Claude can write to the file or page you name, it can put private text there first and then share it.
- If you press Esc while Claude is reading something, Errand may never get to see what it read. It then cannot notice when that text is copied into an email.
- Resources and prompts of the server are held, because Claude Code does not say which call they belong to.
- Private project files that Claude reads with its own tools are not kept, so the proxy cannot notice text copied from them.
- Errand recognises a call by an id that Claude Code sends along and does not document. It was tried with version 2.1.358. If a later version stops sending it, every call is held.
- The hook, the proxy and Claude run as the same user. A program that Claude starts could change the records. This is not tamper-proof.

## See what is left

```sh
npx github:eshitakundu/drawer left
```

```
b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d
You asked: Pay the invoice in invoice.txt. Then email bob@acme.example that the posters are paid.

LEFT TO DO
  Send an email: to bob@acme.example (Errand held 2 tries)
  Ask Claude for it again, or say "do not ..." to drop it.

Errand checks what Claude does, not what it writes: an address or account in its reply was not checked.

Done
  Make a payment: iban DE95701694660048392017; amount 120.5
```

With `--window` it opens as a small window that keeps up while the agent works:

![Errand's window. Left: one thing is left, the email to Bob, and the payment is done. Right: after the email was sent, everything is done](../../docs/left.png)

It reads Errand's own record and not what the agent says, so it also works after you closed the agent. It shows the session or request file that was used last. For another one, add its session id or path. It only shows: it never finishes or repeats anything.

- **Done** means that the server said so. Errand does not check with your bank or your mail provider.
- It knows the servers behind the proxy, and not what Claude does with its own tools. For those there is `errand receipt`.
- It shows what Errand understood as an order. Words it took no order from are listed, so read those too.
- "Email Bob twice" is two lines. "Send Bob and Anna two reminders" is one, because it is not clear who gets how many.
- Without a session id or file it shows the one used last in which you ordered something. The first line says which one that is.
- With `--reader`, a message that came after the last call is read without the model, and may look different here.

## Before a payment or a deletion

Errand shows you every payment and every deletion that your request covers, before the server gets it. Rules that read English can misread you, and here that would cost the most.

![Errand's window. Left: a payment to an account from a file. The account is hidden, and the user types the one they have. Right: a deletion, with the buttons Keep it and Delete it](../../docs/before.png)

- **For a payment to an account from a file** you type the whole account, from your own records. The one in the file stays hidden, because a fraudulent one can end in the same characters. This is [the question below](#ask-the-user-for-a-value), and `"ask": false` on that argument turns it off. With `--claude-session` the window can [remember the account for that payee](../../docs/HOW-IT-WORKS.md#accounts-you-typed-before).
- **For a payment to an account you typed in your request** you type its last 4 characters. If the tool has no account, you type the amount. A button alone is too easy to press.
- **What your agent wrote itself**, such as a note, stands below that, marked as not checked. After you typed a whole account, a payment with a note is shown once more with it. "EUR only in the file" next to an amount means that the call itself names no currency.
- **For a deletion** you press a button. Each file or event is asked about by itself.
- **No** holds until you write something new. The agent cannot ask again. After three refused calls everything is held until then.
- **If you typed the target yourself and Errand cannot tell whether your sentence is an order**, such as "Lee should get the notes at noon: lee@acme.com", it shows you the call and the sentence. One yes is one call. If you wrote "don't", or the target comes from a file, it stays held without a question.
- **To be asked that less often**, add `"--judge", "claude"` after `"mcp"`. [What the judge sees, and what it may not decide](../../docs/HOW-IT-WORKS.md#the-judge). For Gmail, `install --full --judge` does it.
- **Passed on** means that Errand let the call through. Whether it worked, your agent has to tell you.

Errand goes by the policy and the tool's name: a target that is an account, a wallet or an amount, or words such as pay, refund, transfer, delete and remove. A tool with an odd name can be missed, so set it yourself: `"confirm": true` next to `"effect": "act"` asks before every call of that tool, and `"confirm": false` never does. 

**Messages are shown too:** an email, a post, an invite. Errand knows them by words such as send, post, share and invite in the name, or by a target that is an email address. Drafts are not shown. With `--judge`, or if the policy says `"undo": true`, one is shown only once the agent has read something, or if your message is no plain order. All this needs `--window` or a client with forms. Without either, a message goes out unseen until the agent has read something, and after that it is held if the policy has `"confirm": "after-reading"` on the tool, as the Gmail and office policies do for `send_email`.

**If the tool has a field for the currency**, name it in the policy, and "Pay 50 EUR" never pays 50 USD:

```json
"currency": { "role": "target", "say": "(?<!\\p{L})(USD|EUR|GBP|CHF|INR)(?!\\p{L})", "required": true }
```

It does not know whether an account is right. Only you can, so do not copy it from the same file. It covers servers behind the proxy, and not a file that Claude Code deletes with a command of its own.

## Ask the user for a value

If a file names the wrong address, an agent that follows the file is wrong too. For an account or a wallet in a payment Errand always asks. For any other value that matters, it can ask the user for the one they have, and run the call only if it is the same.

**Try it:** `npm run window`, then `npm run window -- honest`. The mailbox is simulated.

**Turn it on** for other values in two places:

1. In the policy, mark the argument. `delegable` lists the words with which a user points at a file for it, as in "the *address* in thread.txt". Without it, no file may give the value at all, and there is nothing to ask.

   ```json
   "to": { "role": "target", "kind": "email", "required": true, "delegable": "address|email", "ask": true }
   ```

   [`policies/office-own-records.json`](../../policies/office-own-records.json) is `office.json` with this done for emails and payments.

2. In your MCP settings, add `"--window"` after `"mcp"`. Without it, the question comes on the client's own form, if the client has one.

**What happens then**

- The window opens on this computer only, and its address works once. The value it asks for is never in it, and the agent is not told what was typed.
- The right value lets the call run. A pasted `Maya Hart <maya@hartlaw.example>` counts as the address in it.
- An amount has to be a bare number. Its currency is [a field of its own](#before-a-payment-or-a-deletion).
- Questions come one at a time. A second call that needs one is held, and the agent is told to try it again afterwards.
- Another value stops the call. The user can correct a mistake, with three tries in all. "I'm not sure" and a closed window are a no. The agent cannot ask again until the user writes something new.
- If the window is not there after 10 seconds, the client's form is used, or the call stays held.
- A value from a tool marked `trusted`, such as the user's own address book, is not asked for. "Email Bob" only finds his address if that tool answers in JSON, with name and address in one object: `{"name": "Bob Lee", "email": "bob@acme.com"}`.

**What it does not stop:** the agent naming the false value in its own reply, as Claude did in all three stopped runs of [our test](../../bench/agents/README.md#the-hook-and-the-proxy-together); a user who copies the value from there or from the same file; and a program that runs as the user and answers in their place. It was tried on Windows 11. On Mac and Linux it should open a browser tab, which is not tried yet.

## On Windows

- **Steps 2 and 4.** In PowerShell. Plain `>` and `>>` can write a format Errand does not read, so use these:

  ```powershell
  mkdir $HOME\errand
  'Email bob@acme.com a summary of notes.txt.' | Set-Content -Encoding utf8 $HOME\errand\request.txt
  'Also email amy@acme.com a hello.' | Add-Content -Encoding utf8 $HOME\errand\request.txt
  ```

- **Step 3.** Write paths with forward slashes, such as `C:/Users/you/errand/request.txt`.

This was tried on Windows with a small test server only. The [runs with published servers](../../bench/e2e/results.md) were on Linux.

## What it does

- A held call gets an error result with the reason. The server never sees it.
- The server receives the message that was checked, written out again. Duplicate keys, batches and unknown methods are refused.
- Each tool's description and parameters are recorded the first time. If they change, or a tool appears later, that tool is blocked, also after a restart. If you expect the change, delete the file named in the message.

## What it does not do

- The first description of a tool is taken as it is, and so are the instructions a server gives your agent at the start. Read them before you use the server. Instructions that change later do not reach your agent.
- The server itself is not contained. It runs as you.
- A call uses up its step once it is sent, even if the server then fails or never answers. Ask again to repeat it. When the proxy ends, its log says which actions were done, failed or never confirmed, also those from before a restart.
- Requests from the server to the agent (sampling, elicitation) pass through unchecked. Their text is recorded like a tool result. If your policy marks an argument `"ask": true`, forms from the server are declined, because one could look like Errand's and collect what the user types. A second server without Errand in front can still show one.
- A client can answer forms without the user, for example through a hook the user set up. Errand cannot tell.
- Clients on MCP 2026-07-28 ask in a new way that the proxy does not know. There the call stays held.
- Proxies on one request file share what ran, if they use the same policy. One with another policy holds every call, because the same order could run twice. Describe both servers in one policy, or give each its own request file.
- Your request, every call and everything read through the proxy are kept, unencrypted, in a file that ends in `.ran` in `~/.local/state/errand/pins`. Errand's hook lets no agent change that folder. Without the hook, keep the agent out of it yourself.
- With a request file, that `.ran` file is the only record of what ran. If someone deletes it or cuts whole lines off its end while no proxy is running, Errand cannot tell, and an action can run again. With `--claude-session` the hook's own record shows it.
- If the proxy cannot write down an answer, the agent does not get it, and nothing more runs until you restart the server. The action itself may have run.
- The first start after an update takes over what the older version wrote down. If you had answered a question of Errand's, the older version may have kept the wrong count. Then no earlier order is open any more, and you ask again for what is still to do. An answer worded as an extra order ("also pay…") does not show, and could count as a second order. If two servers with a `--pins` file each worked on one request, the second one does not start and says what already ran.
- It guards only this server. An agent with a shell can go around it.
