# Builds and cross-model review

Design, 2026-11-19. Status: awaiting the owner's review. Extends
`2026-11-10-atrium-design.md`; product truth stays in `PRODUCT.md`, look and motion
in `DESIGN.md`.

## 1. Why

The owner works in a fixed flow: planning, writing a spec, writing an implementation
plan, building, review. Atrium shows each session's turns but not where a piece of
work stands in that flow, and a piece of work often spans several sessions.

The owner also wants the review done by a model from a different vendor than the one
that wrote the code, because a model reviewing its own work shares its blind spots.
Today that means copying context into another tool by hand.

## 2. What is built

1. **Build**: a named piece of work above sessions, with five phases and their state.
2. **Phase track**: the five phases drawn in Atrium's transit notation, in every title
   block and in a new Build tab of the session side panel.
3. **Cross-model review**: one action that has Codex (or Claude) review the build's
   diff against its spec and plan, read-only, and returns findings the owner triages
   and sends to the implementing session.

Out of scope, on purpose: running Codex as an implementer (starting, reading or
resuming Codex sessions), automatic reviews, grouping or filtering the Network by
build, reviewers beyond Codex and Claude. The reviewer interface (§6.1) is shaped so
a Codex implementer can be added later without changing it.

## 3. The build

```ts
Build = {
  id: string                      // uuid
  title: string
  cwd: string                     // the repo the work happens in
  baseRef: string | null          // commit the work started from; null outside git
  sessionIds: string[]            // member sessions, oldest first
  specPath: string | null         // relative to cwd; found or set by hand
  planPath: string | null
  implementer: 'claude' | 'codex' | 'other'   // who wrote the code; default 'claude'
  phaseOverrides: Partial<Record<Phase, 'done' | 'skipped'>>
  evidence: Partial<Record<Phase, { sessionId: string; stationUuid: string; at: number }>>
  lastEditBy: { sessionId: string; at: number } | null   // the implementing session
  createdAt: number
  closedAt: number | null         // the owner marked the build finished
}
Phase = 'explore' | 'spec' | 'plan' | 'implement' | 'review'
```

Stored one file per build at `ATRIUM_HOME/builds/<id>/build.json`, written
atomically like `state.json`. A session belongs to at most one build.

**Creating one.** Never automatic. Three ways in:

- "Track as a build" in the session header menu and the palette. Title defaults to
  the session's title; `baseRef` defaults to the merge-base with the default branch
  when the session is on another branch, otherwise to the current `HEAD`.
- A one-line offer in the Brief when a session that is in no build writes a file
  under a spec or plan directory (§4): "This looks like a build. Track it".
- "Add to build…" on any other session, choosing from open builds in the same repo.
  A fork of a member session joins its build.

`baseRef`, `specPath`, `planPath`, `implementer` and the title are editable in the
Build tab. Removing a session from a build, and deleting a build, never touch the
sessions themselves.

## 4. Phase state

The phases are labelled **Explore, Spec, Plan, Implement, Review**. The owner's own
words were planning, spec, implementation spec, build, review; the labels differ in
two places so that no word is used twice on one screen: "Plan" would name both the
first and third phase, and "Build" both the object and its fourth phase.

Each phase is `ahead`, `active`, `done` or `skipped`. Evidence is recorded on the build the first time it is seen, as the index reads
each member session, and is never withdrawn (deleting the spec file later does not
un-start the Spec phase). State is then derived from the stored evidence, the
overrides and the build's reviews.

| Phase | Evidence that it started | Done when |
|---|---|---|
| Explore | A member session has a turn | Evidence of any later phase |
| Spec | A member session wrote a file matching `**/specs/**/*.md` or `*-design.md`, or `specPath` is set | Evidence of a later phase |
| Plan | A member session wrote a file matching `**/plans/**/*.md` (which covers Claude Code's own plan-mode files), or `planPath` is set | Evidence of a later phase |
| Implement | A member session edited a file that is neither the spec nor the plan, after the plan phase's evidence (or after the spec's when there is no plan) | A review has started |
| Review | A review exists (§6) | The latest review is settled (§6.4) and not outdated |

Rules:

- The **active** phase is the latest one with evidence that is not done. Earlier
  phases with no evidence are `skipped`; later ones are `ahead`.
- The first matching spec and plan file fill `specPath` and `planPath` when they are
  null. A hand-set path wins and is never replaced.
- An override forces `done` or `skipped` for one phase and can be cleared. There is
  no override to `active`: the owner moves forward by marking the current phase done.
- A review is **outdated** when the diff from `baseRef` has changed since it ran
  (compared by a hash of the diff). An outdated review returns the phase to `active`.
  The hash is rechecked when the Build tab loads the build and when a member session
  finishes a turn, not on every index pass.
- Two pure functions, tested on their own: `evidenceFrom(build, sessionId, brief)`
  returns the evidence a brief adds, and `phasesOf(build, reviews)` returns the five
  states.

## 5. How it looks and behaves

Reviewed against `DESIGN.md`, impeccable's Operate rules and Emil Kowalski's motion
rules on 2026-11-19; the reasons are in §5.7.

### 5.1 Notation: phases are stretches, not stations

A turn is a station: a point on a session's line. A phase is a **stretch**: a length
of track. The phase track is five short segments end to end, never discs, so it
cannot be mistaken for a second line of turns and reuses no glyph that already means
something else.

| Segment | Phase state |
|---|---|
| Solid, text colour | Done |
| Solid, ending in a ring | Active (it does not pulse: nothing on a line does) |
| Solid, ending in the large ring with a dot, amber | Review has findings waiting for the owner |
| Hairline (`--rule-strong`) | Ahead |
| Not drawn; the gap stays | Skipped |

State is shape first; amber appears only for "yours", as everywhere else. No new
colour, no severity colours (§5.5).

### 5.2 The phase mark, in every title block

`DESIGN.md` gives every session a title block (title; project · branch · model ·
turns). A session in a build gains one item on that meta line, in the row and in the
session header alike: the five-segment track at 40 × 8 px followed by the active
phase's name as a word ("Review"). The word is what is read at a glance; the track
says how far along. With findings waiting the header's reads "Review · 3 to triage"; the
row's stays the word alone, in amber, because the row's standing sentence already counts
the findings and the project and branch need the room.

- It sits on the existing meta line, so no row or header changes height. When the
  line is short of room the project name truncates first, then the branch.
- Its accessible name is the sentence: "Build: Atrium reviews. Review, 3 findings to
  triage."
- A closed build shows five solid segments and the word "Done", in `--text-3`.

### 5.3 A review that needs the owner is a session that needs the owner

Atrium's promise is that the Network says what needs you. A finished review with
open findings therefore moves the build's **implementing session** (the member that
last edited files) into Needs you, with the standing sentence "Codex review: 2
blockers, 1 major to triage" and a new standing source `review`. It leaves when the
review is settled. The other member sessions show the amber phase mark and stay in
their groups. The move uses the existing row glide and single amber underline.

"Open" means not yet triaged: a finding that is sent, dismissed or fixed does not
count. When the implementing session is also in another state:

- **Working**: Needs you wins. The findings wait on the owner whatever the session
  is doing.
- **Stopped (failed)**: Needs you wins, and the sentence names both ("Codex review:
  2 blockers to triage · last turn failed").
- **Already Needs you for a question or permission**: it stays, and the question or
  permission leads the standing sentence because it blocks the session; the phase
  mark carries the findings count.
- **Review outdated with findings still open**: it stays in Needs you until they
  are dismissed or a new round replaces them.

### 5.4 The Build tab

A third tab beside Brief and Canvas, present only for sessions in a build; it carries
the amber count badge for open findings, as the Canvas tab does for unviewed visuals.
`g b` opens it (added to `Shortcuts.tsx` in the same change). Ruled sections, no
cards, top to bottom:

1. **Track.** The five segments at full panel width with a label under each.
   Selecting a phase goes to the turn where it began, in whichever member session
   that was, exactly as a station on a line opens its turn. Each is a button named
   by its state ("Spec, done").
2. **Artifacts.** Spec, plan, base ref: mono, one row each, copy on the row, "Set" in
   place of a missing one ("No spec found · Set a path").
3. **Sessions.** Member sessions as state marks with titles; each navigates.
4. **Review.** §5.5.

Overrides are rare, so they are not on the track: a `…` menu on the tab holds "Mark
Explore done", "Skip Plan", "Clear overrides", "Edit build", "Close build", "Stop
tracking". The same actions are in the palette.

### 5.5 The Review section, state by state

There is no review dialog. The section is its own form.

- **Nothing reviewed yet (or the phase is not reached).** One sentence teaching the
  surface: "A second model reads the diff against the spec and plan, and you choose
  which findings go back." Under it the one primary button, "Review with Codex", and
  one line in `--text-3`: "Sends 14 files (+420 −88), the spec and the plan to OpenAI
  on your account." An optional one-line focus field. "Change reviewer or base" is a
  disclosure holding the reviewer choice and the base ref; closed by default.
- **Unavailable.** The button is dimmed, does not answer hover or press, and its
  line says why and what to do: "Codex is not signed in. Run `npx codex login`."
  Likewise "Not a git repository" and "Nothing has changed since `a1b2c3d`".
- **Running.** The ring, the elapsed time and what the reviewer is doing, in the
  same form as a running turn ("Codex · reading server/build/phases.ts · 2:14"),
  with Cancel. No spinner and no progress bar: the duration is not knowable. Leaving
  the tab or the session does not interrupt it.
- **Failed or cancelled.** One line with the reason and "Try again".
- **Findings.** A header line: reviewer and model, verdict in words ("Changes
  requested"), age. The summary as prose, capped at 72 characters. Then findings as
  ruled rows grouped under "Blockers 2", "Major 1", "Minor 4", "Notes 1". Severity is
  the group heading and the order; there are no coloured pills, because state inks
  belong to lines and state marks only. A row is checkbox, title, `file:line` in
  mono. Blockers are open; other rows expand on selection to the detail and the
  suggestion. Blockers and majors start checked.
- **Actions.** Exactly one primary at a time. With findings checked: "Send 3 to
  session" is primary; "Review again" and "Dismiss" are plain. With nothing left
  open: "Review again" is plain and nothing is primary. Sending to a session other
  than the default is a split choice on the button, not a second step.
- **After sending.** The sent findings collapse to one record: "3 sent to Rate
  limits for the public API · 14:02", which links to that turn. Dismissed ones
  collapse to "2 dismissed · Show". Dismiss has no confirmation; the record's "Show"
  restores them.
- **Outdated.** A line above the findings: "The code changed after this review." and
  "Review again" becomes the primary.
- **Earlier rounds.** One line each ("Round 1 · Codex · 5 findings, 4 fixed"),
  expandable.

Everything a reviewer wrote is rendered as plain text.

### 5.6 Motion

Only state changes that happen while the owner is looking are animated; nothing
plays on load, on tab switch, or for anything started from the keyboard.

| Moment | What happens | Time |
|---|---|---|
| A phase completes | Its segment draws out, then the ring moves to the next | 280 ms, `--ease-out` |
| Findings arrive | The list rises 6 px in as one group (no stagger) | 220 ms |
| Findings sent or dismissed | They are replaced by their one-line record, without motion | — |
| Session moves to Needs you | Existing row glide and amber underline | 260 ms |

Under `prefers-reduced-motion` each is an opacity change of at most 150 ms or
nothing. No new easing, duration or keyframe names beyond the existing tokens.

### 5.7 What the design review changed, and why

| Before | After | Why |
|---|---|---|
| Five discs under the row's meta line | Five segments plus the phase word, on the meta line | Discs would read as a second line of turns; a new line would change the row height the first draft promised to keep |
| Hollow tick for ahead, bar for skipped | Hairline segment, undrawn segment | The tick already means a slash command and the bar already means older turns not drawn |
| Tooltip names the active phase | The phase is written as a word | A tooltip cannot be read at a glance, which is the row's whole job |
| Open findings shown only by an amber mark | The implementing session moves to Needs you | Otherwise a finished review sits unnoticed in Quiet |
| Review dialog | The Review section is the form | A modal for one button, one optional field and a disclosure is a modal as first thought |
| Selecting a phase opens an override menu | Selecting a phase goes to the turn that began it; overrides in a `…` menu | Everything else on a line navigates when selected; overrides are rare |
| Severity implied by colour | Severity is a group heading and the order | `DESIGN.md` keeps state inks for lines and state marks, and Graphite has no hues to spend |
| "Send to session", "Review again" side by side | One primary at a time, with a count in its label | Never two primary buttons side by side |
| Confirmation left unspecified for Dismiss | No confirmation; a one-line record restores | Undo is cheaper than a dialog and matches how answered cards collapse |
| Spinner implied for a 1–15 minute review | Ring, elapsed time, current activity, Cancel | Same form as a running turn; a bar would promise a duration nobody knows |
| Plan, Spec, Impl. plan, Build, Review | Explore, Spec, Plan, Implement, Review | No word twice on one screen; no abbreviation |
| Segment animation on every render | Only on a live change, never on load or from the keyboard | Derived state would otherwise animate each time the page opens |

## 6. Cross-model review

### 6.1 Reviewer interface

```ts
interface Reviewer {
  id: 'codex' | 'claude'
  /** Cheap check: installed and signed in. Never a model call. */
  available(): Promise<{ ok: true } | { ok: false; reason: string }>
  review(input: ReviewInput, signal: AbortSignal): Promise<ReviewOutput>
}
ReviewInput  = { cwd, baseRef, diff, diffStat, specText, planText, focus, prior: Finding[] }
ReviewOutput = { verdict: 'approve' | 'changes', summary: string, findings: RawFinding[], model: string }
RawFinding   = { severity: 'blocker' | 'major' | 'minor' | 'note', title, detail,
                 file?: string, line?: number, suggestion?: string }
```

Atrium, not the reviewer, runs git (`execFile`, no shell): `git diff <baseRef>`
including uncommitted changes, plus `--stat`. The diff goes into the prompt up to
200 KB; beyond that the prompt carries the stat and the file list and tells the
reviewer to read the files in `cwd`. Spec and plan text are read from `specPath` and
`planPath`. `prior` carries the previous round's findings so the reviewer can say
which were fixed.

Reviewers:

- **Codex** — `@openai/codex-sdk` (which carries the `codex` binary as a
  dependency), on the owner's existing Codex sign-in. One thread per review with
  `sandboxMode: 'read-only'`, `approvalPolicy: 'never'`,
  `networkAccessEnabled: false`, `webSearchMode: 'disabled'`,
  `workingDirectory: cwd`, and `outputSchema` set to the `ReviewOutput` JSON schema.
  The model is Codex's own configured default unless the owner picks one.
- **Claude** — the Agent SDK, headless, tools limited to Read, Grep and Glob, every
  other tool denied, default model `opus`. Run the same way the summariser's one-shot
  is, so it does not appear as a session.
- **Fake** — scripted, for `ATRIUM_DRIVER=fake`, the demo and every test.

The default reviewer is the vendor that did not write the code: `implementer:
'claude'` offers Codex first, `'codex'` offers Claude first. Both stay selectable.

### 6.2 Running one

`ReviewService` on the server. A review starts only from the owner's click ("Review with Codex" in the Build tab,
or the palette, which opens the tab at that button). Atrium never starts one by
itself.

- One review per build at a time; a second request returns 409.
- Timeout 15 minutes; cancellable; a cancelled or failed review is kept with its
  reason and does not count as evidence for the Review phase.
- Progress is pushed over the socket as `review.changed` (running, then the result).
  When notifications are on, a finished review raises one.
- While it runs the reviewer's current activity (the file or command in hand) is
  pushed with the elapsed time (§5.5).
- Unavailable reviewer, no git repo, or an empty diff: no model is called (§5.5).

### 6.3 Stored review

```ts
Review = {
  id, buildId, round: number, reviewer: 'codex' | 'claude', model: string,
  baseRef, diffHash, focus,
  status: 'running' | 'done' | 'failed' | 'cancelled', error?: string,
  startedAt, endedAt?,
  verdict?, summary?,
  findings: (RawFinding & { id: string, state: 'open' | 'sent' | 'dismissed' | 'fixed' })[]
}
```

At `ATRIUM_HOME/builds/<id>/reviews/<reviewId>.json`. The diff itself is not stored.

### 6.4 Findings and the loop

The Build tab shows the latest review as §5.5 describes.

- **Send to session** sends the checked findings as one message to a member session
  the owner picks (default: the one that last edited files), continuing it first if
  it is stopped, through the same path the Brief's answer uses. Those findings become
  `sent`. The message says which model reviewed and quotes the findings as data.
- **Review again** starts the next round with the previous findings as `prior`; the
  reviewer's answer marks each `fixed` or leaves it open in the new round.
- A review is **settled** when it has no `open` finding. An `approve` with no
  findings is settled at once.

The owner's selection is the only route from reviewer output to an implementing
session. Nothing a reviewer writes is sent, run or rendered as markup without it:
findings are displayed as plain text.

## 7. Server and client shape

| Unit | Responsibility |
|---|---|
| `shared/schema/build.ts` | Zod schemas for Build, Phase, Review, Finding, and the route bodies |
| `server/build/store.ts` | Read, write, list builds and reviews; emits `changed` |
| `server/build/phases.ts` | `phasesOf` (pure) |
| `server/build/git.ts` | `baseRefFor`, `diffSince`, `diffHash` |
| `server/review/reviewer.ts`, `codex-reviewer.ts`, `claude-reviewer.ts`, `fake-reviewer.ts` | §6.1 |
| `server/review/prompt.ts` | The review prompt and the reply parser (pure) |
| `server/review/service.ts` | §6.2 |
| `server/http/routes-builds.ts` | `GET/POST /api/builds`, `GET/PATCH/DELETE /api/builds/:id`, `POST …/sessions`, `POST …/reviews`, `POST …/reviews/:rid/cancel`, `PATCH …/findings/:fid`, `POST …/reviews/:rid/send` |
| `web/src/build/` | `PhaseTrack`, `PhaseMark`, `BuildPanel`, `ReviewSection`, `Findings`, `builds` store |

`SessionEntry` gains `build?: { id, title, phases, openFindings }` so rows need no
second request; `StandingSource` gains `review`; the attention rules in
`server/brief/attention.ts` gain the §5.3 case.
All routes sit behind the existing token and envelope; bodies are validated with
the shared schemas; ids are checked against the uuid pattern before touching disk.

## 8. Cost, privacy, safety

- A review sends the diff, the spec and the plan to the reviewer's vendor on the
  owner's account. For Codex this is the first time Atrium sends anything to OpenAI.
  The Review section says so in one line under its button, and the README's "Model calls Atrium makes"
  section gains a "Model calls you start" entry.
- Reviews are explicit, one per click. No background reviews, no retries.
- Codex runs read-only, without network, without approvals. The Claude reviewer has
  no Bash, Edit or Write.
- Tests and the demo use the fake reviewer. A guard like `real-sdk-guard` refuses to
  construct the Codex or Claude reviewer under a test runner.
- Logs carry build id, reviewer, duration and outcome; never prompt or finding text.

## 8a. Turning it off

One switch, `settings.builds` (default on), in the palette as "Builds and reviews:
on / off", beside the automatic-summaries switch. Off means the feature is not
there: no phase mark, no Build tab, no "Track as a build" or Brief offer, no `g b`,
no session raised to Needs you by a review, no evidence recorded, and the server
refuses to start a review (409 `builds_off`). A running review is cancelled.
Nothing is deleted: builds, evidence and reviews stay on disk and return when the
switch is turned back on.

## 9. Testing

- Unit: `phasesOf` over every evidence combination, overrides and outdated reviews;
  prompt building, the 200 KB switch, reply parsing including malformed replies;
  store round-trips; git helpers against a temp repo.
- Integration: the routes with the fake reviewer, including 409 on a second review,
  cancel, timeout, an unavailable reviewer, a non-git directory.
- Component: `PhaseTrack` and `PhaseMark` per state with accessible names; findings triage;
  the send flow continuing a stopped session.
- End to end: the demo home gains one build mid-review; a test runs a fake review,
  dismisses one finding, sends the rest, and sees the session leave Needs you and the
  Review segment settle.
- One live check by hand before hand-back, announced first: a real Codex review of
  a small diff in a scratch repo.

## 10. To confirm in the plan's first task

A short spike, before anything is built on it: that the Codex SDK at 0.170.0 accepts
the thread options in §6.1 together, returns JSON matching `outputSchema`, and runs
on the existing sign-in in `~/.codex`. If the read-only sandbox cannot run under
those options, the fallback is the diff-in-prompt path with no repo access.
