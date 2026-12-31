# Product

<!-- impeccable:product-schema 1 -->

> Provenance: the owner delegated product decisions for the first build ("make most
> of the decisions yourself"). Lines marked **(stated)** come from the owner's brief.
> Lines marked **(inferred)** are the builder's reading and are open to correction.

## Platform

web

## Stack

delegated: a local app — Node + TypeScript server that drives the Claude Agent SDK,
and a Vite + React + TypeScript client opened in the browser at `127.0.0.1`. Chosen
because the Agent SDK is a Node library, a browser client can be verified
end to end, and the same client can later be wrapped in a desktop shell without a
rewrite. **(inferred)**

## Users

One person **(stated)**: the owner, who directs several Claude Code sessions at once
across their own projects, mostly from a terminal. They leave a session for minutes,
hours or days and come back to it cold. They are fluent in code and in Claude Code.

The moment that matters is the return: they sit back down, look at a session, and
have to reconstruct what it was for, what it did, what it decided, and what it is
waiting on. Today that costs a re-read of scrollback or a typed "recap". **(stated)**

## Product Purpose

Simul is where the owner runs and oversees their Claude Code sessions. It does two
things a terminal cannot **(stated)**:

1. **Makes every session re-enterable at a glance.** Each session keeps a structured,
   visual record of its state — the goal, where it stands, what happened since the
   owner last looked, what it needs from them — so returning is reading a picture,
   not a transcript.
2. **Makes visuals native to building.** While planning, building or reviewing,
   Claude can put interactive visuals — architecture, data flow, sequences, plans,
   option comparisons — on a canvas beside the conversation, and the owner can point
   at, edit and answer through those visuals instead of describing them in prose or
   drawing them on paper.

3. **Gives a build a place and a second opinion.** A piece of work that runs from an
   idea to a reviewed change is tracked as a build with five phases, and its diff can be
   reviewed by a model from a different vendor than the one that wrote it, with the owner
   choosing which findings go back. **(stated, 2026-11-19)**

Success: the owner can come back to any session after a day away and say what it is
doing and what it needs within a few seconds, without typing a question; and when a
plan or architecture is discussed, a picture of it already exists that they can act
on.

## Positioning

Existing answers stop at a list. Claude Code's recap is prose in scrollback that
scrolls away; its resume picker and agent view are titles and a status; the Codex
app adds a thread list and a review queue; third-party GUIs add kanban columns. All
of them tell you *that* a session exists and whether it is busy. None keeps a
standing picture of *where the work is* and *what changed while you were gone*.
**(inferred from research, 2026-11-10)**

Simul's mechanism is the pairing: a **brief** that is derived continuously from the
session's own record, and a **canvas** the agent draws on and the owner answers
through. Both persist with the session and both are structured data, not prose.

## Operating Context

- Runs on the owner's Mac beside an editor and terminals. **(inferred)**
- Sessions are Claude Code sessions: the same transcripts under `~/.claude/projects`,
  the same settings, skills, permissions and auth. A session started in the terminal
  appears in Simul; a session started in Simul can be resumed in the terminal.
- Many sessions at once: typically three to twelve live, dozens recent. Some are
  programmatic batch runs the owner does not want cluttering the view. **(observed
  on this machine: 11 live sessions, 9 of them SDK batch runs)**

## Capabilities and Constraints

- Local only. The server listens on loopback and nothing leaves the machine except
  the agent's own model calls.
- Simul never invents state. Everything shown in a brief is traceable to the
  transcript; anything a model summarised is marked as a summary and carries the
  time it was written.
- Sessions Simul did not start are observed read-only until the owner chooses to
  continue them in Simul.
- Visuals are a fixed vocabulary of typed components, not arbitrary generated HTML.
- Undecided: packaging as a desktop app; letting terminal sessions draw on the
  canvas; multi-machine or shared use.

## Brand Commitments

Name: **Simul** **(stated, 2026-12-31; called Atrium before)**. Look: modern, minimal, sleek **(stated)**.
No logo or other assets exist.

## Evidence on Hand

Real material: the owner's own session transcripts and live session registry on
this machine. There are no users other than the owner, no testimonials, no metrics.
Nothing may be written as though there were.

## Product Principles

1. **The return is the product.** Judge every surface by how fast a cold reader
   recovers the state of a session.
2. **Show the delta, not the history.** What changed since you last looked outranks
   what happened overall.
3. **Derived, never asserted.** State comes from the record. Summaries are labelled.
4. **Pictures you can answer.** A visual is finished only when the owner can act on
   it — select, edit, choose — and the agent hears that action.
5. **Attention is the sort order.** What needs the owner comes first; what is merely
   busy stays quiet.

## Accessibility & Inclusion

Keyboard-operable throughout; visible focus; state never carried by colour alone;
motion respects `prefers-reduced-motion`. **(inferred baseline)**
