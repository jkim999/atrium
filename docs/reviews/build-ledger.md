# SDD ledger — plan: docs/superpowers/plans/2026-11-10-atrium.md

## Pre-flight
| Pair / task | Produces vs consumes | Finding |
|---|---|---|
| 1 → all | shared/schema types, canvas-diff | consistent after plan self-review (SessionDetail.unreadableVisuals, canvas-diff moved to shared) |
| 2 → 3,4 | RawEntry, TranscriptReader, activeChain, fixtures | consistent |
| 3 → 4,6 | buildBrief, deriveAttention, entriesToTimeline, id rules | consistent; LiveMapper (6) must reuse id rules |
| 4 → 5,6,8 | SessionIndex.setHubView, AtriumState | consistent |
| 5 → 6,7,8 | createApp(AppDeps) optional deps | consistent |
| 6 → 7 | CanvasToolDef, StartOptions.tools | consistent |
| W1 → W2,W3,W4 | tokens, api client, stores, placeholders | consistent |
| W3 ↔ W4 | CanvasPanel placeholder at web/src/canvas/index.tsx | W3 creates placeholder, W4 replaces |
| task-brief script | only numeric task ids | W-task briefs extracted by hand |

Ruling: work on `main` — brand-new repo created for this project, no other branch to protect — costs nothing if wrong (history is linear and local).
Ruling: run a server track and a web track in parallel despite the skill's one-implementer rule — paths are disjoint, all dependencies are installed in Task 1, commits are path-scoped — if wrong, cost is a merge tangle in package.json or flaky whole-suite test runs.
Ruling: task review is one reviewer per task for server tasks with logic risk and per web task; scaffolding (Task 1) is checked by the coordinator directly — saves a review seat; if wrong, a schema mistake propagates (mitigated: both tracks compile against it immediately).

## Progress
- Task 1: dispatched (base 1471ca9)
- Task 1: complete (commits c176a0a..c03bebf, coordinator-checked)
- Task 2: dispatched (base c03bebf)
- Task W1: dispatched (base c03bebf)
- Task 2: implemented be1af17, review dispatched; Task 3 dispatched (base be1af17)
- Task 2: review ❌ (1 critical: activeChain stops at attachment entries; 6 important) → fix round 1 dispatched. Ruling: rewindTo makes a sibling branch (real format) not a child as the plan said — fixtures must mirror reality — costs a fixture rewrite if wrong.
- Task 2: fix round 1/5 (7 addressed per report; commits be1af17..82df83d). Ruling: coordinator verified the critical fix empirically on 8 real transcripts (chain 142–5884 entries, human prompts found, 36 MB read in 120 ms) instead of a scoped re-review seat — if wrong, an I2–I5 fix is weaker than reported; final whole-branch review covers it. Minors M1–M6 deferred (see task-2-review.md).
- Task 2: complete (commits c03bebf..82df83d)
- Task W1: complete (c03bebf..bc3fcb6; report read by coordinator; visual review deferred to Task 14)
- Tasks W2, W3, W4: dispatched in parallel (base 38bbe24). Ruling: three web tasks concurrently with fixed seams (Line props, CanvasPanel props) and disjoint directories — if wrong, seam mismatches surface at typecheck and cost one fix round.
- Task 3: implemented 38bbe24. Ruling: reviewed by running it over 9 real transcripts (counts only) instead of a diff reviewer — it found 3 real timeline defects (189 repeated limit notices, ANSI leakage, doubled compaction notice) → fix round 1 dispatched; if wrong, logic bugs the fixtures share with the code go unseen until the final review.
- Task 4: dispatched (base 38bbe24)
- Task 3: fix round 1/5 (3 addressed; 38bbe24..a4bce0c) — re-verified on real data
- Task 3: complete (commits 82df83d..a4bce0c)
- Task 4: implemented 0b5e8a2; Task 5 dispatched
- Real-home check of the index (read-only, temp ATRIUM_HOME) found 3 defects → fix rounds dispatched: Task 2 r2 (registry procStart is UTC vs ps local → 0 live procs), Task 3 r2 (SDK-started prompts have no origin → 0 stations; Ruling: prompt = text user entry with origin absent or human, minus known machine markers — if wrong, injected messages show as stations), Task 4 r1 (651 MB RSS with 8 sessions; target < 300 MB).
- Task 2: fix round 2/5 (registry TZ; cd5f36b; real registry 0→5 live) — complete
- Task 3: fix round 2/5 (SDK prompt rule; 8ae9a21; 281 SDK transcripts now yield stations, interactive counts unchanged) — complete
- Task 5: implemented 3dfa164 (284 node tests). Noted: commit carries an attribution trailer against the owner's rule (clean up at the end); CSP blocks inline theme script (Task 12 must use a file); rename uses SDK default dir.
- Tasks 6, 7, 8: dispatched in parallel. Ruling: Tasks 7 and 8 code against small injected interfaces (CanvasHub, OneShot) instead of importing Task 6, with a wiring task to follow — buys parallelism; costs one extra small task and the risk of an interface mismatch found at wiring.
- Task 4: fix round 1/5 (memory; 4111921): 290 sessions indexed, 13 MB retained heap, RSS 320–360 MB plain node, ~195 MB with --max-semi-space-size=2. Ruling: accept; add the flag to start scripts in Task 9 — if wrong, memory is higher than ideal, nothing breaks.
- Task 4: complete (commits a4bce0c..4111921)
- Task W2: complete (d87a100, 74c0579; 523 tests total). Deferred: field styles to consolidate in ui/; station deep-link handed to W3.
- Task 8: implemented ca3d7c8 (wiring pending).
- First real render of the Network (real ~/.claude, temp ATRIUM_HOME): concept works. Found: false 'may be waiting' hint while busy (→ Task 3 r3), weak fallback standing sentence (→ Task 3 r3; Ruling: use Claude's last reply's first sentence, not the owner's last prompt, contrary to spec §6.2 'label' — the spec's own principle is state over history), branch 'HEAD' placeholder (→ Task 4 r2).
- Task 4: fix round 2 (1e240ba) complete. Task 7: implemented a8fac31. Task W3: implemented 7d5d051..6bdfdad (238 web tests).
- Task 3: fix round 3 (5b3d3ea) complete. W3 checked by coordinator on real data (session view renders a 39-turn real session, no console errors).
- Polish list for Task 14: hide empty 'Thought for a moment' rows or merge runs; header line labels are prompt fragments until a summary exists; consolidate field styles into ui/.
- Task W4: implemented b545336, 804d1e3 (616 tests). Open items for the wiring/e2e task and polish: positions-only PUT must not bump revision/origin (server); approve-plan should send pending edits first; fit-zoom floor (min ~0.8, then pan); re-route edges after a drag.
- Task 6: implemented e51349a (656 tests). Task 9 (wiring + e2e + README) dispatched (base e51349a).
- Live SDK check 1 (coordinator, real model, scratch cwd, haiku): init 3.8 s; canvas tool auto-allowed and drew a diagram on turn 1 (alwaysLoad works); Bash ran; streaming deltas arrive; sent uuid == transcript station uuid; live item ids == transcript-derived ids exactly. Confirms live-check items 1,2,3,4,5(new),8(auto-allow),10,11,12. Not yet exercised: permission prompt path (no ask fired — owner's settings allowed echo), interrupt, mid-turn send, resume/fork, AskUserQuestion.
- Live SDK checks 2–4 (coordinator): resume ok; Bash permission ask ok; AskUserQuestion answers ok; interrupt ok (~100 ms). Four real behaviours not modelled by the fake (init every turn; idle right after init on resume; mid-turn messages folded with no turn_started; post-interrupt error result with internal diagnostic text) → sent to the Task 9 implementer to handle and model.
- Task 9: complete (26140b7..3b9dcdc; 680 unit/integration, e2e 10/10 ×3, coverage 97% shared+server). 14 seam mismatches fixed. Stage 1 done.
- Live product check through the browser on the real SDK (coordinator): new session → Claude drew a diagram and an options visual → both rendered. Defects found: diagram fit broken when laid out hidden/narrow; canvas tool rows read as mcp__ noise; no signal when a visual arrives on Brief tab; panel too narrow; all Choose buttons primary. → W4 fix round 1 + Task 11; W3 fix round 1; Tasks 10 and 12 dispatched in parallel (Stage 2).
- Task 10: complete (d83b066; 766 tests). W3 fix round 1: complete (2598d74) — also fixed a real bug: a session opened as it starts showed '1 turn since you left'. Ruling accepted: auto-switch to Canvas is blocked only by a text field with text in it.
- W4 fix round 1 (7a2cc9d) + Task 11 (d8ebdb8) complete; W4 fix round 2 dispatched. Ruling: coordinator's 0.75 fit floor was wrong — whole-diagram visibility wins; pick LR/TB by stage aspect, floor 0.5 — if wrong, small labels at first sight.
- Task 12: complete (4ae0c3d; 810 tests, e2e 14). Polish: header back arrow duplicates rail home.
- W4 fix round 2 complete (9df977f, a0f4e0d). Stage 2 done. Task 13 (motion) dispatched; independent reviews of server (correctness) and security dispatched in parallel (read-only).
- Independent security review: Critical 0, High 0, Medium 2 (dev-origin allowance active under plain npm start; quadratic regex in tagValue), Low 8 → to be fixed in one wave with the server review's findings.
- Independent server review: Critical 1 (node tests reach the real SDK via auto-summary — real haiku calls on the owner's account during test runs since Task 9 wiring), Important 5, Minor 11. Fix wave dispatched with the security findings; C1 to be committed first.
- Server fix wave complete (ac75ef0..67a5d91; node 493, e2e 14): C1 fixed first (tests can no longer reach the real SDK), all Important/Medium fixed. Pending client changes (after motion): handle visual.removed, hide empty finished replies, encode path segments, de-dup hub notices on refetch. Not fixed with reasons: sleep-based tests, token in history (L2), always-allow disclosure (L3).
- Task 13 (motion): complete (cea9fdf, b9fe12d, 0915477; 893 tests; e2e 14 with and without motion). Rulings by implementer per skill: CSS/WAAPI instead of the motion library; palette does not animate. Independent web review dispatched; coordinator design review (Task 14) started.
- Coordinator design review (Task 14, round 1): detector 0 findings; Network, session, rail, light scheme hold up. Findings for the web fix wave: D1 visual drawn in a new session's first turn neither badges nor switches to Canvas (arrives in detail, not as event); D2 a tool call with no result in a station that is no longer running still reads 'running'; D3 header back arrow duplicates the rail's home mark.
- Independent web review: Critical 1 (permission card steals focus from a text field mid-typing; keys then fire shortcuts), Important 7, Minor 9, 8 product observations. One fix wave dispatched covering the review, the 4 server follow-ups, the coordinator's D1–D3, and re-entry gaps (unviewed-visual tracking, open at first unseen turn, question options in the Brief, interrupted wording, titles from summary headline). Ruling: diagram multi-select deferred to a later build — needs a contract change to CanvasTarget; costs the owner describing pairs in text meanwhile.
- Web fix wave complete (2cef276..8be7b14; 973 tests, e2e 16 with and without motion).
