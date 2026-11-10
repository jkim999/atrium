# Final review — server half (shared/, server/, test/, scripts/, e2e/ as evidence)

Reviewer: independent, read-only. Base: `main` at a0f4e0d. `npm run typecheck` clean; `npx vitest run --project node` 441/441 pass.

Counts: Critical 1 · Important 5 · Minor 11 · Worth checking 6

---

## Critical

### C1. The node test suite calls the real Agent SDK (real model, real Claude home) through auto-summary
- `test/server/http/helpers.ts:44-47` starts the server with `startServer({ claudeHome, atriumHome, port: 0 }, …)` and passes no `driver`. `server/main.ts:90` takes `driver` from `loadConfig()`, which defaults to `'sdk'` when `ATRIUM_DRIVER` is unset (`server/config.ts:24`). Neither `vitest.config.ts` nor the helpers set it.
- `server/main.ts:109` gives that `SdkDriver` to the `Summarizer`. `server/http/routes-sessions.ts:60` calls `maybeAutoSummarize(...)` on every `GET /api/sessions/:id`. `autoSummary` defaults to true (`server/store/state.ts:9`), and the `plain` fixture has 3 finished stations, so `Summarizer.request` → `SdkDriver.oneShot` → the SDK's `query()` with model `claude-haiku-5-5`.
- **Verified by probe.** I ran the suite under a scratch vitest config whose setup file replaced `SdkDriver.prototype.oneShot`/`start` with a logger and changed nothing else. `test/server/http/sessions.test.ts` alone reached `SdkDriver.oneShot called claude-haiku-5-5` 3 times. The whole node suite reached it 4 times.
- Failure: every `npm test` starts a Claude Code CLI with the owner's credentials and the real `~/.claude` (auth, settings). It can spend real model quota and leave a CLI child running after the worker ends. This breaks two Global Constraints: "No test may call a real model" and "must never read or write the real ones". Coverage doesn't show it because `sdk-driver.ts` is excluded from coverage.
- Note: the permitted run `npx vitest run --project node` that I did as part of this review took this path too, so the owner's account may show up to 4 haiku summary calls from it.
- Fix:
  1. In `startTestServer`, default to `driver: new FakeDriver({ claudeHome: homes.claudeHome })`. Also set `vi.stubEnv('ATRIUM_DRIVER', 'fake')` there and add `test.env: { ATRIUM_DRIVER: 'fake' }` in `vitest.config.ts` (node project).
  2. Add a tripwire: `SdkDriver` throws when `process.env.VITEST` is set.
  3. Add a test that asserts the tripwire.

---

## Important

### I1. A session that is continued (or forked) but never sent a message holds its Claude Code process forever
- `server/run/runner-hub.ts:233-253` (`open`) never calls `scheduleIdle`. The idle timer is armed only in `stateChanged('idle')` after a turn ran (`:339-342`: `if (!h.ran) return;` comes before `scheduleIdle`) and in `permissionResolved`. The bare idle the CLI sends after a resume is ignored on purpose (`:338-339`), so it never arms the timer either.
- Failure: the owner clicks Continue (`web/src/session/Composer.tsx:61`) on a few sessions to look at them, or forks one, then navigates away without sending. Each one keeps a live CLI child (hundreds of MB) and a `live: 'atrium'` entry until the server stops, or until the 12-session cap evicts it. A fork whose `indexedEntry` times out (504) leaks the same way.
- Fix: call `this.scheduleIdle(id)` at the end of `open()`. `scheduleIdle` already does nothing while busy or pending, and `sendNow`/`onPermission` already clear the timer. Add a hub test: `continue` with no send closes after `idleMs`.

### I2. Two concurrent `continue` calls start two drivers for the same session and orphan the first
- `server/run/runner-hub.ts:152-158`: `if (this.held.has(id)) return;` is checked before `await this.otherLive(id)` (registry read + `ps`, tens of ms). Both calls get past the check and both call `open()`. `:245` `this.held.set(id, …)` overwrites the first `Held` and `:244` overwrites the first `Init`.
- What happens to the first session: its `pump` breaks on its next event (`:279`). Its `finally` (`:286-287`) sees `h?.session !== session` and never calls `dropHeld`, so `session.close()` is never called. For `SdkSession` that means `input.end()`/`q.close()` never run. Whether the CLI child dies then depends on the SDK's generator `return()` semantics.
- Failure: a double-click on Continue, or two tabs, resumes the same transcript in two CLI processes. One is untracked and is not covered by idle close, the cap or shutdown.
- Fix: keep a `starting: Set<string>` (or re-check `held.has(id)` after the await) and make the second call a no-op. In `open()`, if a `Held` already exists, `dropHeld` it first. In `pump`'s `finally`, call `session.close()` whenever the session is no longer the held one. Add a test: `Promise.all([continue(id), continue(id)])` → `driver.start` called once.

### I3. Live mapping turns every `<synthetic>` assistant message into a red error notice
- `server/run/live-map.ts:161`: `if (m.error !== undefined || message.model === '<synthetic>')` → `level: 'error'` notice.
- The SDK uses synthetic assistant messages for things that are not errors. `sdk.d.ts:3803` and `:3807` say the `/context` report and the `/usage` report are each "carried on the synthetic assistant message that delivers" the table/text.
- The transcript path marks an error only when `isApiErrorMessage === true` (`server/brief/stations.ts:84-85`). It renders the same entry as `assistant_text` with id `${message.id}:t0`.
- Failure: the owner sends `/context` from the composer. Live, it shows as a red error notice with id `${uuid}:n`. After a reload it is plain text with a different id, so live and reload disagree. Also, `itemsArrived` (`runner-hub.ts:314`) sets `errorShown: true`. A real error result later in the same turn then gets no notice, but `failures` is still set, so the session shows `failed` with nothing in the conversation to explain it.
- Fix: treat only `m.error !== undefined` (or `isApiErrorMessage`) as an error. Map other synthetic messages through `blockItem` like any assistant message. Add a live-map test with a synthetic, non-error message.

### I4. `GET /api/sessions/:id` adds a brief watch that only a WebSocket unsubscribe removes, so a full transcript can stay in memory for the server's lifetime
- `server/http/routes-sessions.ts:58`: `index.watchBrief(id)` runs on every detail GET. `briefWatch` keeps the reader and the full un-slimmed entries retained (`server/index/session-index.ts:209-211`, `407-412`). Only `unwatchBrief` releases them, and it runs only from `Sockets.release` when the last subscriber of that id leaves (`server/http/ws.ts:135-137`).
- Failure: the owner opens session A (subscribe A + GET A). The GET on a large transcript is still reading when they move to B through the rail or palette, so A is unsubscribed → `unwatchBrief(A)`. Then GET A finishes → `watchBrief(A)` again with no subscriber. Every such race (and every detail GET from a client with no socket) pins a full transcript. Detail retention is meant to be bounded by `DETAIL_LRU = 6`, but the watch set has no bound. This is the memory problem Task 4 r1 fixed.
- Fix: remove `watchBrief` from the GET route and let the subscription own it (`createSockets` already maps subscribe → `watchBrief`). Or watch only when `sockets.subscriberCount(id) > 0`.

### I5. The hub is never tested with the real event stream, and nothing checks live ids against transcript ids
- Every hub and route test drives `RunnerHub` with `FakeDriver`, which emits `DriverEvent`s directly. `LiveMapper` is tested only on its own (`test/server/run/live-map.test.ts`).
- So the real order is never run through the hub: `result` → `idle`, then `session_state_changed idle` → folded `turn_started` + a second `idle`; `init` every turn; a `stream_event` that begins a turn before the first `assistant`. Nothing tests that the hub stays consistent across that order (busy, station, queued, errorShown).
- Nothing feeds one synthetic SDK message sequence to `LiveMapper` and the matching transcript lines to `entriesToTimeline` and asserts equal ids, types and `stationUuid`. The "one source while live / keyed by uuid" design depends on exactly that. Today it rests on one manual live check, and I3 shows the two paths already differ.
- Fix: add a `ScriptedSdkDriver` test double that runs recorded `SDKMessage` arrays through the real `SdkSession`, using an injected `QueryFn` (the constructor already accepts one). Run the hub tests for create, queued/folded send, interrupt, error result and permission on it. Add a parity test, `LiveMapper(messages)` vs `entriesToTimeline(lines)`, for text, thinking, tool, tool_result, API error and synthetic messages.

---

## Minor

- **M1. Hub `failures` outlive work done elsewhere.** `server/run/runner-hub.ts:357`, cleared only at `:263` (sendNow); read for every session at `server/index/session-index.ts:387,428` and `server/brief/attention.ts:137`. An Atrium turn crashes, then the owner carries on successfully in a terminal (`claude --resume`). The entry stays `failed` / "Stopped on an error: Claude Code stopped unexpectedly." until Atrium restarts. I think "kept until the next message" is too narrow. Fix: store `{ message, stationUuid }` and apply it only while the chain's last station is still that station.
- **M2. `choose` is saved before the message is sent.** `server/http/routes-canvas.ts:124-125`: `applyAction` persists `chosen` and `markSent`, then `hub.send` can throw (`also_open`, `not_live` after an idle close between `has()` and `send`). The visual then shows the option as chosen, but Claude was never told. Fix: build the message from the would-be visual, send it, then persist (or roll back on failure).
- **M3. `send_edits` marks the current spec as sent, not the spec that was described.** `routes-canvas.ts:126` → `store.markSent` (`server/canvas/store.ts:229-233`) re-reads the visual and sets `agentSpec = v.spec`. An owner PUT that lands during `await hub.send` (otherLive does `ps` + registry reads) is recorded as sent but was never described to Claude. Fix: pass the sent revision and refuse or skip if it changed.
- **M4. Visual deletion is not pushed.** `store.remove` emits `'removed'` (`store.ts:242`), but `registerCanvasRoutes` forwards only `'changed'` (`routes-canvas.ts:94`), and `ServerEvent` has no removal event. Other tabs keep a deleted visual until they refetch.
- **M5. Per-session maps in `LiveMapper` grow without bound.** `live-map.ts:49-53`: `ordinals`, `streamOrdinals` and `tools` (`:181`) are never pruned. `tools` keeps every tool item, including the full `input`, which is uncapped (Write/Edit bodies), for as long as the driver is held. Fix: delete from `tools` once a result arrives. Clear the ordinals and `tools` in `end()`; ids stay stable because message ids are per response.
- **M6. Batched sends are bound to the wrong station.** `live-map.ts:89-90` uses only `user_message_uuid`. Per `sdk.d.ts:3761`, messages sent close together run as one turn whose `user_message_uuid` is the last one. The earlier uuids stay in `queue`, the hub keeps them `pending` until idle, and the later `session_state_changed idle` fires `turn_started` for them, which resets the hub's `station` after the turn ended (`runner-hub.ts:305-309`). Fix: take every uuid in `user_message_uuids` off the queue at `begin`.
- **M7. A streamed text item can be left `streaming: true` with partial text.** `live-map.ts:132-155`: an interrupted or retried stream (a new `message_start` after an API retry) leaves an earlier item that no `assistant` message ever finalises. Fix: in `end()` and on a new `message_start`, emit the open block ids with `streaming` cleared, or drop them if they are empty.
- **M8. `system/local_command_output` is ignored live** (`live-map.ts:110`). `/cost` and similar commands show nothing until reload, when `localOutput` renders them as a notice.
- **M9. The create cap can be exceeded.** `runner-hub.ts:142-146`: `checkCap()` runs before `await addAtriumSession`, so N parallel creates at `size = 11` all pass. Fix: reserve the slot synchronously, or re-check after the await.
- **M10. One test can pass without testing anything.** `test/server/run/sdk-quirks.test.ts:64-71`, "a bare idle right after resume…": `continue` doesn't await the fake's init, so the bare idle may arrive before `send`, and the case the test names is never exercised. Fix: await the init/idle event (or expose a hook) before sending.
- **M11. Negative assertions rely on fixed sleeps.** Examples: `ws.test.ts:133,142`, `session-index.test.ts:268,278,304`, `wiring.test.ts:173`, `runner-hub.test.ts:124`. They cannot fail falsely, but they pass if the event would have come after the window. Prefer a positive barrier (a later event that must come after the one being excluded).

---

## Worth checking (not verified; needs a live run or SDK source)

1. **Fork with `resume` + `forkSession: true` and no message** (`runner-hub.ts:160-168`, `routes-run.ts:90-94`). If the CLI writes the forked transcript only on the first appended message (live checks 2-4 covered resume, not fork), `indexedEntry` returns 504 after 5 + 10 s. With I1, the fork driver then leaks. The fake copies the transcript at once (`fake-driver.ts:43`), so tests can't see this. Consider the SDK's `forkSession()` function (`sdk.d.ts:877`), which writes the copy, followed by a normal `continue` of the new id.
2. **Busy flag stuck on a turn with no `running` signal.** `sendNow` sets `busy: true, ran: false`, and only `begin()` (stream, assistant, tool_result or `session_state_changed running`) sets `ran`. If a turn produces only `system/local_command_output` + `result` and no `session_state_changed running`, the idle is ignored (`runner-hub.ts:339`). The entry then stays `working`, later sends are queued as pending, and no idle timer is set. Check one local slash command live. A robust fix is a distinct `turn_end` event from `result` that clears busy whenever the hub itself set it.
3. **Own-pid race at open.** `refreshOwnPids` runs once right after `driver.start` (`runner-hub.ts:250`) and then only on `send`/`continue`. If `ps` runs before the CLI child exists, the index shows the session's own child as "also open in terminal (pid N)" (`session-index.ts:376-377`), which disables the composer until the next send refreshes the set. Refresh own pids on `init`, or in `reloadRegistry` when a hub-held id gains a registry pid.
4. **Hub-made notice ids never match transcript ids.** `error-${randomUUID()}` and `interrupt-${randomUUID()}` (`runner-hub.ts:324,360`) vs the transcript's `${uuid}:n`. If the client ever merges a REST timeline refetch with live items while the session is held, "Interrupted" and errors appear twice. That depends on web behaviour, which this review does not cover.
5. **Slash-command stations sent from Atrium.** The live user item is keyed by Atrium's uuid. Check that the CLI's `<command-name>` transcript entry carries the same uuid. If not, a seen mark posted with the live uuid doesn't resolve (`digest.ts:173-190` → -1), and every station of an Atrium-origin session reads as unseen.
6. **Interrupt with queued messages.** `releaseQueued` (`runner-hub.ts:348-352`) shows queued messages as no longer pending once the interrupted turn goes idle. If the SDK drops queued messages on interrupt (see `cancel_queued`, `sdk.d.ts:4908`), they show as sent but never get a turn or a transcript line.
