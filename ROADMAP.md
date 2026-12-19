# Crewdeck roadmap

Revised 2026-12-20. This replaces the order in the earlier "launch → ACE parity → beyond ACE" plan. Anything not mentioned here keeps its place in that plan.

## What Crewdeck is

You give a goal to an **orchestrator**. It splits the goal into pieces, gives each piece to an **employee** (a Claude or Codex agent), checks their work, and hands you one finished result.

The agents work as a team on different parts of the job. They don't all answer the same question. Debate stays as an option for decisions, and is off by default.

## How one job runs

1. **Plan.** The orchestrator reads the project (read-only) and returns a list of assignments: employee, title, instructions, what "done" means, and which assignments must finish first.
2. **You see the assignments** and can change who does what, edit or remove one, then start.
3. **Work.** Each employee works in its own private copy (git worktree). Assignments that don't depend on each other run at the same time. One that depends on others starts from a copy that already contains their accepted work.
4. **Check.** The orchestrator reads each diff and accepts it or sends it back with notes. After 3 tries the assignment waits for you.
5. **Combine.** Accepted work is merged into one branch for the job. If two pieces conflict, the later employee redoes its piece on top of the combined work.
6. **Deliver.** The orchestrator reports who did what and what is unfinished or unchecked. You review one combined diff, then apply or discard it.

Your folder doesn't change until you apply. Questions that need no edits follow the same steps without copies or merging.

## Already built, and reused

| Built | Used for |
|---|---|
| Engine in the main process, SQLite, event stream | Running the job; assignments are stored as messages like builds are |
| `engine/git.cjs`: worktree, diff, apply, discard, conflict handling | Each employee's copy, and the job's combined branch |
| Changes view | The combined diff, and each employee's part of it |
| Budget cap, estimate, stop | The whole job, across all employees |
| Debate flow | The optional debate |

## Milestones

Sizes: S = up to 1 day, M = 2–4 days, L = 1–2 weeks.

### T1: The orchestrator (implemented)

| Piece | Size | Where |
|---|---|---|
| Assignment plan: prompt, strict JSON check, one retry if the reply is malformed | S | `src/team.mjs` |
| Job flow: plan → approve → work → check → combine → report | M | `src/orchestrate.mjs`, `engine/index.cjs` |
| Several employees at once (limit 3 by default) | S | `src/orchestrate.mjs` |
| Job branch: merge accepted work, start dependent work from it | M | `engine/git.cjs` |
| Assignment cards: employee, status, notes, its own diff | M | `src/Chat.jsx`, `src/Canvas.jsx` |
| Canvas: orchestrator at the top, employees below, the line shows the current assignment | M | `src/Canvas.jsx` |
| Wording: "orchestrator", "employee", "assignment" in the app, README and demo | S | all UI text, `src/demoApi.js` |

**Main risk:** the orchestrator splits work badly, so two employees edit the same files. The plan must name the files each assignment expects to touch; overlapping ones run one after the other.

**Verification** covers parallel and dependent work, the three-attempt limit, conflict recovery, stop, budget, approval after restart, read-only tasks, scripted demo and Electron Apply. See HANDOFF.md for the real-job check.

The project defaults to approval, Claude orchestration, and debate off. Only a solo orchestrator takes assignments. Empty file lists designate read-only tasks. After three attempts a waiting assignment needs a revised goal. Resuming part of a job in place remains future work.

### T2: Gemini and roles (next)

| Piece | Size | Notes |
|---|---|---|
| Gemini CLI as an employee | S | Needs the CLI installed to record its real output. It isn't on this computer yet |
| A specialty per employee ("frontend", "tests", "research") | S | The orchestrator uses it to decide who gets what |
| Run the project's tests before work is accepted | M | You confirm the test command once per project |

### T3: Launch

License keys, signed installer, update notice, landing page and legal pages. Unchanged, and still waiting on the open questions below. The demo and video show the orchestrator and its team.

### Later

Tasks board, GitHub pull requests, live preview, team memory, schedules, Ollama and OpenRouter, macOS: as in the earlier plan. Voting, the disagreement view and debate export move to the end, because they only serve debate.

## Open decisions

**Launch:** who sells the license and at what price; whether you have a registered business for signing; where the update file is hosted; the name check.
