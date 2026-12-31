# Design

Recorded from the built interface on 2026-11-10. Product truth is in `PRODUCT.md`;
this file describes how Atrium looks and moves, and the rules new work must keep.

## The world: a transit diagram

A session is a **line**. Each turn is a **station**. Stations are spaced by order,
not by clock time. The stretch the owner has not seen is drawn in amber, behind a
small notch that marks where they left. The same notation carries onto the canvas:
plates for things, constant-weight lines with right-angle bends for relations.

Mode: Operate. Scene: one person at a desk beside an editor and terminals, glancing
over to see which session needs them. Dark is the natural ground for that scene;
light is the same world in daylight and follows the system setting.

## Two looks

The interface has two skins over the same layout, glyphs and motion, chosen from the
command palette ("Look: Graphite", "Look: Transit") and kept in this browser. Each
has a dark and a light scheme.

- **Graphite** (default): a lit black stage. No colour accent: "yours" is the
  brightest thing on screen (the darkest, in the light scheme). Silver type in Stack
  Sans, headings in Stack Sans Headline at weight 300 so size, not boldness, sets the
  hierarchy; JetBrains Mono for code, paths and counts. State inks are quiet tints.
  Reference: fragment.im (Awwwards, Clean). Tokens: `web/src/styles/tokens-graphite.css`.
- **Transit**: the original. Blue-slate enamel ground, porcelain type in Overpass,
  amber for "yours". Tokens: `web/src/styles/tokens.css`. The tables below give its
  values; Graphite redefines the same tokens.

A look changes token values only (colour, faces, weights, the popover shadow). The
token `--amber` means "yours" in both; in Graphite its value is light, not a hue.

## Colour

Strategy: Restrained. Colour is reserved for meaning; chrome is neutral.

| Role | Token | Dark | Light |
|---|---|---|---|
| Page ground | `--ground` | `oklch(0.215 0.022 252)` | `oklch(0.972 0.007 85)` |
| Panels | `--ground-2` | `oklch(0.245 0.022 252)` | `oklch(0.953 0.008 85)` |
| Hover, raised | `--ground-3` | `oklch(0.285 0.024 252)` | `oklch(0.928 0.009 85)` |
| Hairline | `--rule` | `oklch(0.33 0.02 252)` | `oklch(0.885 0.01 250)` |
| Control border | `--rule-strong` | `oklch(0.45 0.022 252)` | `oklch(0.7 0.018 252)` |
| Text | `--text` / `-2` / `-3` | `0.95` / `0.78` / `0.66` lightness | `0.27` / `0.42` / `0.51` |
| **Yours** | `--amber` | `oklch(0.82 0.15 80)` | `oklch(0.555 0.13 58)` |
| Working | `--cobalt` | `oklch(0.7 0.14 255)` | `oklch(0.5 0.17 258)` |
| Ready, done | `--green` | `oklch(0.76 0.15 152)` | `oklch(0.5 0.13 152)` |
| Failed | `--scarlet` | `oklch(0.67 0.2 27)` | `oklch(0.53 0.2 27)` |
| Quiet | `--grey` | `oklch(0.68 0.012 250)` | `oklch(0.53 0.014 250)` |
| Focus ring | `--focus` | `oklch(0.88 0.07 225)` | `oklch(0.46 0.095 235)` |

Rules:

- **Amber means "yours".** The unseen stretch of a line, a needs-you state, the one
  primary action on a surface, a selection on the canvas, a change Claude made that
  the owner has not acknowledged. Never decoration; never two primary buttons side
  by side. Claude's recommendation is marked with a star, not with amber.
- State inks appear only on lines and state marks, and state is never carried by
  colour alone: every state also has a shape (ring, cross, pulsing disc, disc, tick).
- No raw colour literals outside the two token files (`tokens.css`,
  `tokens-graphite.css`). Contrast thresholds are asserted in `tokens.test.tsx` for
  both looks and both schemes.
- No glows, no gradients on chrome, one soft elevation (`--shadow-pop`) for popovers
  only.

## Type

Each look has one text family and one mono, used the same way: the text face for
everything, the mono for code, paths, ids, counts and times.

| | Text | Headings | Mono | Weights |
|---|---|---|---|---|
| Graphite | Stack Sans Text | Stack Sans Headline at 300 | JetBrains Mono | 380, 500, 580 |
| Transit | Overpass | Overpass | Overpass Mono | 400, 550, 700 |

Fixed rem scale in both: 11, 12, 14 (body), 16, 20, 24 px. Station labels are one
fixed size everywhere. Prose is capped at 72 characters.

## Layout and chrome

- Hairline rules, not boxed cards, everywhere but the conversation (see The conversation). A row is separated from its neighbours by a rule
  and lifts to `--ground-2` on hover or focus.
- Radius 4 px (8 px for popovers). Spacing steps 4, 8, 12, 16, 24, 32, 48, 64 px.
- Controls are 24 or 28 px high and look like standard controls. Keys are named in a control's
  tooltip and in the `?` sheet, never printed beside it. A control that
  cannot act is dimmed and does not answer hover or press, whether it is disabled or
  only marked unavailable so its label can still say why (the notification bell when
  the browser blocks it).
- A field that replaces a control (the fork field) hands focus back to that control
  when it closes.
- Every session carries a **title block** (title; project · branch · model · turns;
  state and standing sentence) and every visual shows its **revision** and who made
  it. Nothing changes without the revision moving.
- Density is welcome. Empty states teach the surface; loading uses skeletons.

## The Line

`web/src/network/Line.tsx`. One SVG, stroke `--line-w` (2 px), round caps.

| Glyph | Meaning |
|---|---|
| Filled disc | Turn finished |
| Ring | Turn running (with elapsed time and tool count beside it) |
| Large ring with a dot | The owner was or is needed here |
| Disc with a cross | Turn ended in an error |
| Half-filled disc | Turn interrupted |
| Square tick | Slash command |
| Diamond | Canvas action |
| Bar cap with `+n` | Older turns not drawn |
| Vertical notch | Where the owner left; everything after it is amber |

In a row the line shows the last twelve stations and never scrolls. In a session's
header it shows every station with a label under each. While the stations fit the
header they spread out so the labels can be read (132 px apart with two-line
labels, then 66 px with labels on alternating rows); a longer session keeps the
66 px spacing and scrolls, newest turns in view, with the edge that has more
turns beyond it faded. It never packs tighter: that fits more stations and leaves
none of them readable. The header keeps one height throughout.

## The conversation

Reference: conductor.build (2026-12-29). The stations stay; the furniture around them went.

- The owner's words sit at the right edge on `--ground-3`; Claude's run the full column. A
  station heads its turn as a quiet label (glyph, number, time) with no rule across the page.
- Tool calls in a turn that is over fold to one line from three up ("8 tool calls  Read, Edit").
  While the turn runs, up to six show, then a count with the newest call under it.
- The message field, the note that stands in for it, and a card that needs the owner are one
  kind of surface: `--ground-2`, a 1 px border, 8 px radius. The field's card carries its focus.
  Inside it: the model and effort of the last reply on the left, icon buttons on the right. While
  a turn runs Stop stands alone; Send joins it once there is something to queue.
- A card says yes or no in one press at 24 px. A note is behind the pencil, never a field on
  every card. Approving a plan on the canvas is one button.
- **The working line** (`WorkingLine.tsx`) sits above the field whenever a turn runs, so whether
  Claude is still going never depends on the scroll position: a train on a stretch of line, a
  verb kept for the whole turn, then time, tokens, and the step ("running Bash", "writing",
  "thinking with high effort"). Each fact shows only when it is known. For a terminal session
  all of it comes from the transcript by way of the index, never from the loaded conversation,
  which does not move; "writing" and "thinking" are streamed, so only a session Atrium runs can
  say them. Its row is kept when idle, so nothing moves.

## The phase track

`web/src/build/PhaseTrack.tsx`. A build's five phases (Explore, Spec, Plan, Implement,
Review). A turn is a station, a point; a phase is a **stretch** of track. Phases are
therefore drawn as segments end to end and never as discs, so the track cannot be read as
a second line of turns.

| Segment | Phase state |
|---|---|
| Solid | Done |
| Solid, ending in a ring | Active |
| Solid, ending in the large ring with a dot, amber | Review findings wait for the owner |
| Hairline | Ahead |
| Not drawn; the gap stays | Skipped |

- **Phase mark.** A session in a build carries the track at 40 × 8 px and the phase as a
  word on its title block's meta line: the word alone on a Network row (its standing
  sentence already says what waits), the word and what waits ("Review · 3 to triage") in
  the session header. It never adds a line: a row with a build is as tall as one without.
- In the Build tab the track is full width with a label under each segment; selecting a
  phase goes to the turn where it began, as a station does. Overrides live in the tab's
  `…` menu, not on the track.
- Findings are ruled rows grouped under a heading per weight (Blockers, Major, Minor,
  Notes). Weight is the heading and the order, never a colour.
- The Review section shows exactly one primary action at a time: "Review with …" before
  a review, "Send n to session" while findings are ticked, "Review again" once the code
  has moved on, and none when nothing is left to do. Starting a review is a button and a
  line saying what is sent to whom; there is no dialog.
- Everything a reviewer wrote is plain text.

## The pond

`web/src/pond/`. The one surface that is there to be looked at, and the one exception to
"motion explains a state change": every session as a koi drawn in characters on a canvas.
It is a place the owner goes to (`/pond`, the fish in the Network's top bar, "Go to the
pond" in the palette), never something laid over the working surfaces.

- A koi's markings take its session's state ink, and how it moves says how the session is
  doing: a working one swims with purpose, a quiet one drifts, a stopped one barely moves,
  one that needs the owner idles near the top of the water.
- A session with more turns is a bigger fish. At most 24 are shown, the ones that need the
  owner first; with no sessions a few strays keep the water moving.
- Pointing at a koi lights it, dims the rest and shows its title and standing sentence;
  clicking opens the session. Clicking the water drops food the nearby koi come to;
  double-clicking startles them. Ripples spread and thin out.
- The canvas is decoration. The same sessions are a list of links in the tab order; the
  link in focus is shown and lights its koi. `Esc` goes back to the Network.
- Thirty frames a second, none while the tab is hidden. Under `prefers-reduced-motion`
  the pond is a still picture: the koi can be opened, and nothing moves.
- Inks come from the look's tokens, so the pond follows both looks and both schemes.

## Surfaces

- **Network** (home): rows grouped by attention — Needs you, Stopped, Working, Ready
  for you, Quiet. Title block left, line centre, standing sentence right. Rows hold still:
  they are ordered by when the owner last spoke to each, never by activity, and only the
  owner moves one to Quiet. A row's two controls (Move to Quiet, menu) show on hover and
  focus in room that is always kept; right-click opens the same menu at the pointer. Sentences
  taken from a recap or a model summary are tagged as such with their age.
- **Session**: header with the full line; conversation with a divider per station;
  composer; a side panel with **Brief** (since you left, summary or recap, goal,
  tasks, files), **Canvas**, and for a session in a build **Build** (track, spec and
  plan, sessions, reviews); a slim rail of every other session as a state mark.
- **Canvas**: a tab per visual. Diagram plates differ by shape, not colour (store:
  doubled bottom rule; external: dashed border; actor: pill; queue: notched edge;
  note: borderless). Edges are orthogonal with labels on ground-coloured chips. The
  layout turns to whichever direction shows the whole diagram in the space it has.
  Plan, options, sequence and table are plain DOM in the same rules-and-plates
  grammar.

## Motion

Motion explains a state change and gets out of the way. Implemented with CSS
transitions, one-shot keyframes and the Web Animations API; no page-load
choreography; nothing animates on high-frequency keys; hover is colour only.

| Moment | What happens | Time |
|---|---|---|
| Caught up | The notch travels to the end of the line and the amber behind it wipes to the seen colour | 180–300 ms |
| New station | The segment draws out, then the glyph resolves | 280 ms |
| Row changes group | Rows glide to their new places; a row entering Needs you gets one amber underline | 260 ms |
| Claude revises a diagram | Plates glide, new ones fade in, removed ones fade out | 260 ms |
| Card arrives / is answered | Rises 6 px in; collapses to a one-line record | 220 ms |
| Popover | Scales from 0.97 at its anchor; closes faster than it opens | 150 / 100 ms |
| Side panel | Glides from the window's edge when shown or widened; narrowing and hiding are immediate | 220 ms |
| Header line reaches an end | The faded edge eases to full strength (and back) while the owner scrolls it; not on load | 150 ms |
| Claude is working | The train shuttles along its track: transform only, eased at each end. Under reduced motion it stays put and breathes | 900 ms, looping |
| A phase completes | Its segment draws out, as a new station's does; only while the owner is looking, never on load | 180 ms |
| Review findings arrive | The list rises 6 px in as one group, once, when a running review finishes in view | 220 ms |
| Press | `scale(0.97)` | 100 ms |

Easings: `--ease-out` `cubic-bezier(.23,1,.32,1)` for entrances, `--ease-glide`
`cubic-bezier(.32,.72,0,1)` for things that travel. Under `prefers-reduced-motion`
every transition is an opacity change of at most 150 ms or nothing. The command
palette does not animate.

## Keyboard

Single-key shortcuts never fire while a text field or dialog has focus. A card
that needs an answer never takes focus from a field the owner is typing in.
Every shortcut is listed in one sheet (`?`, or the palette); a shortcut that is
not in `web/src/ui/Shortcuts.tsx` does not exist as far as the owner can tell,
so a new one is added there in the same change. The sheet is a dialog like the
palette and, like it, does not animate.

While a question's card is open, its record in the turn above is one line
("Claude asked · Waiting for an answer, below"): the card carries the question
and the options, once. The directory field shows its recent directories as soon
as it has focus; a list nobody has touched does not cost a second Escape.

A session opens on the Brief when nothing is drawn on its canvas, whichever tab
was last chosen. A visual drawn for the first time comes forward even when the
Canvas is showing another one; a redraw of a visual that is not on screen only
marks its tab; neither happens while the owner has unsent edits or is typing.
