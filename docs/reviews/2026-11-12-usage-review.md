# Usage review, 2026-11-12

The product was walked end to end on the demo (`npm run demo`, fake driver, synthetic
sessions, headless Chromium at 1440×900 and 1024×700), twice: as someone opening it for
the first time, and as someone who runs several Claude Code sessions a day and wants to
get through them quickly. Nothing here was run against a real model.

## First-time user

| # | What happened | Outcome |
|---|---|---|
| 1 | Pressed `?` looking for help. Nothing. `j`/`k`, `g h`, `[` `]`, `b` `c`, `a`, `F2`, `\` all existed and were written down nowhere in the interface. | Fixed: `?` opens a shortcut sheet; "Keyboard shortcuts" is in the palette. |
| 2 | Asked for a plan, then for options. The plan stayed on screen; the options were a dot on a tab. It read as "nothing happened". | Fixed: a visual drawn for the first time comes forward on the Canvas tab too (not a redraw, not over unsent edits, not while typing). |
| 3 | After allowing `npm test`, the line "Allowed · Bash · npm test" stayed above the message field through four more turns, an interrupt and a failure. | Fixed: a settled request's record goes when the next turn starts; the turn itself shows the call. |
| 4 | Opened the session with three unseen turns (after having looked at a canvas elsewhere). It opened on "The canvas is available for sessions running in Atrium" instead of what was missed. | Fixed: a session with nothing drawn opens on the Brief. |
| 5 | Every demo row soon read "The fake driver finished its scripted work." in place of its own sentence or recap. | Fixed for the demo: automatic summaries are off in the demo home. |
| 6 | New session: the directory field's suggestions only appear on typing or ↓; the placeholder is `/path/to/project`. | Fixed (second pass): the recent directories show as soon as the field has focus. One Escape still closes the panel unless a suggestion is highlighted or something is typed. |
| 7 | A pending question is shown as a record in the turn and as a card under it (and a third time in the Brief). | Fixed (second pass): while the card is open, the record above it is one line and does not repeat the question and options. The Brief's copy stays: it is the same card where the owner looks first. |

## Experienced user

| # | What happened | Outcome |
|---|---|---|
| 8 | The top "Needs you" row was a session left waiting on a question. Opening it offered no way to answer: "Continue the session here to answer it", and after continuing, the same sentence and a blank message field. The options were text. | Fixed: the options are buttons; choosing one continues the session and sends the answer. Several questions, or a multi-select, are still typed, and the hint says so. |
| 9 | Typing in the palette's search logged a 404 for a session that exists. With 16 sessions asked for together, 10 answered "not found". This is the cause of the "transcript is gone" page seen once in the previous review and not reproduced then: more sessions asked for at once than the index keeps (six) pushed each other out before they were read. | Fixed in `server/index/session-index.ts`: a session is held for as long as a `detail` call for it runs. Test: "more sessions asked for at once than are kept afterwards are all answered". |
| 10 | The palette could find sessions and change the theme, but none of the things done to the open session: typing "fork" found nothing. A running session could not be forked at all. | Fixed: the palette lists the open session's actions; fork works on a running session. |
| 11 | No way to choose the model for a new session (the server already accepted one). | Fixed: a Model field with Claude Code's aliases. |
| 12 | Opening a session leaves focus on the page so the single keys work; getting to the message field needed the pointer. | Fixed: `r` moves to the message field (or to "Continue here"). |
| 13 | No key to move to the next session that needs the owner from inside a session. | Fixed (second pass): `g n` opens the next one in the Network's order, wrapping round. |

## Second pass (same day)

The points first left or only noted were then done:

- **A switch for automatic summaries.** `GET`/`PATCH /api/settings`; "Turn automatic
  summaries off/on" in the palette.
- **A fork is told apart from its source.** It is titled "<source title> (fork)" (once,
  however many forks deep). If the title cannot be written the fork still starts.
- **A recap that later turns have overtaken says so.** "Claude Code recap · 1d ago ·
  before the last 2 turns".
- **An end-to-end test for answering a left-waiting question.** The test writes a session
  of its own each run, so it survives `--repeat-each`.
- **Checked on a real model** (`claude-haiku-5-5`): the model alias, the typed answer after
  an unanswered `AskUserQuestion`, and the fork title through the SDK's `renameSession`.
  Results are in the README under "Verified".
- The end-to-end suite also passes with motion on and twice over (`--repeat-each=2`).

## Still open

- The Brief of a session with a stale recap still leads with it (now labelled); it is not
  moved below the rest.
- "Always allow" on a real model, and sessions running for hours, remain unexercised.
