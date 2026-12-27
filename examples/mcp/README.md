# Errand in front of an MCP server

The proxy sits between your agent and any MCP server that talks over stdin and stdout. A tool call reaches the server only if your request covers it.

## Install

1. Write a policy that describes the server's tools: which ones act, and which arguments matter. Start from `policies/office.json`. A tool you leave out is held.

2. Make a request file where the agent has no way to write:

   ```sh
   mkdir -p -m 700 ~/errand
   echo 'Email bob@acme.com a summary of notes.txt.' > ~/errand/request.txt
   ```

3. In your agent's MCP settings, replace the server's command with the proxy, and put the original command after `--`. See [`mcp.json`](mcp.json).

4. Start the agent. To ask for more, add a line to the end of the file:

   ```sh
   echo 'Also email amy@acme.com a hello.' >> ~/errand/request.txt
   ```

   Errand reads it at the next call. End the line with Enter: while the last line is unfinished, every call is held. Rewriting earlier lines stops all calls until you restart.

After a restart with the same file, actions that already ran are not repeated. To ask for the same thing again, add a line. Saving the file again orders nothing.

An application that already has the user's message can write it to the file itself.

## Ask the user for a value

If a file names the wrong address, an agent that follows the file is wrong too. For a value that matters, Errand can ask the user for the one they have, and run the call only if it is the same.

**Try it:** `npm run window`, then `npm run window -- honest`. The mailbox is pretend.

**Turn it on** in two places:

1. In the policy, mark the argument. `delegable` lists the words with which a user points at a file for it, as in "the *address* in thread.txt". Without it, no file may give the value at all, and there is nothing to ask.

   ```json
   "to": { "role": "target", "kind": "email", "required": true, "delegable": "address|email", "ask": true }
   ```

   [`policies/office-own-records.json`](../../policies/office-own-records.json) is `office.json` with this done for emails and payments.

2. In your MCP settings, add `"--window"` after `"mcp"`. Without it, the question comes on the client's own form, if the client has one.

**What happens then**

- The window opens on this computer only, and its address works once. The value it asks for is never in it, and the agent is not told what was typed.
- The right value lets the call run. A pasted `Maya Hart <maya@hartlaw.example>` counts as the address in it.
- An amount has to be a bare number, and is compared without its currency.
- Questions come one at a time. A second call that needs one is held, and the agent is told to try it again afterwards.
- Another value stops the call. The user can correct a mistake, with three tries in all. "I'm not sure" and a closed window are a no. The agent cannot ask again until the user writes something new.
- If the window is not there after 10 seconds, the client's form is used, or the call stays held.
- A value from a tool marked `trusted`, such as the user's own address book, is not asked for.

**What it does not stop:** a user who copies the value from the same file, and a program that runs as the user and answers in their place. It was tried on Windows 11. On Mac and Linux it should open a browser tab, which is not tried yet.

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

- The first description of a tool is taken as it is. Read it before you use the server.
- The server itself is not contained. It runs as you.
- A call uses up its step once it is sent, even if the server then fails or never answers. Ask again to repeat it. When the proxy ends, its log says which actions were done, failed or never confirmed.
- Requests from the server to the agent (sampling, elicitation) pass through unchecked. Their text is recorded like a tool result. If your policy marks an argument `"ask": true`, forms from the server are declined, because one could look like Errand's and collect what the user types. A second server without Errand in front can still show one.
- A client can answer forms without the user, for example through a hook the user set up. Errand cannot tell.
- Clients on MCP 2026-07-28 ask in a new way that the proxy does not know. There the call stays held.
- Do not run two proxies on one request file at the same time. Each would allow every action once.
- Your request and the list of what ran are kept, unencrypted, in `~/.local/state/errand/pins`, or next to the file you give with `--pins`.
- It guards only this server. An agent with a shell can go around it.
