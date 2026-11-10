# Final review: web client

Reviewer: independent, read-only. Base: working tree on `main`, 2026-11-10.
How it was checked: I read `web/src/state`, `api`, `session`, `canvas` (stores, panel, frame), `network` (Network, keys, row CSS) and the follow-ups in `final-fix-server-report.md`. I ran `npm run typecheck` (clean) and `npx vitest run --project web` (400/400). I drove a demo build on port 4391 (fake driver, demo homes under the scratchpad) with Playwright scripts kept outside the repo. On top of the demo I added stress data: a 300-character title, a 5,000-line tool result, 60 nodes on one diagram, 40 visuals and 200 more sessions. I also killed and restarted the server on the same homes, twice with SIGTERM and once with SIGKILL, and I stopped the server at the end.

Severity: **Critical** means the product is visibly wrong or unusable in ordinary use, or data is lost. **Important** means it will bite in plausible use. **Minor** is everything else. Every Critical and Important finding below was reproduced in the running demo or traced through the code path quoted.

---

## Critical

### C1. A permission or question card takes focus from the composer, so what the owner types next fires session shortcuts
- `web/src/session/CardShell.tsx:40-43`: `if (!document.activeElement?.closest('.ses-card')) ref.current?.focus();`
- Repro (demo): start a session ("hi") and click into the composer. Type `I was typing `. Then send `permission please` to the session (I used `POST /api/sessions/:id/messages`, which is the same as Claude asking mid-turn). Keep typing `a careful note`.
  - What happens: focus moves to the card's `<section tabindex=-1>`. The composer value stays `"I was typing "`, so the rest is lost. Because the focus target is not a text field, every keystroke is handled by `useSessionKeys` (`keys.ts:25-37`). The `c` in "careful" switched the panel to Canvas. A `\` would hide the panel, `b` would switch tabs, and `g` then `h` would navigate home. The same thing happens while the owner is typing in the canvas Ask popover, a diagram rename field or the plan note.
  - What should happen: a card that arrives while the owner is typing in any text field must not take focus. Announce it instead (for example `role="status"` text "Claude is asking for permission"), and let `Tab` or a shortcut reach it.
- Fix: guard with `isTextField(document.activeElement)` as well as `.ses-card`. Only take focus when focus is on `body` or `#main`.

## Important

### I1. Visuals Claude draws while the owner is not on the session arrive silently: no badge, no switch, nothing in "since you left"
- `web/src/state/canvas.ts:102-112` (`hydrate` never marks anything unviewed), `web/src/session/canvas-arrivals.ts:31-40` (it reacts only to live `visual.changed` events while the session view is mounted), `web/src/canvas/CanvasPanel.tsx:110` (events are applied only while mounted), and `SinceYouLeft.tsx` (it has no visual facts).
- Repro A, returning (demo): open a new session, go back to the Network, send it `draw a diagram`, then open it again. The tabs read `["Brief","Canvas"]` with no badge. "1 turn since you left" lists only the prompt "draw a diagram". The diagram is invisible until the owner happens to click Canvas.
- Repro B, the first prompt: start a new session with the first message "give me options". The visual is drawn before the session view subscribes. The Brief stays selected and the Canvas tab has no badge (screenshot 30). The e2e tests (d), (f) and (i) all click the Canvas tab by hand, so they cannot see this.
- What should happen: the return view should say that Claude drew or redrew something. That is the product's second job meeting its first.
- Fix: store a per-session "visuals viewed at" mark, or compare `visual.updatedAt` and `origin === 'agent'` against the seen mark that the server already keeps. Mark those visuals unviewed in `hydrate`. Add a line to SinceYouLeft ("Drew *Auth service* · updated *Token cache plan*") that opens the canvas. Apply the same auto-switch rule on first hydrate when an agent visual is newer than the visit start.

### I2. After a reconnect, cards for requests that died with the server stay clickable forever
- `web/src/state/open-session.ts:156-165` (`adopt` with `first=false` merges `detail.pendingPermissions` into `s.permissions` and never settles the ones the server dropped) and `:168-175` (`refresh`).
- Repro (demo): start a session with "needs permission again" and wait for the card. `kill -9` the server, then restart it on the same homes. The client reconnects and refetches, but the card still shows Allow once / Always allow / Deny. Clicking Allow gives "This request is no longer waiting for an answer. Your answer was not sent; try again." Trying again can never succeed. The server reports `pendingPermissions: 0, live: none`. Any `permission.resolved` missed during a socket drop has the same effect, for example a turn interrupted or ended while the tab was disconnected.
- Fix: in `refresh`, mark every request in `s.permissions` that is unresolved and absent from `detail.pendingPermissions` as `resolutions[id] = 'cancelled'`. Add a test that drives `onLiveReconnect`. `open-session.test.tsx` has no reconnect test at all.

### I3. Follow-up 1 (confirmed): `visual.removed` is not handled
- `web/src/state/canvas.ts:135-137` (`apply` only knows `visual.changed`), `:304-306` (`canvasFor().apply` filters to `visual.changed`), and the stale comment at `:191` ("the server sends no event for a removal"). The event exists in `shared/schema/protocol.ts:45`.
- Repro (demo): with the canvas open on "Auth service", call `DELETE /api/sessions/:id/visuals/:vid` from elsewhere (another tab, or the agent's tooling later). The tab "Diagram: Auth service" stays on screen, and Ask, Edit and Delete on it act on a visual the server no longer has. A refetch on reconnect does not remove it either, because `hydrate` only adds.
- Fix: in `apply`, handle `visual.removed` the way `keepOnly` does for one id (drop it from `visuals`, `order`, `unviewed`, `pendingEdits`, `confirmed` and `dismissed`, and reselect `order.at(-1)`). Make `hydrate` drop ids the server no longer lists. Also clear `queues` and `waiting` for the key.

### I4. Follow-up 3 (WC4, confirmed by code path): hub-made notices are duplicated and misplaced after a reconnect refetch
- `web/src/session/model.ts:8-14` (`upsertItems` appends every id it has not seen at the end) and `web/src/state/open-session.ts:161` (`refresh` merges the page into the live items).
- Path: on the real SDK, an interrupt shows the hub's `interrupt-<uuid>` notice (`server/run/runner-hub.ts:295`) and a driver error shows `error-<uuid>` (`:332`). After a socket drop, `refresh` fetches the page, which carries the transcript's own `${markerUuid}:n` "Interrupted". That id is new, so it is appended after everything else, including later turns. The result is "Interrupted" twice, and the second copy sits under the wrong turn. The fake driver writes matching ids, so the demo cannot show this. I checked that it does not reproduce there.
- Fix: in `refresh`, drop held notices whose id starts with `interrupt-` or `error-` when the page has a notice with the same `stationUuid`, `level` and `text`. More generally, treat the refetched page as authoritative for the range it covers: replace the held items from the page's first id onward with the page, then re-append only the still-`pending` user items and any `streaming` item. That also fixes the ordering of anything else missed while disconnected.

### I5. On the Network, `j` from a fresh page skips the top session, and the tests assert the skip
- `web/src/network/use-network-keys.ts:28-31`: when no row has focus, `from = keys.current` (that is, `order[0]`), so the first `j` lands on `order[1]`.
- Repro (demo): load `/` and press `j`. Focus lands on "Set up storage", the second "Needs you" row. Pressing `Enter` opens it. "Rate limits for the public API", the top row and the one that needs the owner most, is skipped. The same happens on every return to the Network, because `activeId` is reset on remount.
- Tests that encode the bug: `web/src/network/Network.test.tsx:98-105` expects `j` to focus "Second", and `e2e/network.spec.ts:71-72` names the first `j` target `second`.
- Fix: when `focusedRow()` is null, focus `keys.current` (or `order[0]`) instead of stepping. Remember the last opened row so the Network restores focus to it on return. Correct both tests.

### I6. The session rail puts every session in the tab order
- `web/src/session/Rail.tsx:160-169`: each `RailMark` is a plain `<Link>`.
- Repro (demo, 223 sessions): open a session and press Tab. Stops 4 to 223+ are rail marks ("Bulk session 0 … — Quiet", …) before the header, conversation or composer. "Skip to content" helps only if the owner knows to use it first.
- Fix: make the rail one tab stop with roving `tabIndex` (the current session gets 0, the rest -1, and Up/Down move within it), the same pattern the Network rows already use.

### I7. Focus is lost to `<body>` after the common card and plan actions
- After answering a question or permission card: `web/src/session/Cards.tsx:23` replaces the card, including the focused button, with `ResolvedRecord`. Repro: "ask me a question", pick Postgres, then Enter on "Submit answers". `document.activeElement` is `body`.
- After moving a plan step across a phase: `web/src/canvas/PlanView.tsx:129-143`. The step re-mounts in the other phase's `<ol>`. Repro: on "Token cache plan", focus "Move up" on "Add the token cache" and press Enter. Focus goes to `body`.
- Fix: for cards, focus the composer (or the resolved record, made focusable) when a card settles. For plan steps, after `onEdit`, refocus the same action on the moved step through `[data-step-id]` in an effect.

## Minor

- **M1. Follow-up 2 (confirmed): an empty finished reply renders an empty block.** `web/src/session/items/AssistantText.tsx:6-12` and `Conversation.tsx:50` render `<div class="ses-reply"><Markdown text=""/></div>` for `{ text: '', streaming: false }`, which leaves a gap in the turn. Fix: `if (!streaming && text.trim() === '') return null;`, or filter it in `groups.ts` next to `isEmptyThinking`.
- **M2. Follow-up 4 (L4, confirmed): route ids are not validated and path segments are not encoded.** `web/src/session/SessionView.tsx:205`, and `web/src/state/open-session.ts:84, 101, 183, 249, 260, 264, 278, 292, 300, 313, 320`, and `web/src/state/canvas.ts:156, 208, 246`. Repro: `/s/..%2Fdirs%2Frecent` makes the client `GET /api/dirs/recent` and `/api/dirs/recent/timeline`. It also subscribes the socket to that string and shows "could not be loaded / Try again" instead of "not found". Fix: test `SESSION_ID_RE` from `@shared/text` in `SessionView` and render `SessionMissing`. Wrap every interpolated id and request id in `encodeURIComponent`.
- **M3. With no git branch, the project name shrinks to one letter on the Network.** `web/src/network/network.css:190-207`: `.session-row__place` has no flex growth, so `.session-row__project { max-width: 70% }` resolves against a shrink-to-fit box. Repro: every session in the non-git demo directory reads "d…" for "demo" (screenshot 70). Fix: `.session-row__place { flex: 1 1 auto; }`, and drop the 70% cap when there is no branch.
- **M4. The composer clears text typed while a send is in flight.** `web/src/session/Composer.tsx:122-125` runs `setDraft('')` after `await onSend(text)`. Anything typed during the round trip is wiped. Fix: clear only if `draft` still equals the text that was sent, or remove the sent prefix.
- **M5. The seen mark fires even when the tab is not visible.** `web/src/state/open-session.ts:207` arms the 3 s timer without checking `document.visibilityState`. A session opened in a background tab is marked seen unread, which breaks spec §6.3's "on screen for three seconds". Fix: start the timer on `visibilitychange` to visible.
- **M6. A tool with no result reads "running" in cobalt on a session that is not running.** `web/src/session/items/ToolItem.tsx:8, 21`. Repro: after the server restart, "needs permission" shows `Bash npm test … running` under a Quiet header and the "This session is not running" note (screenshot 41). Fix: pass `entry.running` down and say "no result" when the session is not running.
- **M7. "Waiting in the terminal" shows for a session that is not live anywhere.** `web/src/session/BriefPanel.tsx:30-32`. Repro: "Rate limits for the public API" shows it beside "This session is not running. Continue it here". Fix: word it on `entry.live` ("Left waiting on a question" when `live === 'none'`).
- **M8. Approve plan stays offered after approval.** `web/src/canvas/PlanView.tsx:146`. After "Approved the plan" the footer still shows an active "Approve plan", with no record that it was approved. Fix: show "Approved at revision N" until the plan changes.
- **M9. Resolved question records repeat the tool name and drop the answer.** `CardShell.tsx` `ResolvedRecord` reads "Answered AskUserQuestion AskUserQuestion". It should show the question and the chosen answer.

## Worth checking (not verified)

- **The session view re-renders on every streamed delta.** `web/src/session/SessionView.tsx:111` (`useOpenSession()` with no selector) re-renders `SessionLayout`, the Header, the Brief and `CanvasPanel` (its `onSend`/`onFork` are new closures each time) on every `timeline.delta`. Together with `groupItems`, which copies arrays on every item (`groups.ts:63-71`), streaming beside a 60-node diagram may stutter. Profile it, then select slices.
- **`useSessions.load()` responses can apply out of order.** `web/src/state/sessions.ts:101-112`. A reconnect `load()` and a filter-widening `load()` can resolve out of order, and either can overwrite `sessions.changed` events that arrived while it was in flight. Add a request sequence number and drop stale replies.
- **`summaryState` can stay `pending` forever** if the 202 is accepted but `summary.ready`/`failed` is lost to a socket drop (`open-session.ts:295-305`). Reset it in `refresh`.
- **The 60-node diagram opens on a fragment** (screenshot 73) because of the 0.5 fit floor, and nothing says that more lies off-stage. Check whether a minimap or a "fit all" hint is needed.
- **Hub-made `error-*` notices** follow the same path as I4 for failed turns.

## Tests

- `Network.test.tsx:98-105` and `e2e/network.spec.ts:71-72` assert the row-skipping `j` (I5).
- `state/canvas.test.tsx:21` asserts that `hydrate` marks nothing unviewed. That is true, but it is exactly the gap behind I1. No test covers a visual that arrives while the owner is away, or one drawn by the first prompt.
- `open-session.test.tsx` has no test of the reconnect path (`onLiveReconnect` → `refresh`), so I2 and I4 have no coverage.
- No test covers `visual.removed`, card focus while a text field has content (C1), or focus after a card settles or a step moves (I7).
- The e2e canvas specs click the Canvas tab before looking, so they would pass with arrival signalling broken.

## Product observations (cold reader, demo)

1. **Network, Quiet group, row "take it slow please":** the standing sentence is "Working through it ." beside a half-filled glyph. The turn was interrupted, but the row reads as busy, and the word "interrupted" appears nowhere on the Network.
2. **Network, rows for Atrium-started sessions:** they are titled by their first prompt, so three rows read "give me options" with identical meta ("d…", see M3). I could not tell them apart without opening each one.
3. **Network, "needs permission" row after the server restart:** the standing sentence is the prompt itself, and the row is Quiet. Nothing says the turn was cut off with a request unanswered.
4. **Session "Rate limits…" (needs you), Brief panel and conversation:** the question text is shown, but its options ("Per API key" / "Per IP address") appear nowhere unless I expand the `AskUserQuestion` tool row. I could not answer "what does it need from me" in seconds.
5. **Session "Rework the docs navigation", "3 turns since you left":** the listed turns are not links, and the conversation opens at the bottom. Reading what I missed means scrolling up and finding turn 3 by hand.
6. **Session "ask me a question", after answering:** the conversation shows "AskUserQuestion" and "Going with Postgres." The question and my answer are not on the page, so a later reader cannot see what was decided.
7. **Canvas, plan "Token cache plan":** I can skip or move steps but cannot point at a gap between steps or add a step. To say "add a migration step before the cache", I had to type it in the comment field.
8. **Canvas, diagram "Auth service":** I can select one node or edge, but I cannot select two nodes or a group. To ask "why do these two both talk to DB", I had to describe the pair in text.
