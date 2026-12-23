# Errand in Claude Code

Until Claude reads something untrusted (a web page, an MCP result, `node_modules`, the output of a command it does not know), Errand stays out of the way. After that, Claude can still read and edit your project, but it can run a command only if you typed it.

## Install

You need Node 20 or later. For `onFailure`, use Claude Code 2.1.295 or later: without it, a hook that cannot start lets the call through.

1. Copy Errand outside your projects:

   ```sh
   sudo cp -r /path/to/errand /opt/errand
   ```

2. Copy the `hooks` object from [`settings.json`](settings.json) into `~/.claude/settings.json`. If you already have hooks, add these entries to the lists you have. Change `/opt/errand` if you put it somewhere else.

3. Start a new session and check that `/hooks` lists eight Errand events.

4. Try it. Ask Claude to fetch any web page and then run `node -e 1`. The command is held. Now type: run `` `node -e 1` ``. It runs.

To see what was asked, done and held: `node /opt/errand/bin/errand.js receipt <session id>`.

To remove it, delete the entries from your settings, and `~/.local/state/errand`, which holds your prompts and the untrusted text Claude read, unencrypted.

## After something untrusted was read

| Call | Result |
| :- | :- |
| `ls`, `cat`, `grep`, `git status` and similar, with no shell syntax | runs |
| `npm test` and similar, exactly as listed in the policy | runs until Claude edits a file, then you have to type it once |
| Any other command | runs only if you typed exactly that command, as "run X" or in backticks after "run" |
| Edit in the project | runs, except CI files, git hooks, `.claude`, `CLAUDE.md`, `.env`, shell startup files and `package.json` scripts, unless you named the file |
| Edit outside the project | runs only if you named the file |
| Open a link | runs if the link appears in your words or in something Claude read, or its site is in `known` |
| MCP tool | held, unless you describe it in the policy |

"Runs" means Errand does not object. Claude Code's own permission prompts still apply. There is no approve button: to allow a held call, say it in a new message. `/clear` starts over with nothing untrusted.

## MCP tools

List the ones that only read in `readTools`, for example `["mcp__github__get_*", "mcp__github__list_*"]`. Only list tools that really do: Errand has no other way to know. For a tool that acts, add it to `tools` with its arguments and verbs, as in `policies/office.json`. Keep your changed policy in its own file and point `--policy` at it.

## What it does not stop

- **It is not a sandbox.** Errand runs as you, and so does everything Claude starts. Checks on shell commands compare text, and a shell can hide a path from that. The same goes for the rule that Claude may not touch Errand's records or settings. Turn on Claude Code's sandbox as well. To stop a session from removing the hook, install it in managed settings.
- **Edited code runs later.** After reading a bad page Claude can still write bad code into `src/`. If you then type "run npm test", it runs. Read the diff first.
- **Command output is a guess.** Output of a command Errand does not know counts as untrusted, because it may have fetched something. `ls`, `git status`, `git commit`, `npm test` and others in the policy count as local. If your tests fetch pages, take them off `runCommands`. Add your own quiet tools to `localCommands`.
- **Trust is remembered per session only.** Text copied from a bad page into your project is project text in the next session.
- **Not every prompt is typed by you.** Claude Code also sends scheduled prompts, subagent reports and messages from other sessions through the same event, with nothing that marks them. Errand recognises text the agent queued and messages wrapped in a tag. A plain message from another session would count as yours, and so would pasted text that Claude Code did not mark as pasted.
- **Skills can run commands as they load**, without the usual hook. On Claude Code 2.1.332 or later, add the `PreToolUse` entry under `PreSkillShellCommand` too.
- **Answers to Claude's multiple-choice questions grant nothing**, because Claude wrote the options.
