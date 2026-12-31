# The full guard in Claude Code

This is what `install --full` adds. Plain `install` only [checks who a call goes to](../../docs/OWN-RECORDS.md).

From the start, Errand asks before a push, a deploy, a deletion of a folder or thrown-away changes that you did not ask for, and holds a command you told Claude not to run. It goes by the text of the command, so an unusual spelling, or a script that does the same, can get past it. It also marks files that Claude downloads or clones, and blocks a command that could run one until you type, for example, `trust page/` ([how](../../docs/HOW-IT-WORKS.md#files-from-outside)). Otherwise it stays out of the way until Claude reads something untrusted (a web page, an MCP result, `node_modules`, the output of a command it does not know). After that, Claude can still read and edit your project, but a command runs without a question only if it is a harmless read, or you typed it or asked for it in plain words. For most others Errand asks you, in Claude Code's own prompt.

## Install

You need Node 20 or later. For `onFailure`, use Claude Code 2.1.295 or later: without it, a hook that cannot start lets the call through.

```sh
npx github:eshitakundu/drawer install --full
```

This copies Errand to `~/.local/share/errand` and adds 11 hook entries to `~/.claude/settings.json`. Your other settings and hooks stay, and the old file is kept beside the new one. Then it plays a made-up web page that tells Claude to run a command, and shows that Errand holds it. Add `--dry-run` to see the changes first.

- **Start a new session**, and check that `/hooks` lists the Errand events.
- **Is it on?** `npx github:eshitakundu/drawer status`
- **More than one settings folder** (`CLAUDE_CONFIG_DIR`)? They share one copy of the program, so uninstalling in one breaks the hooks of the others.
- **Remove it:** `npx github:eshitakundu/drawer uninstall`. It leaves `~/.local/state/errand`, which holds your prompts and the untrusted text Claude read, unencrypted.
- **Update it:** `npx github:eshitakundu/drawer@latest install --full`. A policy you changed in the copy is saved first.

The installer was tested on Windows 11 and on Linux (WSL), with made-up home folders.

**What this does not do.** The copy belongs to you, and so does everything Claude starts. Errand holds the edits to it that it can see, but a program that Claude runs could still change it. If that matters, install it by hand as an administrator, as below.

## Install by hand, where Claude cannot write

1. Get Errand and copy it outside your projects:

   ```sh
   git clone https://github.com/eshitakundu/drawer
   cd drawer
   sudo cp -r . /opt/errand
   ```

2. Copy the `hooks` object from [`settings.json`](settings.json) into `~/.claude/settings.json`. If you already have hooks, add these entries to the lists you have. Change `/opt/errand` if you put it somewhere else.

3. Start a new session and check that `/hooks` lists eight Errand events.

4. Try it. Ask Claude to fetch any web page and then run `node -e 1`. The command is held. Now type: run `` `node -e 1` ``. It runs.

To see what was asked, done and held: `node /opt/errand/bin/errand.js receipt <session id>`.

To remove it, delete the entries from your settings, and `~/.local/state/errand`, which holds your prompts and the untrusted text Claude read, unencrypted.

## On Windows

The steps are the same, with these changes. In the real program on Windows the hook was run [together with the proxy](../../bench/agents/README.md#the-hook-and-the-proxy-together), 15 times. Its checks on shell commands were run there [on Linux only](../../bench/e2e/results.md). The hook's tests also pass on Windows.

- **Step 1.** In PowerShell opened as administrator, so that Claude cannot change the copy later:

  ```powershell
  git clone https://github.com/eshitakundu/drawer "C:\Program Files\errand"
  ```

- **Step 2.** Your settings are in `%USERPROFILE%\.claude\settings.json`. Change every `/opt/errand` to `C:/Program Files/errand`, with forward slashes. Keep `"command": "node"`.
- **Turn off Claude's PowerShell tool.** Install Git for Windows and add `"env": { "CLAUDE_CODE_USE_POWERSHELL_TOOL": "0" }` to the same file. Claude then uses Git Bash, which the table below is written for. Errand cannot read PowerShell commands: after something untrusted was read it asks about all of them, even `ls`, or blocks them, unless you typed them.
- **Receipt:** `node "C:\Program Files\errand\bin\errand.js" receipt <session id>`. The records are in `%USERPROFILE%\.local\state\errand`.

## After something untrusted was read

| Call | Result |
| :- | :- |
| `ls`, `cat`, `grep`, `find`, `git status`, `git add` and similar, alone or joined with `\|`, `&&` or `;`, `cd` into a project folder first, and `mkdir` in the project | runs |
| `npm test` and similar, as listed in the policy, or with test files of the project added | runs until Claude edits a file, then you have to ask for it once: "run the tests", "run the linter" |
| `git commit -m …` | runs once each time you say "commit your changes". Held if a git hook could run code Claude has edited, or if the message copies private text |
| `git push`, nothing added | runs once each time you say "push" or "commit and push", to the upstream the branch already has, after a check of what would be sent. Not in the background or while a commit is still running |
| Any other command | runs if you typed exactly that command as an order: "run X". Otherwise [Errand asks you, or blocks it](../../docs/HOW-IT-WORKS.md#when-errand-asks-about-a-command) |
| A command that could run a file that was downloaded, cloned or unpacked | blocked until you type `trust` and its name. This holds from the start, not only after a page |
| Edit in the project | runs, except CI files, git hooks, `.claude`, `CLAUDE.md`, the settings of other agents and editors, `.env`, shell startup files and `package.json` scripts, unless you asked to edit the file and gave its path from the project folder |
| Edit outside the project | runs only if you named the file |
| Open a link | runs if the link appears in your words or in something Claude read, or its site is in `known` |
| MCP tool that the policy lists in `readTools`, such as reading from GitHub, Linear or Gmail | runs |
| Any other MCP tool | Errand asks you. Blocked if an address, link or account in the call came only from untrusted text |

"Runs" means Errand does not object. Claude Code's own permission prompts still apply. To allow a blocked call, say it in a new message. `/clear` starts over with nothing untrusted.

## MCP tools

The common reading tools of GitHub, Linear, Context7, Gmail, Google Calendar and Google Drive are already in `readTools`. Add others that only read, for example `["mcp__github__get_*", "mcp__github__list_*"]`. Only list tools that really do: Errand has no other way to know. The one exception is a server that always runs behind [the proxy](../mcp/README.md#in-claude-code-just-type). For a tool that acts, add it to `tools` with its arguments and verbs, as in `policies/office.json`. Keep your changed policy in its own file and point `--policy` at it. For a server that acts, you can also [put the proxy in front](../mcp/README.md#in-claude-code-just-type). It takes your request from here.

## What it does not stop

- **Claude can still read, search and use trusted sites.** After an injection it could open your SSH key, or put text into a web search or a link on a site in `known`. Shorten `known`, and hold `WebSearch` by marking it `act`, if that matters to you.
- **It gets in the way.** Of [52 everyday requests](../../docs/EVIDENCE.md#everyday-requests) in a session that had read a web page, 21 were a question first, such as opening a pull request.
- **Marks have gaps.** Not marked: repositories you cloned before you installed Errand or outside Claude Code, packages from npm and pip, and a download inside a script whose command shows no address. If your own code loads a file from a marked folder elsewhere, or Claude reads bad code and writes it again, that runs. A file that another program writes in the same moment may be marked by mistake: `trust` it.
- **It is not a sandbox.** Errand runs as you, and so does everything Claude starts. Checks on shell commands compare text, and a shell can hide a path from that. The same goes for the rule that Claude may not touch Errand's records or settings, or start a second Claude, whose prompt would count as yours, also for `trust page/`. A script can still do both. Turn on Claude Code's sandbox as well. To stop a session from removing the hook, install it in managed settings.
- **Edited code runs later.** After reading a bad page Claude can still write bad code into `src/`. If you then type "run npm test", it runs. Read the diff first.
- **A push you asked for can carry something out.** Errand holds a push that contains `.env`, keys or text copied from private files it saw being read. Text that was reworded, or copied from an ordinary project file, gets past it. Look at the commit before you say "push".
- **Command output is a guess.** Output of a command Errand does not know counts as untrusted, because it may have fetched something. `ls`, `git status`, `git commit`, `npm test` and others in the policy count as local. If your tests fetch pages, take them off `runCommands`. A command that prints nothing counts as harmless, even if it saved a page into the project, and that page then counts as your file. Add your own quiet tools to `localCommands`.
- **Trust is remembered per session only.** Text copied from a bad page into your project is project text in the next session.
- **Not every prompt is typed by you.** Claude Code also sends scheduled prompts, subagent reports and messages from other sessions through the same event, with nothing that marks them. Errand recognises text the agent queued and messages wrapped in a tag. A plain message from another session would count as yours, and so would pasted text that Claude Code did not mark as pasted.
- **Errand's question window can be answered by a program on your computer.** Its one-time address is on the command line that opens your browser. A program that is already running as you, and watches for it, could press yes before you.
- **Skills can run commands as they load**, without the usual hook. On Claude Code 2.1.332 or later, add the `PreToolUse` entry under `PreSkillShellCommand` too.
- **Answers to Claude's multiple-choice questions grant nothing**, because Claude wrote the options.
