# Crewdeck

Crewdeck splits a goal into assignments for Claude Code and Codex. Employees work in parallel, the orchestrator checks their work, and you review one combined diff.

Crewdeck runs the CLIs already installed and signed in on your computer. It has no account, no telemetry, and never downloads code at runtime.

## Install

The existing installer predates orchestration. Use `npm start` for the current app or rebuild with `npm run dist`.

Run `Crewdeck-Setup-1.0.0.exe` from `release/`. It installs for your user only (no admin rights needed) and adds Start menu and desktop shortcuts.

The installer is not code-signed yet, so Windows SmartScreen will warn on first run: choose **More info → Run anyway**.

You need at least one of:

```powershell
npm install -g @anthropic-ai/claude-code   # then run `claude` once to sign in
npm install -g @openai/codex               # then run `codex` once to sign in
```

## Use

1. **Open a project folder.** For edits, open the top of a Git repository with a checked-out branch and at least one commit. Questions can run in any folder.
2. **Send a goal** in Team chat. Claude is the default orchestrator. It reads the project, plans assignments and checks each result. Edit an agent on the canvas to make it the orchestrator. Only a solo orchestrator also takes assignments.
3. **Review assignments.** Change the employee or title, expand the instructions to edit acceptance criteria, file paths and prerequisites, or remove an assignment. Empty file lists mean read-only work. Choose **Start work**. The project’s **Job settings** can skip this approval. Applying changes always needs your decision.
4. **Follow the work.** Up to three assignments run together. Shared paths run in sequence. Each editing assignment has a private Git worktree. Accepted changes merge into a private job branch before dependent work starts. Read-only assignments pass answers to dependants. The canvas shows active assignments. Open a card for its diff and review notes.
5. **Review the result.** The orchestrator can request changes. Merge conflicts also trigger a retry on the latest combined work. After three total attempts, review the notes and revise the goal. Blocked and unaccepted work stays out of the combined diff. For partial jobs, check what was accepted before deciding whether to apply.
6. **Review changes** opens the combined diff. **Apply to my folder** merges the job into the original branch. **Discard** removes the private copy and branch. Removing an applied copy keeps the merged work.

Use `@codex` to ask an agent directly. For a discussion instead of assignments, choose one to three debate rounds under **Job settings**. Debate defaults to Off in new projects. Existing projects retain their saved round count. Direct answers and debates are read-only. **Build this with…** can turn a finished answer into a separate, reviewable build.

Drag agents on the canvas and double-click to edit their command, model or color. Add another employee with **Add agent**. The project brief accompanies every task.

## Safety

- **Read-only by default.** Claude runs with `--permission-mode default` and Codex with `--sandbox read-only`.
- Editing runs use Claude `acceptEdits` or Codex `workspace-write` in private worktrees. Expected paths guide scheduling and do not restrict writes within the copy. Inspect the whole diff. Crewdeck never uses bypass or full-access modes.
- Agent commands are checked before they run: program names or paths only, with no shell operators, quotes or flags.
- **Builds never touch your folder until you apply them.** Applying is refused while you have uncommitted changes, and a conflict is undone completely, so your folder stays as it was. Nothing is pushed. Builds need a git repository with at least one commit, opened at its top folder.
- **Claude budget** covers planning, work, reviews and the report, including retries. Concurrent Claude calls share the remaining allowance. The CLI can overshoot on a final turn. Codex doesn't report cost and is outside this cap.
- Each run stops after 20 minutes. *Stop* ends every agent and its child processes.
- Chats (`crewdeck.db`), builds (`worktrees`) and the error log (`errors.log`) are stored in `%APPDATA%\Crewdeck`, never in your project. *Copy diagnostics* on the home screen copies the version and recent errors; nothing is sent.

## Develop

```powershell
npm install
npm start                          # build the UI and open the app
npm start -- C:\path\to\project    # open a folder directly
npm test                           # parsers, safety, engine and git, against fake CLIs (no tokens spent)
npm run test:e2e                   # clicks through the desktop app; add a path to test a packaged Crewdeck.exe
npm run dist                       # tests + build + Windows installer in release/
npm run icon                       # re-render build/icon.png from build/icon.svg
```

Run `npm run build` before the dev end-to-end test. Open `dist/index.html` through any local server to get a browser demo with scripted agents; it's labelled as a demo.

## Before a public release

- Sign the installer with a code-signing certificate so SmartScreen trusts it (`win.certificateFile` / `CSC_LINK` in electron-builder).
- Decide where updates come from. Auto-update is deliberately not included.
