# Atrium — design spec

Date: 2026-11-10 · Status: approved by delegation (owner asked the builder to decide)

Product truth lives in [`PRODUCT.md`](../../../PRODUCT.md). This file says what gets
built and how. Decisions the owner did not make themselves are listed in
[§12](#12-decisions-made-on-the-owners-behalf) so they can be overruled in one place.

## 1. Problem

1. **Returning to a session is expensive.** With several Claude Code sessions open,
   coming back to one means re-reading scrollback or asking for a recap.
2. **Visuals are not native to AI building.** Getting a picture of an architecture,
   a data flow or a plan means asking for a one-off diagram or drawing on paper,
   and the picture cannot be pointed at or answered through.

## 2. What exists, and where it stops

| Tool | Mechanism | Where it stops |
|---|---|---|
| Claude Code recap / away summary | Prose summary after idle, or `/recap` | Prose, in scrollback, gone on scroll; one session at a time; no "since you left" |
| Claude Code `--resume`, `/rename`, `claude agents` | Picker of titles; background-session list with status | A list. Tells you a session exists and is busy, not where the work stands |
| Codex app | Project sidebar → threads, per-thread worktree, review queue of diffs | Organises by thread and by diff. State of the work is still the transcript |
| Third-party GUIs (opcode, Cockpit, CodeAgentSwarm, kanban boards) | Multi-terminal, task columns, notifications | Columns of cards with titles; status only |
| Generative-UI specs (json-render, A2UI, MCP Apps) | Model emits JSON constrained to a component catalog; client renders | Proves the pattern; none ships a diagram vocabulary wired back into a coding agent |

Two conclusions drive the design:

- Every existing answer to problem 1 is **text or a list**. The missing thing is a
  standing, structured picture of a session's *trajectory* with the *unseen part*
  marked.
- The proven pattern for problem 2 is a **typed catalog rendered from JSON**, not
  free-form generated HTML. Atrium adopts it and adds the return path: what the
  owner does to a visual goes back to the agent as a message.

## 3. The two mechanisms

### 3.1 The Line and the Brief (problem 1)

A session is drawn as a **line**. Every user turn is a **station** on it. Stations
are spaced by order, not by clock time, the way a transit diagram ignores
distance. The line carries three things a list cannot:

- **Where it has been** — each station has a one-line label and a small activity
  signature (edits, commands, errors).
- **Where you left** — a marker at the last station you saw. Everything after it
  is drawn in the accent colour. That coloured segment *is* "what you missed".
- **Where it is now** — the terminal station shows state: working, needs you,
  ready, quiet, failed.

The **Brief** is the structured record behind the line: goal, state, stations,
files touched, the agent's task list, open questions, and the delta since last
seen. All of that is derived deterministically from the transcript. An optional
model-written **summary** (headline, where things stand, next step, decisions,
open questions) sits on top, labelled as a summary with its timestamp.

### 3.2 The Canvas (problem 2)

Each session has a **canvas**: a set of persistent, typed **visuals**. Claude
creates and updates them through tools; the owner selects, edits and answers
through them, and each such action is delivered to Claude as a user message
written for a model to read.

Five visual kinds ship first:

| Kind | For | Owner can |
|---|---|---|
| `diagram` | Architecture, data flow, dependencies: nodes, edges, groups | Select a node or edge and ask about or request a change to it; move, rename, add, connect, delete; send the edit set to Claude |
| `sequence` | Who calls whom, in what order | Select a step and ask about it |
| `plan` | Phased steps with status | Reorder, mark skip, comment on a step, approve the plan |
| `options` | A decision: options with pros, cons and a recommendation | Pick one, optionally with a note |
| `table` | Entities, fields, comparison matrices | Select a row and ask about it |

When Claude updates a visual, the previous revision is kept so the change can be
shown (added, changed and removed elements are marked for that revision).

## 4. Architecture

```
┌────────────────────────── browser (127.0.0.1) ──────────────────────────┐
│  React client:  Network view · Session view · Canvas · Command palette  │
└──────────────▲───────────────────────────────────────▲──────────────────┘
               │ REST  /api/*                          │ WebSocket /ws (push)
┌──────────────┴───────────────────────────────────────┴──────────────────┐
│  Node server (Hono)                                                     │
│   SessionIndex ── scans ~/.claude/projects/*/*.jsonl + ~/.claude/sessions│
│   Digest       ── transcript → Brief (stations, files, tasks, delta)    │
│   Summarizer   ── Brief digest → summary (small model, labelled)        │
│   RunnerHub    ── one AgentDriver per Atrium-run session                │
│       SdkDriver  → @anthropic-ai/claude-agent-sdk  query()              │
│       FakeDriver → scripted events (tests, demo)                        │
│   CanvasStore  ── visuals per session; MCP tools exposed to the agent   │
│   Store        ── ~/.atrium/ JSON files (seen-state, summaries, visuals)│
└─────────────────────────────────────────────────────────────────────────┘
```

One package, three source roots:

- `shared/` — zod schemas and pure functions used by both sides (protocol,
  brief, visuals, timeline items). No Node or DOM imports.
- `server/` — everything above the line. Runs with `tsx` in dev, compiled for
  `npm start`.
- `web/` — the React client, built by Vite into `dist/web` and served by the
  server.

### 4.1 Units and their contracts

| Unit | Does | Depends on |
|---|---|---|
| `shared/schema/*` | Types: `SessionEntry`, `Brief`, `Station`, `TimelineItem`, `Visual`, `ServerEvent`, request bodies | zod |
| `server/claude/transcript.ts` | Parse JSONL lines tolerantly into `RawEntry`; unknown types are skipped, never thrown on | fs |
| `server/claude/registry.ts` | Read `~/.claude/sessions/*.json`, drop entries whose pid is dead | fs |
| `server/index/session-index.ts` | Maintain `SessionEntry[]` (id, title, cwd, branch, times, origin, live state); watch for changes | transcript, registry |
| `server/brief/digest.ts` | Pure: `RawEntry[] → Brief` without summary | shared |
| `server/brief/timeline.ts` | Pure: `RawEntry[] → TimelineItem[]`; also maps live SDK messages to the same items | shared |
| `server/brief/summarizer.ts` | `Brief → Summary` through an `AgentDriver` one-shot | driver |
| `server/run/driver.ts` | `AgentDriver` interface; `SdkDriver`, `FakeDriver` | SDK |
| `server/run/runner-hub.ts` | Start, resume, send, interrupt, permission replies; emits `ServerEvent`s | driver, canvas |
| `server/canvas/store.ts` | CRUD + revisions for visuals; file-backed | store |
| `server/canvas/tools.ts` | The MCP tool definitions the agent sees | canvas store |
| `server/canvas/feedback.ts` | Pure: owner action → message text for the agent | shared |
| `server/http/*` | Routes, WebSocket fan-out, auth | all of the above |
| `web/state/*` | Stores for sessions, the open session, canvas; WebSocket client | shared |
| `web/network/*` | Network view and the `Line` component | state |
| `web/session/*` | Conversation, composer, permission and question cards, Brief panel | state |
| `web/canvas/*` | Canvas stage and one renderer per visual kind | state |

Each pure unit is tested without a server; each server unit is tested against
fixture transcripts and the `FakeDriver`.

## 5. Data

### 5.1 Sources Atrium reads but does not own

- `~/.claude/projects/<slug>/<sessionId>.jsonl` — transcripts. Atrium uses entry
  types `user`, `assistant`, `ai-title`, `custom-title`, `last-prompt`, `system`
  and ignores the rest. Fields relied on: `uuid`, `parentUuid`,
  `logicalParentUuid`, `timestamp`, `cwd`, `gitBranch`, `isSidechain`, `isMeta`,
  `entrypoint`, top-level `origin`, `subtype`, `isCompactSummary`,
  `isApiErrorMessage`, `error`, `message`, `toolUseResult`.
  A transcript is a **tree** linked by `parentUuid` (rewinds branch it; a
  `system/compact_boundary` entry has `parentUuid: null` and a
  `logicalParentUuid`). Atrium reads the **active chain**: start at the newest
  entry that has a `uuid`, walk `parentUuid` back to the root, bridging through
  `logicalParentUuid`, and reverse. Entries off that chain are ignored.
  Files are parsed incrementally (per-file cache of size, mtime, byte offset; a
  partial last line stays buffered), and entry types Atrium ignores are skipped
  by a cheap prefix check before `JSON.parse`.
- `~/.claude/sessions/<pid>.json` — live registry (`pid`, `sessionId`, `cwd`,
  `status`, `procStart`, `name`, `entrypoint`). This is an undocumented file: it
  is parsed with a permissive schema, treated as a hint, and Atrium works
  without it. Only `status: "busy"` means working; every other value means
  "live, not known to be busy". An entry counts as live when its pid is alive
  and the process start time matches `procStart` (guards against pid reuse).

The root is `ATRIUM_CLAUDE_HOME` when set (tests point it at fixtures), otherwise
`~/.claude`.

### 5.2 What Atrium owns — `~/.atrium/` (or `ATRIUM_HOME`)

```
token                         loopback auth token, mode 0600
state.json                    { seen: { [sessionId]: { at, stationUuid } }, atriumSessions: string[],
                                pins, archived, settings }
sessions/<sessionId>/
  summary.json                Summary + coversThroughUuid + generatedAt + model
  visuals.json                Visual[]
```

Writes are atomic (write temp, rename). Files are validated on read; an invalid
file is renamed `*.corrupt-<ts>` and treated as empty, with a logged warning.

### 5.3 Core types (in `shared/schema`)

```ts
type Attention = 'needs_you' | 'working' | 'ready' | 'quiet' | 'failed';

type SessionEntry = {
  id: string; title: string; cwd: string; project: string;   // project = basename(cwd)
  branch?: string; createdAt: number; updatedAt: number;
  origin: 'atrium' | 'terminal' | 'programmatic';
  live: 'atrium' | 'external' | 'none';                       // who holds it right now
  attention: Attention; standing: string;                     // one sentence, see §6.2
  stationCount: number; unseenStations: number;
  tail: StationMark[];                                        // last ≤ 12, for the Network line
  pinned: boolean; archived: boolean;
};

type StationMark = { uuid: string; index: number; outcome: Outcome; seen: boolean; kind: StationKind };
type Outcome = 'done' | 'running' | 'interrupted' | 'error' | 'waiting';
type StationKind = 'prompt' | 'command' | 'canvas';           // typed prompt, slash command, canvas feedback

type Station = StationMark & {
  at: number; endedAt?: number; prompt: string; label: string;
  activity: { edits: number; reads: number; commands: number; searches: number; agents: number; errors: number };
  files: string[]; replyExcerpt: string;
};

type Brief = {
  sessionId: string; goal: string; stations: Station[];
  files: { path: string; edits: number; lastStation: number }[];
  tasks: { text: string; status: 'pending' | 'in_progress' | 'completed' }[];
  pending: { kind: 'permission' | 'question'; text: string } | null;
  delta: { fromStation: number; stations: number; files: string[]; errors: number } | null;
  summary: Summary | null;
};

type Summary = {
  headline: string; standing: string; next: string;
  decisions: string[]; openQuestions: string[]; stationLabels: Record<string, string>;
  generatedAt: number; coversThroughUuid: string; model: string;
};
```

`TimelineItem` is the conversation's render unit — `user`, `assistant_text`,
`thinking`, `tool` (name, one-line summary, input, result, status), `notice` —
each carrying the `stationUuid` it belongs to. History and live streaming produce
the same items, so the client has one renderer.

`Visual = { id, sessionId, kind, title, spec, revision, previous?: spec, createdAt,
updatedAt, positions?: Record<nodeId, {x,y}>, origin: 'agent' | 'owner' }`, where
`spec` is one of five zod schemas (§3.2). Limits enforced by schema: ≤ 60 nodes,
≤ 120 edges, ≤ 40 sequence steps, ≤ 60 plan steps, ≤ 8 options, ≤ 200 table cells
of ≤ 400 characters. Over-limit input is rejected with a message telling the
model what to cut.

## 6. Behaviour

### 6.1 Stations (deterministic)

Stations are cut from the active chain (§5.1), top-level entries only
(`isSidechain` false):

- A **prompt station** starts at a `user` entry whose top-level `origin.kind` is
  `"human"` and whose content is text. If that text begins `[canvas]` the
  station's kind is `canvas`.
- A **command station** starts at a `user` entry whose text contains
  `<command-name>`; its prompt is the command name and arguments. The following
  local-command output entry belongs to it and does not start a station.
- A `user` entry whose text begins `[Request interrupted by user` starts nothing;
  it sets the current station's outcome to `interrupted`.
- A `user` entry with `isCompactSummary` and a `system/compact_boundary` entry
  start nothing; the boundary becomes a `notice` timeline item ("Context
  compacted").
- Everything else up to the next station start belongs to the current station.
  Entries before the first station are dropped from the Brief.

`label` is the summary's label for that uuid if present, otherwise the prompt
with whitespace collapsed, truncated to 60 characters on a word boundary.
`activity` counts tool calls by family (Edit/Write/NotebookEdit → edits; Read →
reads; Bash → commands; Grep/Glob/WebSearch/WebFetch → searches; Agent/Task →
agents) and tool results with `is_error`. `outcome`, first match: `interrupted`
(marker seen); `error` (the station's last assistant entry has
`isApiErrorMessage`); `waiting` (Atrium-run with a pending request, or the
chain ends on an unanswered `AskUserQuestion` tool call); `running` (last
station of a session that is live and busy); otherwise `done`. A running
station also reports `toolCalls` and `startedAt` so the client can show a live
elapsed time and count on its ring.

`goal` is the first prompt station's prompt (whitespace collapsed, capped at
400 characters). A session's `title` is `custom-title`, else `ai-title`, else
the goal truncated to 60 characters. `tasks` are the `todos` of the most recent
`TodoWrite` call on the chain, and empty when there is none.

**Recaps.** Claude Code writes its own away summaries as `system/away_summary`
entries. The newest one on the chain is kept on the Brief as
`recap: { text, at }`.

**Implicit seen.** For sessions not run by Atrium, the owner was evidently
present when they last typed. The effective seen station is the later of the
stored seen mark and the session's last prompt station, so turns the owner
watched in the terminal are not shown as unseen. (Amended in §15: typing a
prompt proves the turns before it were seen, not the reply to it.)

### 6.2 Attention and the standing sentence

Evaluated in order; first match wins.

| Attention | When | Standing sentence |
|---|---|---|
| `needs_you` | Atrium-run session with a pending permission or question | "Wants to run `…`" / "Asked: …" |
| `failed` | Last station outcome `error` | "Stopped on an error: …" |
| `working` | Live and busy | "Working — <what Claude last said in this turn>", or the last tool line (as code) before it has said anything |
| `needs_you` | Terminal session whose chain ends on an unanswered `AskUserQuestion` call | "Asked: <first question>" |
| `needs_you` | Not busy, last station unseen, and the last assistant text ends in a question | "Asked: <that question>" (marked as inferred) |
| `ready` | Not busy, last station unseen | summary headline, else recap, else "Finished — <label of last station>" |
| `quiet` | Otherwise | summary standing, else recap, else label of last station |

A terminal session that is live with a trailing tool call that has had no result
for over 30 seconds keeps `working` but its standing sentence reads "May be
waiting for permission in the terminal — `<tool>`"; this is a hint, never a
needs-you claim. A standing sentence taken from a recap is labelled "recap" with
its age.

The Network view groups by attention in the order needs you → failed → working →
ready → quiet, and within a group by `updatedAt` descending (amended below: by `sortAt`). `origin` is
`atrium` when the id is in `state.atriumSessions` (recorded when Atrium starts,
continues or forks a session); else `programmatic` when the first entry's
`entrypoint` begins `sdk-`; else `terminal`. Programmatic sessions are hidden
unless a filter turns them on. The browser tab title carries the needs-you count.

### 6.3 Seen-state

Opening a session snapshots `delta` for that visit, then records the last station
as seen after the session has been on screen for three seconds or the owner acts
in it. The "Since you left" card keeps showing the snapshot until the owner
leaves the session, so marking-as-seen never makes the catch-up disappear from
under them. A session can be marked unseen from its menu.

### 6.4 Summaries

Requested when the owner opens a session whose latest summary does not cover the
last finished station, if `settings.autoSummary` is on (default on), and on
demand from "Catch me up". Never run in the background for sessions nobody opened.
Input is the digest (goal, stations with prompts, activity, reply excerpts capped
at 600 characters each, files, tasks) — not the transcript. Output is JSON matched
against the `Summary` schema; a response that fails validation is discarded and
the Brief stays deterministic. The summarizer runs through the driver with no
tools, `settingSources: []`, `persistSession: false`, one turn, model `haiku`.

### 6.5 Running sessions

`RunnerHub` holds at most one driver per session. `SdkDriver` calls `query()` in
streaming-input mode with:

```
cwd, resume?, model?, permissionMode, includePartialMessages: true,
systemPrompt: { type: 'preset', preset: 'claude_code', append: CANVAS_GUIDE },
mcpServers: { atrium: <in-process server from §6.6> },
canUseTool: <bridge to the client>
```

Setting sources are left at the default so the session behaves as it would in
the terminal (same CLAUDE.md, skills, permission rules).

- **New** — choose a directory (recent session cwds, or a typed path that must
  exist and be a directory), type a prompt.
- **Continue** — a session that is not live anywhere can be continued in Atrium;
  the driver resumes it under the same id.
- **Observe** — a session live in a terminal is read-only in Atrium: the
  composer is replaced by a note naming the terminal pid. Atrium does not write
  to a session another process holds.
- **Interrupt** — stops the current turn.
- **Permission mode** — new sessions default to `auto` (Claude Code's classifier
  decides, and asks through `canUseTool` when it cannot); the form also offers
  manual (`default`), accept edits and plan. Continue and fork always use `auto`.
- **Permissions** — `canUseTool` parks a promise and emits `permission.requested`.
  The client shows a card with the tool, a readable summary of the input, and
  *Allow once*, *Always allow* (returns the SDK's suggested permission updates),
  *Deny* (with optional note). `AskUserQuestion` gets its own card that renders
  the questions and returns the answers as `updatedInput`. Pending requests
  survive a client reload (they live in the hub) and are denied with an
  explanatory message if the server shuts down.
- **Server restart** — runners are not restored. Their sessions show as not live
  and can be continued.

### 6.6 Canvas tools

In-process MCP server `atrium`, exposing:

| Tool | Input | Result |
|---|---|---|
| `draw_diagram` | `{ title, direction?, nodes[], edges[], groups? }` | `{ id, revision }` |
| `draw_sequence` | `{ title, participants[], steps[] }` | same |
| `draw_plan` | `{ title, phases[] }` | same |
| `draw_options` | `{ title, question, options[] }` | same |
| `draw_table` | `{ title, columns[], rows[] }` | same |
| `update_visual` | `{ id, …same fields as the kind's draw tool }` | `{ id, revision }` |
| `read_canvas` | `{ id? }` | current visuals as JSON, including owner edits |

`update_visual` requires the `id` and takes an optional `baseRevision`; when the
stored revision is newer because the owner edited it, the call fails with a
result that contains the owner's current version, so the agent rebases instead
of overwriting. The server is created with `alwaysLoad: true` so the tools are
never deferred behind tool search, tool schemas are zod raw shapes (zod 4), and
the tools are auto-allowed by `canUseTool` when `mcpServer.source === 'sdk'` and
the name is `atrium` (they only write Atrium's own files). `CANVAS_GUIDE` (appended to the system prompt) tells the
agent, in under 200 words, that the canvas exists, when a visual earns its place
(structure, flow, sequence, plan, decision), to update rather than redraw, and
that owner actions arrive as messages beginning `[canvas]`.

### 6.7 Owner → agent feedback

Every owner action on a visual becomes one user message, built by a pure function
and shown in the conversation as a compact canvas chip rather than raw text:

```
[canvas] On the diagram "Auth flow" (id v_3k2, revision 4) the user selected the
node "Token service" and says: why is this separate from the gateway?
```

```
[canvas] The user edited the diagram "Auth flow" (id v_3k2). Their edits are now
the current version; read_canvas returns it. Changes: renamed node "DB" to
"Postgres"; added node "Rate limiter"; added edge "Gateway" → "Rate limiter"
(label "check"); removed edge "Gateway" → "Postgres". Treat these as the
user's intended design.
```

Owner edits are applied to the stored visual immediately (as a new revision with
`origin: 'owner'`) and accumulate as a pending change list until the owner
presses **Send to Claude**; selecting-and-asking and picking an option send
immediately. For an observed (terminal) session the canvas is view-only.

### 6.8 HTTP and WebSocket surface

All routes under `/api` require the token; all responses use the envelope
`{ ok: true, data } | { ok: false, error: { code, message } }`.

```
GET   /api/sessions?include=programmatic,archived      SessionEntry[]
POST  /api/sessions                { cwd, prompt, model?, permissionMode? } → SessionEntry
GET   /api/sessions/:id            { entry, brief, visuals }
GET   /api/sessions/:id/timeline?before=<uuid>&limit=  TimelineItem[] (newest page first)
POST  /api/sessions/:id/messages   { text }
POST  /api/sessions/:id/continue   {}
POST  /api/sessions/:id/interrupt  {}
POST  /api/sessions/:id/seen       { stationUuid | null }
POST  /api/sessions/:id/summary    {}                   → 202, result arrives as an event
PATCH /api/sessions/:id            { title?, pinned?, archived?, place?, sortAt? }
POST  /api/permissions/:requestId  { decision: 'allow'|'always'|'deny', note?, answers? }
PUT   /api/sessions/:id/visuals/:visualId   { spec, positions? }   (owner edit)
POST  /api/sessions/:id/canvas/feedback     { visualId, action }
GET   /api/dirs/recent             string[]
```

`/ws` pushes `ServerEvent`s: `sessions.changed` (changed entries),
`timeline.items` and `timeline.delta` (streaming text) for subscribed sessions,
`brief.changed`, `visual.changed`, `permission.requested`, `permission.resolved`,
`summary.ready`, `summary.failed`. The client subscribes per open session and
re-fetches on reconnect.

## 7. Client

### 7.1 Surfaces

**Network** (home, `/`). The stack of session lines.

- Each row: a title block on the left (title; project · branch; age), the line in
  the middle (last 12 stations; older ones collapse into a count at the origin),
  the standing sentence on the right with an unseen count when non-zero.
- Rows are grouped under attention headings; empty groups are not drawn.
- Hovering or focusing a station shows its label, prompt and activity. Clicking a
  row opens the session; clicking a station opens it scrolled to that turn.
- Top bar: new session, filter (project, programmatic, archived), `⌘K`.
- `j`/`k` or arrows move between rows, `Enter` opens, `n` starts a new session.

**Session** (`/s/:id`). Three regions.

- **Header**: title (editable), project · branch, model, permission mode, state,
  and the full line for this session, horizontally scrollable, with the seen
  marker. Clicking a station scrolls the conversation to it.
- **Conversation** (left): timeline items grouped under station dividers; tool
  calls collapsed to one line each and expandable; streaming text; permission
  and question cards inline at the point they block; the composer at the bottom
  (`Enter` sends, `Shift+Enter` newline, `Esc` interrupts while working).
- **Side panel** (right, resizable, collapsible): tabs **Brief** and **Canvas**.
  Brief shows, top to bottom: *Since you left* (only when there is a delta),
  summary (when present, labelled with its time and a refresh control), goal,
  tasks, files touched (grouped by directory, with edit counts), open questions.
  Canvas is §7.2. The panel can be expanded so the canvas takes the main area and
  the conversation narrows to a column.
- A slim rail on the far left lists other sessions as state marks with titles on
  hover, sorted by attention, so switching does not require going home.

**Command palette** (`⌘K`): fuzzy-find sessions by title, project or station
label; actions: new session, toggle theme.

### 7.2 Canvas

- A strip of visual tabs (kind glyph + title; a dot when changed since viewed).
- The stage renders the selected visual. Diagrams use React Flow with an ELK
  layered layout and orthogonal edges; positions the owner sets are kept across
  agent updates for nodes that still exist. Sequence, plan, options and table have
  their own DOM/SVG renderers.
- Selecting an element opens a small anchored popover: its detail, a text field
  ("Ask or tell Claude about this"), and kind-specific actions.
- Diagram edit mode: add node, connect, rename, delete; a bar shows the pending
  change count with **Send to Claude** and **Discard**.
- After an agent update, added/changed/removed elements are marked until the
  visual is next changed; a "what changed" line lists them.
- Empty state teaches the canvas and offers three starter prompts that are sent
  as ordinary messages: map this project's architecture; show how data flows
  through <the thing we are discussing>; lay out the plan as steps.

### 7.3 States every surface handles

First run with no sessions (Network explains what will appear and offers a new
session); loading (skeleton rows and skeleton timeline, no centred spinners);
server unreachable (a persistent bar with retry; the last data stays visible and
is marked stale); a session whose transcript vanished (row removed, open view
says so and links home); an oversized transcript (timeline pages in from the
end); a visual that fails schema validation on load (shown as unreadable with
its raw JSON available, never a blank stage); permission request arriving while
on another session (the session's row and rail mark change to needs-you; no
modal steals focus).

## 8. Design direction

Mode: **Operate**. Chosen world: **the transit diagram**, held to the owner's
"modern, minimal, sleek". (The design skill's roll assigned an architectural
drawing set; the dealt transit-diagram challenger beat it on both product
clarity and audience fit — a line with stations is the product's own mechanism —
so it became the build. Seed `29d85411`.)

- **Scene.** One person at a desk beside a dark editor and terminals, often in
  the evening, glancing over to see which session needs them. That scene forces a
  dark ground as the default; a light scheme ships through the same tokens and
  follows the system setting.
- **Colour: Restrained.** A deep enamel ground with low chroma (blue-slate, not
  black), porcelain text, and a neutral second layer for panels. Colour is
  reserved for meaning. One accent, **signal amber**, means *yours*: the unseen
  segment, needs-you, the primary action. State inks, used only on lines and
  state marks: cobalt (working), green (done/ready), scarlet (failed), porcelain
  grey (quiet). No glows, no gradients on chrome, no neon.
- **Type.** Overpass (a signage-derived sans) for everything; Overpass Mono for
  code, paths and counts. One family, fixed rem scale at a ratio near 1.2, body
  14px equivalent. Station labels are a fixed size everywhere, as on a diagram.
- **The line grammar, everywhere.** Lines are a constant weight and bend only at
  90° with a small fixed radius. Stations are ticks; a filled disc is a finished
  turn, a ring is the current one, a larger interchange ring is a point where the
  owner was or is needed. Diagram edges on the canvas use the same weight and the
  same 90° bends, so the canvas and the Network read as one notation.
- **Raised from the displaced direction (drawing set):** every session carries a
  *title block* — a ruled, fixed-position block of title, project, branch, model
  and revision — and every visual shows its revision number; nothing changes
  without the revision moving.
- **Chrome.** Hairline rules rather than boxed cards; radius small and consistent;
  one elevation level for popovers only. Density is welcome. Standard controls
  look standard.
- **Motion** (applied after the static build, following the `emil-design-eng`
  skill): state changes only, 150–250 ms, ease-out, interruptible. The moments
  that earn it: a new station extending the line; the seen marker travelling to
  the end when a session is read; a row moving between attention groups (layout
  animation); streaming text; a visual's elements entering, moving and leaving
  on update; popovers scaling from their anchor. `prefers-reduced-motion` reduces
  all of these to opacity changes.

The implementation carries the design skill's direction contract as the first
comment in the document body, and the project's `DESIGN.md` is written from the
built interface at the end, not before.

## 9. Security

- The server binds `127.0.0.1` only. Port `4317` by default, `ATRIUM_PORT` to
  change it; if the port is taken the server exits with a clear message.
- A random 32-byte token is created on first run in `~/.atrium/token` (0600). The
  launch URL carries it once as `?t=`; the client moves it to `sessionStorage`
  and removes it from the address bar. REST requires `Authorization: Bearer`; the
  WebSocket requires it as the first message. Comparison is constant-time.
- Requests whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>` are
  rejected (DNS rebinding); a present `Origin` must match the same set.
- All request bodies are validated with zod. `cwd` for a new session must resolve
  to an existing directory. Session ids must match the UUID pattern before they
  touch a path.
- Transcript and visual text is rendered as text or sanitised markdown; no raw
  HTML is injected. Visual specs are data, never executed.
- Atrium adds no permission of its own beyond auto-allowing its canvas tools; all
  other tool permissions go through the same rules as the terminal, the
  session's permission mode (`auto` by default) and the owner's answers.

## 10. Errors

Each layer handles its own failures and reports upward in the envelope:
unreadable transcript lines are skipped and counted (the Brief shows "n lines
unreadable" when non-zero); a missing registry is not an error; a driver failure
ends the turn with a `notice` item carrying the message and sets attention to
`failed`; a summarizer failure emits `summary.failed` and leaves the Brief
deterministic; a canvas tool given invalid input returns an MCP error result that
names the offending field so the model can correct itself; client fetch failures
surface in the unreachable bar or inline next to the control that caused them.
Nothing is swallowed: server errors are logged with context to stderr.

## 11. Testing

- **Unit (vitest):** transcript parser, registry reader, digest (stations,
  activity, outcome, delta), attention rules table, timeline mapping for history
  and for live messages, feedback message builder, visual schemas and limits,
  store atomic write and corruption recovery, auth/host checks.
- **Integration (vitest, real HTTP + WebSocket against a temp `ATRIUM_HOME` and
  fixture `ATRIUM_CLAUDE_HOME`, `FakeDriver`):** list and open sessions; new
  session streams items; permission round-trip; canvas tool call produces a
  visual and an event; owner edit produces the feedback message; seen-state and
  delta; summary success and invalid-output paths.
- **Component (vitest + Testing Library):** `Line` rendering for each state and
  the collapse rule; attention grouping; permission and question cards; each
  visual renderer from a fixture spec; canvas pending-edit bar.
- **End to end (Playwright, FakeDriver):** first run; open a session with unseen
  stations and see the catch-up; start a session, approve a permission, receive a
  diagram, select a node and ask about it; edit a diagram and send; keyboard
  navigation of the Network.
- **Live check (manual, one real session):** the same loop against the real SDK,
  recorded in the README with what was and was not verified.

Coverage target 80% for `shared/` and `server/`. Fixture transcripts are
synthetic, written to match the observed format; no real transcript is committed.

## 12. Decisions made on the owner's behalf

1. **Local web app, not Electron/Tauri**, for the first build.
2. **Name: Atrium.**
3. **Atrium reads Claude Code's own transcripts** rather than keeping a separate
   session database, so terminal and Atrium sessions are one set.
4. **Terminal-live sessions are observe-only.** No attaching to another process.
5. **Briefs are derived first, summarised second.** No reliance on the agent
   maintaining its own status.
6. **Summaries run on open, on a small model, default on.**
7. **A fixed catalog of five visual kinds**, not arbitrary generated UI.
8. **Canvas tools only for Atrium-run sessions.**
9. **Dark default following the system setting; transit-diagram visual grammar;
   amber accent; Overpass.**
10. **Programmatic (`sdk-*`) sessions hidden by default.**

## 13. Not in this build

Desktop packaging; letting terminal sessions draw on the canvas (a stdio MCP
bridge); git worktree management and a diff review queue; multi-machine sync;
notifications outside the browser tab; editing files in Atrium; Codex or other
agent backends; free-form drawing on the canvas; exporting visuals.

## 14. Amendments from spec review (2026-11-10)

These refine the sections named and win where they differ.

- **§6.5 messages.** Every message Atrium sends is an `SDKUserMessage` with a
  uuid Atrium generates and `origin: { kind: 'human' }`, so the station uuid in
  the live stream equals the one in the transcript. A message sent while a turn
  is running is queued by the SDK and shown as pending until it starts.
- **§6.5 live ownership and double-writers.** `live` is `atrium` when the hub
  holds a driver for the id, checked first. Registry entries whose pid is the
  hub's own child are ignored. If another live registry entry appears for a
  session the hub holds, the session shows "also open in terminal (pid N)" and
  the composer is disabled until that entry goes away.
- **§6.5 one source while live.** For a hub-held session the timeline comes from
  the driver stream; file-watch updates for that id refresh only the index
  entry. Items are keyed by uuid on the client, so a refetch never duplicates.
- **§6.5 permissions.** Cards show the SDK's `title`/`description` when given,
  omit *Always allow* when the request says not to offer it, and are keyed by
  the request id. When the request's abort signal fires (interrupt, turn end),
  the parked promise settles as a deny and `permission.resolved` is sent with
  `outcome: 'cancelled'` so no stale card stays clickable. The bridge never
  resolves with anything other than an allow or deny result.
- **§6.5 `AskUserQuestion`.** The reply is `behavior: 'allow'` with
  `updatedInput = { ...input, answers }`, `answers` being
  `{ [questionText]: string }` with multi-select labels joined by ", ". The
  `POST /api/permissions/:requestId` body carries `answers` in that shape.
- **§6.5 fork.** Beside *Continue*, any session offers **Continue as a fork**
  (`resume` + `forkSession: true`), which works even while the original is live
  in a terminal. A fork is created by its first message (the CLI writes nothing
  for a fork until it has a turn), so the button opens a field for that message;
  the fork keeps the source's canvas visuals. Each session also offers
  "Copy `claude --resume <id>`".
- **§6.8.** `PATCH title` calls the SDK's `renameSession` so the terminal sees
  the new title. `PUT …/visuals/:visualId` takes `baseRevision` and returns 409
  with the current visual on mismatch. Add `POST /api/sessions/:id/fork` (body `{ text }`).
- **§5.3.** `Brief` gains `recap: { text: string; at: number } | null` and
  `unreadableLines: number`; `Station` gains `toolCalls: number`.
- **§11 fixtures** must include: an interrupt, a slash command with output, a
  compaction boundary, an API-error turn, a rewound branch, a sidechain, an
  `away_summary`, an unanswered `AskUserQuestion`, and a truncated last line.

### Build order

The build is staged so each stage leaves a working product.

1. **Core:** index, briefs, Network, Session view, running sessions,
   permissions, canvas with `diagram`, `plan` and `options`, select-and-ask,
   option picking, plan approval, diagram rename/move + Send.
2. **Extended:** `sequence` and `table` kinds; diagram add/connect/delete;
   session rail; command palette; light scheme.
3. **Finish:** motion pass; design review; `DESIGN.md`.

## 15. Amendments from the real-data usage pass (2026-11-26)

Found by running the product on real sessions run in terminals. Each replaces the rule it names.

1. **Seen-state for terminal sessions (replaces "Implicit seen", §6.1).** The original rule
   counted the whole last turn as seen once its prompt was typed, so for an owner who works in
   terminals nothing was ever unseen and `ready` never occurred. Now: typing a prompt proves
   the stations before it were seen. The last station is unseen when its outcome is `done` or
   `error` and its work (newest assistant entry or tool result; a recap or notice written later
   is not work) ended after the later of (a) `state.since`, the time Atrium first kept watch on
   this home, and (b) the time of a seen mark that is on that station. A station that is
   `running`, `waiting` or `interrupted` is never unseen by this rule. Programmatic sessions keep
   the old rule. For Atrium-run sessions a mark on the last station likewise stops covering it
   once work lands after the mark. `state.unseen` lists sessions the owner marked unseen: their
   last finished station reads unseen until the next mark.
2. **Marking (adds to §6.3).** The client marks again when the last station's outcome or end
   changes while the session is on screen, so a turn watched to its end is seen. The Network's
   Ready group and the palette offer "Mark all as seen" (one `POST …/seen` per session).
3. **`!command` (adds to §6.1).** A user entry beginning `<bash-input>` starts a `command`
   station whose prompt is `! <command>` (XML entities decoded; credential values masked, best
   effort, with patterns whose quantifiers are all bounded since they run on transcript text). The
   `<bash-stdout>`/`<bash-stderr>` entry after it starts nothing and becomes an info notice
   (stdout then stderr, decoded). `<pasted_content …>` wrappers are removed from prompt text.
4. **Project and cwd (replaces "last cwd" in §5.3).** `entry.cwd` is the directory whose
   subtree holds the most entries, among directories that are not the home directory or above
   it and that hold at least a fifth of their subtree's entries themselves; with no such
   directory, the one used most. `GET /api/dirs/recent` lists the directories of non-programmatic
   sessions before those of programmatic ones.
5. **Transcripts above 64 MB (replaces "last 8 MB only").** The part before the last 8 MB is
   read once as skeleton entries (slim, images dropped, tool-input strings cut at 2,000
   characters) and kept per path (four files at most, checked against the bytes before the cut,
   read again after the tail has grown to 32 MB); the tail is read as before. When the last line
   alone is longer than the tail, the skeleton runs to the end of the last complete line.
6. **Starting.** `npm start` opens the launch link when stdout is a terminal (`ATRIUM_OPEN`
   overrides; never in dev or CI). When the port is held by an Atrium on this home, the process
   prints that link and exits 0 instead of failing. It finds out without sending the token:
   `GET /atrium/proof?nonce=<32 hex>` (no token needed, same Host/Origin check) answers
   `{ app: 'atrium', proof: HMAC-SHA256(token, nonce) }`, and the caller compares.

### 2026-12-29: sessions stay where they are

1. **Quiet is chosen (replaces the last three rows of §6.2).** A session is *kept* once it has been
   live, unseen or raised, or its last turn ended after `state.keepSince` (`state.kept`; never a
   programmatic session). For a kept session the `inferred` question row and the `ready` row hold
   whether or not the last station is seen, so `quiet` is reached only by the owner's choice.
2. **Placement.** `PATCH … { place }` puts a session in `needs_you`, `ready` or `quiet`. It holds for
   the station it was made on, until work lands after it, and never over a running turn or a pending
   Atrium request. Moving to `quiet` also marks the last station seen; marking unseen undoes it.
3. **Order.** `entry.sortAt` is the last station's prompt time, or the `sortAt` the owner's move gave
   it on that station. Lists sort by pinned, then `sortAt` descending; never by `updatedAt`.
4. **Mid-tool.** A live terminal session with an unanswered tool call is `working` from the start, not
   only after 30 seconds; the permission hint still waits for the 30 seconds.
5. A listed session whose transcript exists but momentarily yields no stations keeps its last entry.

### 2026-12-31: renamed to Simul

The product is now **Simul**; read "Atrium" in this document, the plans and the reviews as Simul.
The command is `simul`, settings are `SIMUL_*`, state lives in `~/.simul`, and the canvas tools are
`mcp__simul__*`. The first start moves `~/.atrium` over, `state.json` accepts the old
`atriumSessions` key, the page moves its stored preferences, and transcripts that name
`mcp__atrium__*` still read as canvas calls.
