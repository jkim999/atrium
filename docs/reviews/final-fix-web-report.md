# Final fix — web client, re-entry gaps, small server changes: report

Base: `0915477`. Final commit: `8be7b14`. Status: DONE_WITH_CONCERNS.

Gate at `8be7b14`: `npm run typecheck` clean; `npm test` 973/973 (node 504, web 469); `npm run e2e` 16/16 (reduced motion); `ATRIUM_E2E_MOTION=on npm run e2e` 16/16. `npx playwright test --repeat-each=3` 48/48 at `d1cfb4a` (one commit earlier; the last commit touches one web file and no spec).

## Commits

| Commit | What |
|---|---|
| `2cef276` | Part C: interrupted and cut-off standing sentences, cut-off outcome, titles from the summary headline |
| `50ac37f` | C1 and the shortcut audit: shared guard, card focus rule, live region, `⌥A` / `a`, focus after a card settles |
| `b3fd6d7` | The announcement uses the hub's own sentence (follow-up to `50ac37f`, see Concerns 1) |
| `8522440` | I1–I5, I7 (cards), M1–M7, M9, B1–B5, reconnect "worth checking" items, e2e specs |
| `189711f` | I6: rail is one tab stop |
| `4362e5f` | I7 (plan step); Part D (a): add step, inline rename |
| `32190d4` | Worth checking: overlapping `load()` |
| `5e8342f` | Worth checking: re-render on every delta |
| `baab4ca` | Worth checking: diagram opens on a fragment |
| `3c3b061` | Part D (b): README note |
| `79433e9` | Two things the browser run showed (see "Found while verifying") |
| `d1cfb4a` | e2e (m) made robust to a scrolling rail; README lists the new flows and the test count |
| `8be7b14` | A flaky plan test exposed a real race in the step refocus; fixed |

## Every finding and item

"Red first" says whether I ran the test against the pre-fix code and saw it fail. Where it says "no", the test was written with or after the fix and only run green.

### Part A — review findings

| Id | Status | Commit | Covering test | Red first |
|---|---|---|---|---|
| C1 card steals focus | fixed | `50ac37f`, `b3fd6d7` | `session/card-focus.test.tsx` (7 tests), `ui/keys.test.tsx` | yes (3 of the 7 fail on the old focus rule) |
| I1 visuals arrive silently | fixed | `8522440` | `state/canvas.test.tsx` "viewed revisions" (6), `session/reentry.test.tsx` "a visual the owner has not seen" (4), e2e (o), (p) | no |
| I2 dead cards after reconnect | fixed | `8522440` | `state/open-session-reconnect.test.tsx` "settles cards…" | yes |
| I3 `visual.removed` | fixed | `8522440` | `state/canvas.test.tsx` "visual.removed drops…", "a hydrate after expectFresh…"; `canvas/CanvasPanel.test.tsx` "visual.removed takes the visual off…" | no |
| I4 hub notices duplicated | fixed | `8522440` | `open-session-reconnect.test.tsx` "keeps one Interrupted…", "drops a hub error notice…", `mergeRefetched` (3) | yes |
| I5 first `j` skips the top row | fixed | `8522440` | `network/Network.test.tsx` "the first j lands on the top row…", "the first k…", "coming back from a session…"; e2e (a), (j). The old `Network.test` case, the arrow-key case that encoded the same skip, and both e2e specs are corrected | n/a (existing tests asserted the bug) |
| I6 rail in the tab order | fixed | `189711f` | `session/Rail.test.tsx` "is one stop in the tab order…", "a session that has no mark…" | no |
| I7 focus lost to body | fixed | `50ac37f` (cards), `4362e5f` (plan) | `card-focus.test.tsx` "after a card is answered…" (2); `canvas/PlanOptions.test.tsx` "after a move, focus stays…" | plan: yes; cards: no |
| M1 empty finished reply | fixed | `8522440` | `reentry.test.tsx` "an empty finished reply leaves no block…" | no |
| M2 route ids, path encoding | fixed | `8522440` | `reentry.test.tsx` "a route that is not a session id…"; `state/open-session.test.tsx` "encodes ids it puts into a path" | store test: yes |
| M3 project name one letter | fixed | `8522440` | `Network.test.tsx` "keeps the project name whole…" (asserts markup and the CSS rules) | no |
| M4 composer clears typed text | fixed | `8522440` | `reentry.test.tsx` "text typed while a message is being sent stays…" | no |
| M5 seen mark in a hidden tab | fixed | `8522440` | `open-session.test.tsx` "a session opened in a background tab…" | yes |
| M6 tool reads "running" | fixed | `8522440` | `reentry.test.tsx` "a tool call with no result" (3) | no |
| M7 "Waiting in the terminal" when not live | fixed | `8522440` | `reentry.test.tsx` "a session that is not live anywhere…" | no |
| M8 Approve stays offered | fixed | `8522440` | `PlanOptions.test.tsx` "an approved plan says so…" | no |
| M9 resolved question record | fixed | `8522440` | `reentry.test.tsx` "an Atrium-run question can be answered in the Brief…" (asserts the record text) | no |
| WC1 re-render on every delta | real; fixed | `5e8342f` | `session/streaming.test.tsx` | no |
| WC2 `load()` out of order | real; fixed | `32190d4` | `state/sessions.test.tsx` (3 new) | no |
| WC3 `summaryState` pending forever | real; fixed | `8522440` | `open-session-reconnect.test.tsx` "a summary request whose answer was lost…" | yes |
| WC4 60-node diagram opens on a fragment | real; a "More off-stage · Show all" control appears when a readable fit cannot show everything | `baab4ca` | `diagram/routing.test.tsx` "knows when a readable fit leaves part…", `diagram/controls.test.tsx` | no |
| WC5 hub `error-*` notices | real; same fix as I4 | `8522440` | `open-session-reconnect.test.tsx` "drops a hub error notice the same way…" | yes |
| Product obs. 1–3 | fixed by Part C | `2cef276` | below | |
| Product obs. 4–6 | fixed by B2, B3 | `8522440` | below | |
| Product obs. 7 | fixed by Part D (a) | `4362e5f` | below | |
| Product obs. 8 (multi-select) | not built, as instructed; noted in README "Not in this build" | `3c3b061` | — | |

Server-report follow-ups 1–4 are I3, M1, I4 and M2 above. Follow-ups 5 (launch code) and 6 (permission suggestion rules) need server changes outside the allowed list and were not touched.

### Part B — arrival and re-entry

| Item | Status | Commit | Covering test |
|---|---|---|---|
| B1 unviewed visuals always signalled | fixed | `8522440`, `79433e9` | as I1; `reentry.test.tsx` "a session this page just started shows the Canvas…", "does not switch for a session opened later…"; e2e (o) "first prompt draws a visual → the Canvas shows it without a click", (p) return visit. e2e (d), (e), (f), (i) no longer click the Canvas tab |
| B2 "Since you left" goes to what was missed | fixed | `8522440`, `79433e9` | `reentry.test.tsx` "since you left takes the owner to what they missed" (4) |
| B3 questions readable where the owner looks | fixed | `8522440` | `reentry.test.tsx` "questions are readable where the owner looks" (6) |
| B4 no-result tool call reads "interrupted" | fixed | `8522440` | as M6 |
| B5 header back arrow removed | fixed | `8522440` | `reentry.test.tsx` "the header has no back arrow…" |

### Part C — server

| Item | Status | Commit | Covering test | Red first |
|---|---|---|---|---|
| C1 interrupted standing | fixed | `2cef276` | `test/server/brief/attention.test.ts` "a turn that was cut short" (first three) | yes |
| C2 cut off with an unanswered request | fixed | `2cef276` | same file (next three); `test/server/index/entry.test.ts` "a turn cut off…" | yes |
| C3 titles from the summary headline | fixed | `2cef276` | `test/server/index/entry.test.ts` "titles" (3) | yes |

Files: `server/brief/digest.ts`, `server/brief/attention.ts`, `server/index/entry.ts`. No other server file changed. No dependency, `package.json`, config or `shared/**` change.

### Part D

| Item | Status | Commit | Covering test |
|---|---|---|---|
| (a) Add step, inline rename | built | `4362e5f`, `8be7b14` | `PlanOptions.test.tsx` "PlanView: the owner's own steps…" (6). `shared/canvas-diff.ts` already produced `added step "…"` and `renamed step "…" to "…"`; no change there |
| (b) multi-select | not built; README | `3c3b061` | — |

## How the main pieces work

- **Shortcut guard** (`web/src/ui/keys.ts`): `shortcutBlocked(event)` is true when the event was handled, a modifier is held, or the target or `document.activeElement` is an input, textarea, select, anything editable, or inside a `dialog` / `role="dialog"` / `aria-modal`. Every document-level handler uses it: Network keys, Session keys, the rail's `⌥↑`/`⌥↓`, and the diagram's edit keys. Element-level handlers (tabs, the Line, roving lists, composer, fields) were read and left alone. `⌘K` stays global by design.
- **Cards** (`session/card-focus.tsx`): a card takes focus on arrival only when focus is not in a field, a dialog or another card. Otherwise a visually hidden `role="status"` line names it, the composer hint shows `⌥ A answer the card above`, and `⌥A` moves focus to the first open card. `⌥A` works from text fields (it matches `event.code`, so macOS's `å` is not typed); `a` does the same outside fields.
- **Viewed revisions** (`state/viewed-visuals.ts`, `state/canvas-store.ts`): `localStorage['atrium.viewed-visuals']` holds `{ sessionId: { visualId: revision } }`. The unviewed set is derived on every store update: a visual is unviewed when its revision is newer than its mark; the visual on screen is marked at its revision; a revision the owner made is marked. Marks are dropped on `visual.removed`, on `sessions.changed.removed`, and at page start for sessions the server no longer lists.
- **Canvas events** now reach the store from `open()` onward (the open session forwards them), not only while `CanvasPanel` is mounted, so a visual drawn while the session is still loading is kept.
- **Reconnect** (`session/model.ts` `mergeRefetched`, `settleDropped`): the refetched page sets the order for what it covers; held items it does not know stay behind it; a hub notice (`interrupt-*`, `error-*`) is dropped when the page has a notice with the same station, level and text.
- **Question drafts** (`session/question-drafts.ts`) live outside the card, so the Brief's card and the conversation's show the same answer. The answered record reads the answer from the tool result text (`"question"="answer"`), and the one-line card record uses the answers kept at `decide()`.

## Rulings

1. **Interrupted overrides a summary or recap.** The dispatch says `standingSource` stays `label`. I made the "Interrupted — …" and "Cut off while waiting to run …" sentences win over a saved summary or recap in the ready and quiet rows; otherwise an auto-summarised session would still not read as interrupted.
2. **The one key is `⌥A`, with `a` as its single-key form.** A single key cannot work from a text field, which is exactly where a card finds the owner.
3. **An empty focused composer also keeps focus.** The dispatch says a card must never take focus from a text field that has focus; after sending a prompt the composer is such a field. The card is then announced and one key away.
4. **A never-shown visual counts as unviewed.** On the first visit from a browser, every existing visual of a session is badged once.
5. **The new-session switch keeps the existing politeness rules**: not while the field in focus has text, not within 10 s of the owner choosing a tab, not when the panel is hidden.
6. **An answered question's card record disappears once the turn carries the answer**, so the question and answer are not shown twice.
7. **Add step commits only once it has a name.** Pressing Add opens a title field in place; Escape or an empty name adds nothing. Between steps the control is a small point on the line that takes no room.
8. **B5 narrow widths**: the rail and its home mark stay in the layout at every width, so no separate header route was needed. Checked at 600 px.

## Found while verifying, and fixed (`79433e9`, `8be7b14`)

- An app-initiated tab switch was written to the panel preferences, so after any drawing arrived every later session opened on the Canvas tab and hid "Since you left". `showTab` now holds for the open view only.
- "Jump to latest" was offered after a jump to a station even when the whole conversation fit on screen.
- The step title field's refocus ran a frame late and could take focus from wherever the owner had gone meanwhile. It now only acts when focus was left on the page.

## Verified in a browser

Headless Chromium 1440×900 against `npm run demo` on port 4412 (fake driver, synthetic homes), scripts kept in the scratchpad. Server stopped and the demo home removed afterwards. Each check below ran in light and dark with identical results and no console errors (two expected connection errors during the forced restart).

- **C1**: typed `I was typing `, a permission arrived, typed `a careful note \ b c gh`. Composer held the whole string and kept focus, the Brief tab stayed selected, the URL did not change, the live region read "Claude wants to run npm test. Press Option A to go to it." `⌥A` put focus on the card and left the draft alone.
- **I5**: the first `j` on a fresh Network focused the top row.
- **I6**: from the page, the tab stops were home, search, one rail mark, then the header.
- **I7**: after Allow once, and after Submit answers in the Brief, focus was in the composer. After Move up on a plan step, focus was on the moved step.
- **I1 / B1**: first prompt "give me options" opened on the Canvas. A diagram drawn while on the Network: on return the tab read "Canvas 1 new", "Since you left" listed the turn and "Claude drew Auth service", and that entry opened the diagram.
- **B2**: the returned session opened at the unseen turn; the turn link scrolled to it.
- **I3**: deleting the visual through the API removed its tab from the open canvas.
- **I2, B4, C2**: `kill -9` with a permission open, restart on the same homes: the card became "Cancelled Bash npm test the turn ended first", the tool row read "interrupted", the header and the Network row read "Cut off while waiting to run npm test".
- **C1 (server)**: an interrupted turn's row read "Interrupted — Working through it ."
- **B3**: the demo's terminal question showed its question and both options in the Brief ("Left waiting on a question"); a live question was answerable in the Brief, in step with the card; afterwards the turn read "Claude asked / Answered / Which database should it use? / Postgres" with no `AskUserQuestion` row.
- **Part D, M8**: added a step between two steps, renamed one by double-click, the bar read "3 changes not sent" with all three sentences, Send put the chip in the conversation, Approve showed "Approved at revision 4".
- **B5**: at 600 px the rail's home mark was visible and worked; no header arrow.
- **M3**: rows in the non-git directory show the whole project name.

Screenshots inspected: card while typing (light), card focused (dark), the Network (light), return with "since you left" (dark), live question (light), terminal question (dark), plan hover (dark), plan edited (light), after restart (dark), narrow (light). The others were captured and not opened.

Not checked in a browser: the "Show all" control on an over-large diagram (the fake driver cannot draw one); M5 in a real background tab; M4 with a slow network; F2 on a focused diagram node; the last commit's refocus guard (unit tests only).

## Shortcut map, as it now stands

| Where | Keys | Does |
|---|---|---|
| Anywhere (text fields too) | `⌘K` / `Ctrl+K` | open or close the palette |
| Palette | `↑` `↓` (wrap), `Home` `End` (empty query), `Enter`, `Esc` | move, run, close |
| Network | `j` / `↓`, `k` / `↑` | next / previous row; the first press lands on the top row, or on the row last opened |
| Network | `→` / `←` | into a row's stations / back to its title |
| Network | `Enter` | open the focused row or station |
| Network | `n` | New session |
| Network | `/` | focus the project filter |
| New session panel | `⌘Enter` / `Ctrl+Enter`, `Esc` | start, close |
| Session | `⌥A` (text fields too), or `a` | focus the permission, question or plan card that is waiting (new) |
| Session | `⌥↑` / `⌥↓` | previous / next session on the rail |
| Session | `g` then `h` | back to the Network |
| Session | `[` / `]` | previous / next turn |
| Session | `b` / `c` | Brief / Canvas tab |
| Session | `\` | collapse or show the side panel |
| Session | `F2` | rename the session (on a focused diagram node or plan step: rename that) |
| Rail | `Tab` reaches one mark; `↑` `↓` `Home` `End` move between marks; `Enter` opens (new) |
| Composer | `Enter`, `Shift+Enter`, `Esc` | send, newline, interrupt while working |
| Header line | `←` `→` `Home` `End`, `Esc` | move between turns, hide the tip |
| Panel resizer | `←` / `→` | resize in 24 px steps |
| Tabs | `←` `→` `Home` `End` | switch tab |
| Canvas | `Enter` / `Space` on a node, step or row | ask about it |
| Plan | double-click a step title, or `F2` on the step | rename it; `Enter` keeps, `Esc` cancels (new) |
| Plan | "Add step" between steps and at the end of a phase | type a name, `Enter` adds, `Esc` cancels (new) |
| Diagram edit mode | `Backspace` / `Delete`, `⌘Z` / `Ctrl+Z` | delete the selection, undo |

Every single-key shortcut, and `⌥↑`/`⌥↓`, is inert while a text field, anything editable or a dialog (the palette or any popover) has focus. `⌥A` is inert only over a dialog.

## Concerns

1. **`50ac37f` was committed with two e2e specs failing.** My gate command piped through `tail` and I did not see the failures until after the commit. The live region repeated the card title, so `getByText` matched twice; `b3fd6d7` fixes the wording and the two specs. Every later commit was gated by a script that stops on the first failure.
2. **`189711f` … `3c3b061` were gated together**, once, on the tree that held all of them, not one by one. `8522440` is one large commit because its parts share `SessionView.tsx` and `open-session.ts`. For that commit I staged `web/src` as a directory after listing the status, instead of naming each path.
3. **Demo and e2e rows now often read "Fake session summary".** Part C3 takes the saved summary's headline, and the fake driver writes the same headline for every session. Real summaries differ. The fix is in `server/run/fake-driver.ts`, outside the server changes I was allowed.
4. **Most web tests were not run red first** (see the column above). They assert the reported behaviour, but only the ones marked "yes" were seen failing on the old code.
5. **`test/server/brief/adversarial.test.ts` "cleanSentence on long runs of markup characters" failed once** in a full run (360 ms against a 250 ms bound) and passed alone and in every later run. It is a wall-clock assertion; I did not change it or `cleanSentence`.

## Known gaps

- While an Atrium-run question waits, it appears three times: the turn's record, the card under it, and the Brief's card. The turn record could drop its options when a card is open.
- The page-start prune of viewed marks (`pruneViewedVisuals` in `state/live.ts`) has no test of its fetch path; `pruneViewed` and `forgetSessions` are tested.
- The `F2` fix on a diagram node (`preventDefault`, so the session's rename does not also open) has no test.
- Function length: `SessionLayout` (about 110 lines, mostly JSX) and `SinceYouLeft` (about 55) exceed the 50-line guide. `server/index/session-index.ts` is 487 lines, as it was.
- A session opened within 30 s of being started here still brings its first drawing forward on a second visit inside that window.
