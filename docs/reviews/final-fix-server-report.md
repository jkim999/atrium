# Final fix — server half: report

Base: `a0f4e0d`. Final commit: `67a5d91`. Commits, in order:

| Commit | What |
|---|---|
| `ac75ef0` | fix: tests never reach the real agent sdk (urgent C1, committed first and on its own) |
| `d04b7e3` | fix: accept the vite dev origin only when ATRIUM_DEV=1 |
| `ff2b6ff` | fix: read command and output tags in linear time |
| `848a55a` | fix: let the websocket subscription own the brief watch |
| `e689d21` | fix: map synthetic, batched, folded and local-command frames as the transcript does |
| `5322249` | fix: one driver per session, idle close for unsent sessions, failures yield to later stations |
| `fd3264f` | test: drive the hub through SdkSession with scripted sdk frames and check live ids against the transcript (also includes a one-line live-map fix the new test exposed: local command output now starts its turn, so its notice gets the right station) |
| `1cf93a5` | fix: canvas feedback records only what was sent, pushes deletions, and quotes agent text safely |
| `0eb9592` | fix: tighter csp, socket caps, owner-only atrium home, no symlinked transcripts, canvas routes only for known sessions |
| `67a5d91` | test: hold the resumed session's events so the bare idle surely follows the send |

Verification at `67a5d91`: `npm run typecheck` is clean. `npx vitest run --project node`: 493/493 passed (441 at base). `npm run e2e`: 14/14 passed on port 4399 with the fake driver. `npx vitest run --project web`: 400/400 passed (that is the other agent's suite; I only ran it).

Except for C1's guard (committed urgently first) and I5 (a test-only finding), each new test was run against the pre-fix code and failed there. To check, I stashed the fix and reran the test.

## C1 (urgent): what was done

- `server/run/real-sdk-guard.ts`: `assertRealSdkAllowed` throws a clear error when `VITEST` is set or `NODE_ENV=test`, unless `ATRIUM_ALLOW_REAL_SDK=1`. It is called by `SdkDriver.start` and `SdkDriver.oneShot` whenever the query function is the SDK's real `query`. The SDK is called from only two places: `query` in `sdk-driver.ts`, and `renameSession` in the default rename in `routes-sessions.ts`, which is guarded too. An injected stand-in `QueryFn` (the scripted SDK used by tests) is allowed.
- `loadConfig(env, runtime)` throws under a test runner if either home would resolve to the real `~/.claude` or `~/.atrium`, whether by default or by env.
- `test/setup/node.ts` is a new node-project setup file, wired in `vitest.config.ts`. It sets `ATRIUM_DRIVER=fake`, deletes `ATRIUM_ALLOW_REAL_SDK`, and fails if either home env var points at a real home. `startTestServer` passes `driver: 'fake'` and stubs `ATRIUM_DRIVER=fake`. The `main.test.ts` child process gets `ATRIUM_DRIVER=fake`.
- `test/server/run/real-sdk-guard.test.ts` mocks the SDK module so that `query` is a spy. Under vitest, `start` and `oneShot` throw the clear error, and `query` is never called. It also starts a server with `ATRIUM_DRIVER` unset (so it gets the real `SdkDriver`) and calls the detail GET (auto-summary), the summary POST and continue. `query` is never called, so no child process is spawned.
- Playwright (`playwright.config.ts`: `ATRIUM_DRIVER=fake`, temp homes under `ATRIUM_E2E_ROOT`) and `npm run demo` (`ATRIUM_DRIVER=fake`, homes from `scripts/demo-home.ts`) already set both explicitly. Confirmed.

## Every finding

### Correctness review

| Id | Status | Commit | Covering test |
|---|---|---|---|
| C1 real SDK reached from tests | fixed | ac75ef0 | `test/server/run/real-sdk-guard.test.ts`; `registry.test.ts` "refuses the real homes under a test runner" |
| I1 continued/forked-but-unsent session never idle-closes | fixed: `open()` arms the idle timer | 5322249 | `test/server/run/hub-lifecycle.test.ts` "idle close covers sessions never sent to" (continue, fork, busy not closed) |
| I2 concurrent continue starts two drivers | fixed: per-id in-flight map, so losers get the winner's promise (result or error). `open()` drops any existing held session first. `pump` closes an orphaned session exactly once | 5322249 | hub-lifecycle "concurrent continues start exactly one driver…", "the losers … get the winner's error" |
| I3 every `<synthetic>` message becomes an error | fixed: only `error` set means an API error (notice `${uuid}:n`, same as the transcript's `isApiErrorMessage`). Other synthetic messages are assistant text `${message.id}:t0`, so live and reload agree. A later error result still shows because `errorShown` is no longer set by a report | e689d21 | live-map.test "a synthetic non-error assistant message…", hub-sdk-stream "a synthetic report (/context) is text; a later error result in the same turn still shows" |
| I4 GET pins a brief watch | fixed: the GET no longer watches, so the WebSocket subscription owns the watch. `watchBrief` on an id the index does not know no longer reads the projects directory | 848a55a | sessions.test "brief watches follow subscriptions, not reads" (2 tests) |
| I5 hub never run on the real event stream; no id parity | fixed: `test/server/run/scripted-sdk.ts` is a scripted `QueryFn`. It runs the real `SdkSession` + `LiveMapper` with the observed frame order (init every turn, `session_state_changed running`, stream events before each assistant message, tool_result users, result, idle; a bare idle after init on resume; idle-before-result variant). It records the transcript the CLI would write for the same turn. Ten hub tests assert that the streamed item ids, types, station uuids and text equal what `entriesToTimeline` derives. They cover create, resume, queued send, synthetic message + error, API error, local command, interrupt, permission and a cut-off stream | fd3264f | `test/server/run/hub-sdk-stream.test.ts` |
| M1 hub `failures` outlive work done elsewhere | fixed: the failure stores `{ message, stationUuid, at }`. `standingFailure` drops it once a different station that started after the failure is last. It still stands if the failed message never reached the transcript | 5322249 | hub-lifecycle "failures stand until the session moves on" (4 tests) |
| M2 `choose` saved before sent | fixed: if the send throws, the choice is reverted with `store.revert`, unless something newer was written in the meantime | 1cf93a5 | canvas routes "a choose whose send fails is not recorded as chosen" |
| M3 `send_edits` marks the current spec | fixed: `markSent(…, sentSpec)` records the spec that was described | 1cf93a5 | canvas routes "send_edits marks as sent only the spec that was described…" |
| M4 deletion not pushed | fixed (server): new `ServerEvent` `visual.removed { sessionId, visualId }`, forwarded from the store's `'removed'`. The client still has to handle it (see below) | 1cf93a5 | canvas routes "DELETE pushes visual.removed to the session" |
| M5 LiveMapper maps grow | fixed: tools are forgotten once answered. Ordinals, stream ordinals and tools are reset at turn end | e689d21 | live-map "a tool answered once is not answered again" |
| M6 batched sends bound to the wrong station | fixed: every uuid in `user_message_uuids` is taken off the queue (turn_started each) and the last becomes the station. A frame mid-turn that names a queued uuid (a fold) moves the station there, as the transcript cuts it | e689d21 | live-map "a batch of sends…", "a message folded in mid-turn…" |
| M7 stream item left `streaming: true` | fixed: open stream items are tracked with their text. A new `message_start` or the turn end emits them finalised (no `streaming`) | e689d21 | live-map "a stream cut off by a retry or the turn end…", "a finalised stream item is not closed again"; hub-sdk-stream "streamed text that a retry cut off…" |
| M8 `local_command_output` ignored live | fixed: info notice `${uuid}:n`. It starts the turn, so its station is right | e689d21, fd3264f | live-map "system/local_command_output -> an info notice"; hub-sdk-stream "a local command…" |
| M9 create cap exceeded by parallel creates | fixed: `create` and `fork` re-check the cap after the `await`, with no await before `open` | 5322249 | hub-lifecycle "parallel creates cannot exceed the cap" |
| M10 bare-idle test may not exercise its case | fixed: the driver's events are held until after the send, and the test asserts the order `init, state:idle` | 67a5d91 | sdk-quirks "a bare idle right after resume…" |
| M11 negative assertions on fixed sleeps | not fixed: they cannot fail falsely, and replacing each with a positive barrier is a broad test rewrite with no defect behind it | — | — |
| WC1 fork without a message | needs a live session (below). I1 now closes such a driver when idle, so it no longer leaks | — | — |
| WC2 busy stuck on a turn with no running signal | resolved by reading the code; it was real. A `result` now always starts the turn (running, turn_started) before ending it, so a result-only local command clears busy | e689d21 | live-map "a result with no other frame…"; hub-sdk-stream "a local command…" |
| WC3 own-pid race at open | fixed: own pids are refreshed when `init` arrives | 5322249 | hub-lifecycle "refreshes own pids when the session reports init" |
| WC4 hub-made notice ids never match transcript ids | real, but its effect depends on the client. Recommended client change below. The parity tests exclude `error-*`/`interrupt-*` ids by design | — | — |
| WC5 slash-command station uuid | needs a live session (below) | — | — |
| WC6 interrupt with queued messages | resolved by reading `sdk.d.ts` (~l.4908): queued messages are cancelled only when the interrupt sets `cancel_queued`, which Atrium never does. They stay queued and run as their own turns, so showing them as sent is correct. Not a defect | — | — |

### Security review

| Id | Status | Commit | Covering test |
|---|---|---|---|
| M1 dev Host/Origin allowance on under `npm start` | fixed: `isDevMode` is `ATRIUM_DEV === '1'`, set only by the `dev` script. `npm start`, `demo` and e2e never accept `:5173` | d04b7e3 | api.test "keeps the dev allowance off unless ATRIUM_DEV=1" (REST origin, REST host, WebSocket origin) |
| M2 quadratic `tagValue` regex | fixed: `between()` (indexOf, linear) replaces `tagValue`'s regex and `notices.ts` `OUTPUT_RE`, which had the same shape. I checked every other regex run on transcript text (`ANSI_RE`, `C1_CSI_RE`, attention's split/strip/boundary regexes, `ATTACHMENT_PARENT`, `shared/text`); none has the shape. The new test also times `cleanSentence` on adversarial runs | ff2b6ff | `test/server/brief/adversarial.test.ts`: 500 KB adversarial entries must finish in under 250 ms. Before the fix they took 2–3.2 s |
| L1 agent text breaks out of quotes in canvas feedback | fixed: agent-written fragments have `"` turned into `”` (feedback `q` and `shared/canvas-diff` `q`) | 1cf93a5 | feedback.test "agent-written text cannot break out of its quotes" |
| L2 token in history, never rotated | not fixed: a one-time launch code needs a client exchange step, and rotating on each start logs out open tabs. Both are client/UX decisions (below) | — | — |
| L3 "Always allow" does not show what it persists | not fixed: it needs the rules and destination in `PermissionRequest` plus the card to render them, which is mostly client work (below) | — | — |
| L4 client route ids not validated | not fixed: client only (below) | — | — |
| L5 CSP gaps | fixed: `connect-src 'self' ws://127.0.0.1:<port> ws://localhost:<port>` (no `:*`), plus `form-action 'none'; object-src 'none'`. I kept explicit ws origins rather than relying on `'self'` covering `ws:`, for older WebKit | 0eb9592 | api.test "puts the CSP on HTML only" (extended) |
| L6 growth keyed by client input; no socket cap | fixed: canvas routes 404 an id the index does not know before touching the store. `watchBrief` does no I/O for unknown ids (848a55a). At most 64 sockets in all and 8 unauthenticated; extra ones are closed with 1013 | 0eb9592, 848a55a | canvas routes "an id the index does not know is 404…"; ws.test "socket caps" |
| L7 `~/.atrium` created 0755 | fixed: the home is created 0700 and chmod 0700 at start. Session dirs are created 0700 | 0eb9592 | auth.test "keeps the Atrium home owner-only (0700)…" |
| L8 `findTranscript` follows symlinks | fixed: `lstat`, so a symlinked transcript is not found (and never appended to) | 0eb9592 | registry.test "never follows a symlinked transcript" |

## Rulings

- The real-SDK guard keys on the real `query` function, not on `SdkDriver` as a whole. That lets the scripted `QueryFn` run the real `SdkSession` under vitest. With the SDK module mocked, the guard still fires, because the mocked `query` is the default.
- `loadConfig` takes a second `runtime` env argument, so the defaults test can still check `~/.claude` and `~/.atrium` without tripping the guard.
- Session-index `HubView.failed` now returns `HubFailure | null` instead of a string. `standingFailure` decides in `buildSession` whether it still stands.
- `runner-hub.ts` grew past 400 lines. Its constants, messages, option types and the `Held` record moved to `server/run/hub-held.ts` and are re-exported, so imports did not change.
- In the scripted SDK, the CLI emits no idle between two turns when input is waiting. The mapper relies on this: any uuid still queued at an idle is treated as folded. That matches the existing reading of the live runs, but it is listed as a live check below.

## Client changes recommended (not made; `web/**` is the other agent's)

1. **`visual.removed`** (`web/src/state/canvas.ts`, the event switch at about l.136 and l.305): on `{ type: 'visual.removed', sessionId, visualId }`, drop that visual from the session's canvas state, and close it if it is open.
2. **Empty finalised text** (`web/src/session/items/AssistantText.tsx` / `Conversation.tsx`): a stream cut off before any text now arrives as an `assistant_text` with `text: ''` and no `streaming`. Render nothing for an empty, non-streaming reply.
3. **WC4, hub-made notices** (`error-<uuid>`, `interrupt-<uuid>` ids): these have no transcript twin, and the transcript's own "Interrupted" is `${markerUuid}:n`. When a REST timeline refetch replaces or merges live items for a held session, treat the refetch as authoritative for notices, or drop hub-made notices whose station also has a transcript notice with the same level and text. Otherwise "Interrupted" or an error can show twice.
4. **L4**: in `SessionView` (`useParams().id`), render "not found" unless the id matches `SESSION_ID_RE` from `@shared/text`. In `web/src/state/open-session.ts`, `encodeURIComponent` every path segment (`/sessions/${id}/…`, and `requestId` at about l.264).
5. **L2**: print a one-time launch code (`?c=<nonce>`, single use, 60 s) and have the client exchange it via a new `POST /api/session-token`. The server side would be small, but it changes the client's boot path, so I left it.
6. **L3**: carry the suggestion rules and destination in `PermissionRequest` and show "Always allow `Bash(npm test:*)` in this project". Optionally offer a session-only variant.

## Live checks left for the coordinator (need a real session)

1. **Fork with no message (WC1)**: after `resume` + `forkSession: true` and `sessionId`, does the CLI write the forked transcript before the first message? If not, `POST /fork` returns 504 (the driver now idle-closes). The alternative is the SDK's `forkSession()` followed by a continue, but it remaps every uuid.
2. **Slash-command uuid (WC5)**: send `/cost` from Atrium. Does the transcript's `<command-name>` user entry carry Atrium's sent uuid?
3. **`local_command_output` uuid (M8)**: is the frame's `uuid` the same as the uuid of the transcript entry holding that output? Live uses `${uuid}:n`. If the uuids differ, the notice appears twice after a reload merge.
4. **Between turns with input waiting**: when a message sent during a turn gets its own turn (not folded), does the CLI emit `session_state_changed: idle` between the two turns? The mapper treats anything still queued at an idle as folded.
5. **`/context` and `/usage` (I3)**: confirm the synthetic assistant message has no `error` field, and that the transcript entry has no `isApiErrorMessage`.
6. **Batched sends (M6)**: send two messages quickly. Confirm `user_message_uuids` lists both and that the transcript writes both as user entries before the reply.
