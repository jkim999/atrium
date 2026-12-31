# Atrium

Atrium is a local web app where one person runs and oversees their Claude Code sessions.
It does two things a terminal cannot:

1. **Every session is re-enterable at a glance.** Each session is drawn as a line of
   stations (one per turn), with the part you have not seen in amber, a standing sentence
   saying where it is, and a brief: the goal, what happened since you left, what it is
   waiting on. Returning is reading a picture, not a transcript.
2. **Visuals are native to building.** Claude can put typed visuals (diagrams, plans,
   option comparisons) on a canvas beside the conversation, and you answer through them:
   select a node and ask, rename and send edits, choose an option, approve a plan.

3. **A build has a place and a second opinion.** A session (or several) can be tracked as a
   build: five phases, Explore, Spec, Plan, Implement, Review, drawn as a track and worked
   out from what the sessions wrote. One click has a model from the other vendor (Codex for
   Claude's work, Claude for Codex's) review the diff against the spec and plan; you choose
   which findings go back to the session.

Atrium reads Claude Code's own transcripts under `~/.claude/projects`, so sessions started
in the terminal appear in Atrium and sessions started in Atrium can be resumed in the
terminal. Sessions Atrium did not start are read-only until you continue them here.

## Run it

```sh
npm install
npm start          # builds the web app, then serves it on http://127.0.0.1:4317
```

The server prints a launch link (`http://127.0.0.1:4317/?t=<token>`) and, when you started it
by hand in a terminal, opens it in your browser (`ATRIUM_OPEN=0` stops that). The token moves
into session storage and leaves the address bar. Starting it a second time while it is running
prints the same link, opens it and exits; nothing is started twice.

To start it from any directory, run `npm link` once in this repository; after that the command
is `atrium`.

```sh
npm run demo       # a synthetic Claude home on the fake driver; no model is called
```

`npm run demo` writes the standard test sessions plus four invented ones (a session waiting
on a question, one that failed, one finished with unseen turns, a long quiet one with a
recap) into a fresh temp directory, prints that directory, and starts the server with
`ATRIUM_DRIVER=fake`. Automatic summaries are off in the demo (the fake driver's summary is
one filler sentence); "Write a summary" in a Brief still shows one. Prompts the fake driver understands: `please ask permission`,
`ask me a question`, `draw a diagram`, `make a plan`, `give me options`, `go slow`,
`please fail`, `crash`; anything else replies `Done: <prompt>`.

Other scripts: `npm run dev` (server with reload plus Vite on 5173), `npm run typecheck`,
`npm test` (unit and integration, server and web), `npm run test:cov`, `npm run e2e`
(Playwright on the fake driver, port 4399).

`start`, `dev` and `demo` run Node with `--max-semi-space-size=2` (through `NODE_OPTIONS`),
which roughly halves the server's resident memory with hundreds of sessions indexed.

## Where a session sits

**Quiet is a place you put a session.** Reading a session, closing its terminal or leaving it
alone does not move it there. When a turn ends, its session goes to **Ready for you**, or to
**Needs you** if Claude ended on a question, and stays there until you speak to it again or
move it: the moon button on its row, "Move all to Quiet" on the group (also in the `⌘K`
palette), or the menu. A session you put away comes back when you speak to it or when more work
lands in it (a background task reporting back). Sessions that had ended before Atrium kept this
list start out in Quiet, and batch runs stay there.

**Rows keep their order.** Within a group they go by when you last spoke to each session, never
by what Claude is doing. A row moves only when its state changes, you speak to it, or you move it.

**Right-click a session** on the Network or the rail (or use `…` on its row) to rename it, move
it to another group, move it up, down or to the top, pin, archive, mark unseen, or copy its
resume command. A working session stays under Working until its turn ends. Shift and right-click
opens the browser's own menu.

Turns that finished since you last looked are in amber, with a count. Three seconds on screen
marks them seen; "Mark unseen" brings the last one back. Nothing that finished before Atrium
first ran on this machine counts as unseen.

## Finding your way

Press `?` anywhere outside a text field for the keyboard shortcuts (also "Keyboard
shortcuts" in the `⌘K` palette). While a session is open the palette also offers its
actions (fork, rename, pin, archive, mark unseen, copy the resume command, continue here)
and "Turn automatic summaries off/on". In a session, `g n` opens the next session that
needs you.

## Builds and reviews

"Track as a build" (session menu, palette, or the offer in the Brief of a session that wrote
a spec or plan) makes the session a build. Its phase shows beside the project and branch on
its row and in its header; `g b` opens the **Build** tab: the track (select a phase to go to
the turn where it began), the spec, plan and base commit, the build's sessions, and its
reviews. Phases are worked out from the files the sessions wrote (`specs/`, `plans/`, then
anything else); the `…` menu marks a phase done or skipped when that guess is wrong.

"Review with Codex" in the Build tab starts a review; nothing starts one for you. Findings
come back grouped by weight. Tick the ones you agree with and send them to a session as one
message, dismiss the rest, then "Review again" to have the reviewer check the fixes. While
findings wait, the session they would go to sits under **Needs you**. A review is marked
when the code has changed since it ran.

"Turn builds and reviews off" in the `⌘K` palette (`settings.builds` in
`ATRIUM_HOME/state.json`) hides all of it and refuses new reviews. Nothing is deleted;
turning it back on restores every build and review.

## The pond

The fish in the Network's top bar (or "Go to the pond" in the palette) opens the pond: every
session as a koi drawn in ASCII. Markings take the session's state colour; a working session
swims fast, a quiet one drifts, a stopped one barely moves, one that needs you waits near
the top. Point at a koi to see which session it is and click to open it. Click the water to
feed them, double-click to startle them. `Esc` goes back. It makes no model calls and stops
drawing while the tab is hidden or reduced motion is on.

A new session takes a directory, a first message, a permission mode and a model. The
directory field suggests where your own sessions have worked, most recent first (batch-run
directories come after them). The model list is Claude Code's own aliases (`opus`, `sonnet`,
`haiku`); "Claude Code default" sends none and the session uses whatever Claude Code is set to.

## How a session is read

- **Its project** is the directory it worked in most (subfolders count towards the folder they
  are in), not the directory its shell stood in last. A session started in your home directory
  that worked in `~/Desktop/app` is listed under `app`, and "Continue here" starts there.
- **A `!command`** typed at Claude Code's prompt is one turn, shown as `! command` with what it
  printed under it. The value of anything that names itself a credential (`…_KEY=`, `--token …`,
  `Authorization: Bearer …`, `curl -u user:…`) is left out of the command's text. This is best
  effort on common shapes; what the command printed is shown as printed, and the transcript
  itself is not changed.
- **Pasted text** is shown without the `<pasted_content>` wrapper Claude Code puts round it.
- **A transcript over 64 MB** is read in two parts: the last 8 MB as any other, and everything
  before it as a skeleton kept in memory (prompts and replies whole; tool output, images and
  long tool inputs dropped). Every turn is counted and the goal is the real first prompt; the
  early turns show their tool calls without output.

A session that was left waiting on a question (in a terminal that has since closed, say)
shows the question at the top of its Brief with its options as buttons. Choosing one
continues the session in Atrium and sends `Answer to "<question>": <option>` as your reply.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `ATRIUM_PORT` | `4317` | Port on 127.0.0.1. If it is taken by an Atrium on the same `ATRIUM_HOME`, that one's link is printed; by anything else, the server exits with a message. |
| `ATRIUM_CLAUDE_HOME` | `~/.claude` | The Claude Code home whose transcripts and live registry are read. |
| `ATRIUM_HOME` | `~/.atrium` | Atrium's own state: token, seen marks, pins, summaries, canvas visuals. |
| `ATRIUM_DRIVER` | `sdk` | `sdk` runs sessions through the Claude Agent SDK; `fake` uses a scripted stand-in that calls no model. |
| `ATRIUM_OPEN` | unset | Unset: the browser opens when Atrium is started in a terminal (not in dev, not in CI). `0` never opens it, `1` always does. |

Tests and the demo always point both homes at temp directories.

## Model calls Atrium makes on its own

Summaries are written by `claude-haiku-5-5` on your account, one call each:

- when you open a session whose last finished turn has no summary;
- in the background, for sessions you have not opened: not batch runs, at least two
  turns, still for two minutes, active in the last 14 days, a few per 30 s sweep. That is
  about one call per finished turn per session.

Both stop when automatic summaries are turned off: "Turn automatic summaries off" in the
`⌘K` palette, which sets `settings.autoSummary` to `false` in `ATRIUM_HOME/state.json`.
"Write a summary" in a Brief still writes one when asked. Tests never reach a real model.

A summary also says what the session is waiting on you for, if anything. While it covers
the last turn and the session was active within a week, that raises the session to
**Needs you** until a new turn starts, whether or not you have looked at it.

## Model calls you start

A review is one run of the reviewer, started by you, on your account with that vendor:

- **Codex** (`@openai/codex-sdk`, your existing Codex sign-in in `~/.codex`): the diff since
  the build's base commit (up to 200 KB; beyond that the reviewer reads the files), the spec
  and the plan go to OpenAI. Codex runs in the repository with a read-only sandbox, no
  network, no approvals and no web search. Read-only still means Codex can read files
  outside the repository; it cannot write or send anything except its answer. Codex keeps
  its own record of the run under `~/.codex/sessions`.
- **Claude** (Agent SDK, default model `opus`): the same material goes to Anthropic. The run
  may use Read, Grep and Glob, only on paths inside the repository, and nothing else, and is
  not kept as a session.

A review stops after 15 minutes, can be cancelled, and is never retried or started in the
background. What a reviewer writes is shown as plain text and reaches a session only as the
findings you tick. Tests and `npm run demo` use a scripted reviewer and reach no model.

## Notifications

The bell in the Network's top bar (or "Turn notifications on" in the palette) asks the
browser for permission once. After that Atrium notifies when a session starts needing
you, stops on an error, or finishes a turn (five seconds after it goes idle), but only
while Atrium is not the focused window. Clicking a notification opens the session. The
choice is kept in this browser.

## Security model

- The server binds `127.0.0.1` only and rejects requests whose `Host` or `Origin` is not that loopback address and port (DNS rebinding).
- A random 32-byte token in `ATRIUM_HOME/token` (mode 0600) is required on every `/api` call (`Authorization: Bearer`) and as the first WebSocket message; it is compared in constant time.
- One route besides the static files needs no token: `GET /atrium/proof?nonce=<32 hex>` answers with the HMAC-SHA256 of the nonce under the token. A second `npm start` uses it to recognise the Atrium already serving this home without sending the token to whatever holds the port. It is behind the same `Host`/`Origin` check and reveals nothing about the token.
- Every request body, transcript line, stored visual and tool input is validated with zod; session ids must be UUIDs before they touch a path, and a new session's directory must exist.
- The page is served with `script-src 'self'` and no inline script; transcript and visual text is rendered as text or sanitised markdown, never as HTML.
- Atrium adds no permissions of its own except auto-allowing its canvas tools; every other tool call goes through your Claude Code permission rules, the session's permission mode and your answers. Sessions run in auto mode unless you pick another when starting one: Claude Code's classifier approves or denies each call and asks you only when it cannot decide. Continued and forked sessions always use auto.

## Verified

Everything below was verified on the **fake driver** only (`server/run/fake-driver.ts`),
which writes transcripts in the same shapes as the CLI and emits the same driver events.

- Unit and integration: `npm run typecheck && npm test` — 1320 tests (server: HTTP and
  WebSocket against temp homes, runner hub, permissions, canvas store/tools/feedback,
  summaries, index; web: components and stores against stubs).
- Line coverage of `shared/` and `server/` (excluding `server/run/sdk-driver.ts` and
  `server/main.ts`): 97% lines, 86% branches.
- End to end (`npm run e2e`, Playwright, Chromium, reduced motion), passing three times in a
  row with `--repeat-each=3`:
  - the Network groups sessions with needs-you first and puts the count in the tab title; `j` and `Enter` open a session;
  - a session with unseen turns shows "3 turns since you left", and its unseen chip is gone back home;
  - a new session asks permission, Allow once lets the reply stream, and the line gains a station;
  - a drawn diagram: select a node, ask, and a canvas chip and the fake's `Noted:` reply appear;
  - renaming a node shows "1 change not sent"; Send puts a "renamed node" chip in the conversation;
  - options: Choose marks the option chosen;
  - a pending permission card survives a reload;
  - the needs-you count in the title rises while a permission waits and falls when it is answered;
  - a pass through Network, Session and Canvas logs no console errors and no CSP violations, and both font families load;
  - the Network works by keyboard alone (`j`, `k`, `Enter`, `g h`): the first `j` lands on the top row, and focus returns to the row that was open;
  - the first prompt of a new session draws a visual, and the Canvas shows it without a click;
  - a visual drawn while the owner was elsewhere is badged on the Canvas tab and listed under "since you left", and its link opens it;
  - a fork starts with its first message, keeps the canvas, and leaves the original alone;
  - a question a session was left waiting on is answered from the Brief: the session continues and the answer is sent;
  - a terminal session that finishes a turn while Atrium is running shows under Ready for you with "Finished — …", stays there once read, and "Move to Quiet" puts it away;
  - right-clicking a session renames it and moves it between groups, and it stays there across a reload.

The real Claude Agent SDK path (`server/run/sdk-driver.ts`) has **not** been run against a
model in the integration task. The coordinator's separate live runs on 2026-11-10 (model
`claude-haiku-5-5`, four short real sessions, before integration) confirmed:

- a new session with a chosen `sessionId`; the sent uuid equals the transcript's station uuid, with `origin.kind` human;
- live item ids equal the ids derived from the transcript (thinking, tools, text), and text streams as deltas;
- the canvas `draw_diagram` tool is available on turn 1, auto-allowed, and stores a visual;
- a Bash permission request reaches the bridge with `description`, a string id and `allowAlways: true`;
- `AskUserQuestion` reaches the bridge with its questions, and answering with `updatedInput: { ...input, answers }` works;
- `resume` continues a session; `interrupt()` stops a foreground Bash call within about 100 ms; `close()` ends cleanly.

Those runs also found four behaviours the fake did not model (`init` on every turn, a bare
`idle` after resume, queued messages folded into the running turn, and a diagnostic error
result after an interrupt). The hub now handles each and the fake driver models each; this
is verified on the fake driver only. The coordinator will update this section after the
full live check of the integrated product.

### Verified against the real Claude Agent SDK (2026-11-10)

Checked by hand on this machine with real sessions in a scratch directory, in
addition to the automated suites (which use the fake driver only):

- Starting a session from the browser; resuming one; the sent message's id is the
  transcript's station id; live item ids equal the ids derived from the transcript.
- Streaming text; tool calls and results; the session title Claude Code generates.
- Canvas tools available on the first turn and auto-allowed; a diagram, a plan and
  an options visual drawn by Claude render; the Canvas opens when a visual arrives.
- A Bash permission request reaches the card and is answered; an `AskUserQuestion`
  is shown with its options, answered, and recorded in the conversation.
- Interrupting a running command; sending another message afterwards.
- Reading the real `~/.claude`: 290 sessions indexed, live sessions detected,
  recaps shown; index memory about 195 MB with the start script's Node flag.

A second pass on 2026-11-10 (review run, `claude-haiku-5-5`, scratch directory, real
`~/.claude` read with a temp `ATRIUM_HOME`) added:

- Selecting a diagram node and asking about it; renaming a node and sending the edit.
  Claude answered both and the visual went to revision 2.
- Fork. The CLI writes no transcript for a fork until it has a turn, so the first
  version of fork timed out as "not indexed". A fork now takes its first message,
  keeps the model of the conversation it copies, and carries the canvas over.
- Summaries from the real model on two real sessions (about 10 s each).
- Parallel tool calls in real transcripts: each result hangs off its own call, so
  all but the last were being dropped (calls read as running; one finished session
  read as cut off). Fixed in `server/claude/chain.ts`.
- Files edited by subagents are read from `<session>/subagents/*.jsonl` and counted
  in the Brief (one real session went from 3 files to 86).

A usage review on 2026-11-12 (`docs/reviews/2026-11-12-usage-review.md`) walked the
product on the fake driver as a first-time user and as an experienced one, and changed
what is listed there. Three of its changes were then checked on a real model
(`claude-haiku-5-5`, scratch directory, temp `ATRIUM_HOME` with automatic summaries off):

- A new session started with the model `haiku` ran as `claude-haiku-5-5`.
- A session left on an `AskUserQuestion` across a server restart, continued and sent
  `Answer to "<question>": Postgres`: Claude took Postgres as the answer and carried on.
  The unanswered call is recorded as interrupted, and the session no longer waits on it.
- A fork was titled "<source title> (fork)" through the SDK's `renameSession` on the
  real `~/.claude`.

Not exercised live: "always allow" (it writes a permission rule to your settings)
and long-running sessions over hours.

### Reviews, checked against the real reviewers (2026-11-19)

One review each of a two-line change in a scratch repository, through `ReviewService` with
the real reviewers:

- Codex ran on the existing sign-in with the read-only options, reported the commands it
  ran as activity, and returned a review in the required JSON form in 19 s (one blocker,
  correct file and line).
- Claude (run with `haiku` to keep it small) used Glob and Read only, returned a blocker and
  a missing-test finding in 8 s, and left no session behind.

Not checked: a review started from the browser against a real reviewer, a diff over 200 KB,
a review that takes minutes, and Codex on a machine where it is not signed in.

## Not yet verified

Against the real SDK, as built (the live check list from the runner task):

1. A sent `SDKUserMessage` with `uuid` and `origin: {kind:'human'}` is written to the transcript with that same uuid and origin, and starts a station.
2. `SDKAssistantMessage.message.id`, the tool_use ids and the API-error assistant `uuid` equal what the CLI writes to the transcript, so stream ids match `GET timeline`.
3. Every assistant text block gets `content_block_start` and `text_delta` stream events before its `assistant` message, and the per-message text ordinals line up.
4. When `system/init` arrives in streaming-input mode: before or after the first user message? This matters for `create` and for whether `fork` gets init within 5 s.
5. `Options.sessionId` is honoured for a new session and for `resume` + `forkSession`. Also check when the fork's transcript file appears.
6. `session_state_changed` is emitted without opt-in, and `idle` comes after queued turns. Also check whether `user_message_uuid` is present on stream/assistant messages.
7. A message sent mid-turn becomes its own turn rather than being folded in, so that the pending item clears at the right time.
8. `canUseTool` gets `mcpServer: {source:'sdk', name:'atrium'}` for canvas tools; if it does, they are auto-allowed. `requestId`, `title`, `suppressAlwaysAllowRule` and `suggestions` are populated.
9. `query.interrupt()` aborts a parked `canUseTool` signal, and the CLI writes its interrupt marker.
10. Omitting `session_id` on sent messages is accepted.
11. `query.close()` ends the iterator without throwing. A killed child surfaces as an iterator throw or end, and stderr's last line is meaningful.
12. `createSdkMcpServer` with `alwaysLoad: true` makes the `draw_*` tools available on turn 1.

Also not verified: the SDK driver with a
non-default `ATRIUM_CLAUDE_HOME` (it does not set `CLAUDE_CONFIG_DIR`), and the light
colour scheme.

## Not in this build

Desktop packaging; letting terminal sessions draw on the canvas (a stdio MCP bridge); git
worktree management and a diff review queue; multi-machine sync; notifications outside the
browser tab; editing files in Atrium; running Codex or other agents as sessions (Codex only reviews); free-form drawing on
the canvas; exporting visuals; selecting several nodes or a group on a diagram at once (to
ask about a pair, or about everything in a region, the owner still names them in words).
