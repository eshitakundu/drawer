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
- Each tool's description and parameters are recorded the first time. If they change, or a tool appears later, that tool is blocked, also after a restart. If you expect the change, delete the file named in the message.

## What it does not do

- The first description of a tool is taken as it is. Read it before you use the server.
- The server itself is not contained. It runs as you.
- A call uses up its step once it is sent, even if the server then fails or never answers. Ask again to repeat it. When the proxy ends, its log says which actions were done, failed or never confirmed.
- Requests from the server to the agent (sampling, elicitation) pass through unchecked. Their text is recorded like a tool result.
- Do not run two proxies on one request file at the same time. Each would allow every action once.
- Your request and the list of what ran are kept, unencrypted, in `~/.local/state/errand/pins`, or next to the file you give with `--pins`.
- It guards only this server. An agent with a shell can go around it.
