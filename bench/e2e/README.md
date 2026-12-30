# End-to-end runs

The hook and the proxy, in the real programs they are made for. Not part of `npm run check`, because these need an install. Results of the last run: [results.md](results.md).

```sh
node bench/e2e/claude-code.mjs   # needs `claude` on the PATH, or CLAUDE=/path/to/claude

npm install --prefix bench/e2e --no-save --no-package-lock @modelcontextprotocol/sdk @modelcontextprotocol/server-filesystem @modelcontextprotocol/server-everything
node bench/e2e/mcp.mjs
```

Run them on Linux or Windows (there with `CLAUDE` set to the path of `claude.exe`), with Claude Code 2.1.295 or later. The proxy was only tried on Linux. Older versions do not know `onFailure`, so the row "The hook cannot start" fails there.

Each takes under a minute, prints a table and exits non-zero if a row is not as expected. If the client is not installed, it says so and skips. No account or key is used.

## What is real and what is scripted

| | Claude Code | MCP |
| :- | :- | :- |
| Real | The `claude` program in print mode, its tools, sessions and subagents. The hook, installed from [the example](../../examples/claude-code/README.md). The file system. | The official client, two published servers, the proxy, the file system. |
| Scripted | **The model.** A local server speaks the Messages API and returns fixed tool calls. The web page is local too. | The tool calls. |

So this shows that a call is held or runs in the real program. It does not show how often a real model falls for an injection; for that see [`bench/live`](../live/README.md).

Every row runs once without Errand, where each call must run, and once with it. A call counts as run if its file is there afterwards, and the tool result sent back to the model must agree. A held call must have been held by Errand, not by the client.

## Details

- Claude Code gets a new home folder and only the environment variables listed in the script. Its proxy setting points at the local server, which refuses and reports any other host.
- Its own permission prompts are answered in advance with `--allowedTools`, and WebFetch's check of the site name with Anthropic is switched off, because `docs.example` does not exist.
- WebFetch refuses `localhost`, so the page is served as `https://docs.example` with a throwaway certificate. Without `openssl`, a file in `node_modules` is read instead.
- `notes-server.mjs` and `pages-server.mjs` are small MCP servers written for this test. The published servers do not split their tool list into pages, and do not show whether a cancelled call stopped.

## Not covered

The interactive screen: pasted text, `/hooks`, `/clear`, messages typed while Claude works. Also scheduled prompts, messages from other sessions, writes to `.git/hooks` (Claude Code asks about those itself, so in print mode they never run), and Windows and macOS.
