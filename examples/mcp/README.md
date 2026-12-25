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

After a restart with the same file, actions that already ran are not repeated. To ask for the same thing again, add a line or save the file again.

An application that already has the user's message can write it to the file itself.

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
- An argument your policy marks `"ask": true` is asked from the user on the client's own form, if it has one. The agent waits, and is not told what was typed. A decline, or another value, holds the call. A slip while typing is asked again, three times at most. After a hold, the agent cannot ask again until the user writes something new.
- With `--window`, that question opens in a small window of Errand's own, which neither the client nor the agent draws. It also works with clients that have no form. The page is served on this computer only, its address works once, and it never contains the value from the file. If it does not open in 10 seconds, the client's form is used, or the call stays held. A closed window is a no. A program running as you could still answer it, as it could change your policy.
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
