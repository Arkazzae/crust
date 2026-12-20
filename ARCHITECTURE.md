# Design notes

Crust runs in the browser as a static site built with TypeScript, HTML, CSS and Vite. Stage 5 adds step editing, clip moves and a piano roll to the session that Studio and Monaco share with the local project library. The notes below also cover future editing features. [Crust 03](docs/mockup/) is the working design reference. The [implementation plan](docs/implementation-plan.md) describes how to move from the mockup to the web app.

## Pure Strudel

The Strudel program is the source of truth. Studio and Monaco edit it. Strudel evaluates patterns, schedules events and renders their sound. A device maps a few controls to standard Strudel functions. The interface must never require a private playback engine or a Crust-only function to reproduce a session.

## The pastry test

Can you peel off Crust and still play the Strudel?

1. Turn a knob in Studio and export the plain source.
2. Open it in a compatible Strudel REPL with the same sounds. Leave Crust closed.
3. For a deterministic pattern, compare the events and effect settings over the same cycles. For a varying pattern, check that its rules survived.

If the REPL needs a spoonful of our own runtime to play the file, the feature fails the test.

## Session

A project opens locally without an account. The [identity matcher](src/project/identity.ts) uses track content, unique orbit numbers and names to follow edits in Code. It matches the eight explicit bar groups by content, preferring the same position for indistinguishable repeats. For more complex patterns the IDs stay with the timeline slots. Revisions carry these IDs through undo and redo. Exported `.strudel` files contain only the source.

The session owns one applied source revision. It derives the track list, source ranges and playable patterns from that revision. Studio and Code submit changes to the same session. A successful edit updates the source, selection and undo history together. A delayed result can only update the revision it was prepared for.

## Local projects

The [library](src/storage/library.ts) queues snapshots in order. One IndexedDB transaction writes a project record and the active project pointer with the display preferences. The record holds the applied source, an optional draft, track and clip IDs, the last explicit cue and the selected view and device. An empty draft is valid. Drag previews, monitor changes, playback ticks and undo history stay in memory.

A transaction checks the prior content revision before writing. Only the most recent successful commit displays **Saved locally**. A stale tab, blocked database or write failure leaves the session in memory with **Session only** and both export paths available. Clearing site data removes local copies.

[File actions](src/storage/projects.ts) read up to 128 KB of UTF-8 text and validate the source and patterns before stopping playback or replacing the session. A successful import gets fresh IDs. A rejected file can be inspected and downloaded. The user can explicitly open a text file within the editor limit as a draft if no draft is pending. Reopening also validates the applied source before loading the draft in Monaco.

**Try it.** Cue a clip, change Cutoff, then leave a broken draft in Code. Wait for **Saved locally**, reload and export both versions. Revert to check the selected clip and dial. [Browser tests](test/browser/projects.spec.ts) cover recovery and failure cases.

## Studio and Code

Studio selects a track and device. [Code](src/code/view.ts) loads [Monaco](src/code/monaco.ts) on the first visit and selects the corresponding source range. The editor, JavaScript tokenizer and worker load from the same origin. The shared header owns the transport and output controls. Switching views leaves the scheduler running.

The [reader](src/project/read.ts) accepts up to 32,000 characters, one to eight local synth tracks and an optional tempo from 45 to 200 BPM. Acorn provides source offsets. The reader checks the call structure, controls, note tokens, grouping depth and repeat bounds before Strudel builds any patterns. The playhead and the eight-cycle arrangement use the same event positions.

The [session](src/session/session.ts) previews Cutoff on a temporary version of the selected Strudel pattern. Each movement starts from the same applied pattern. Release replaces only the numeric argument at its parsed offsets, then validates the new text. Re-reading the ranges keeps later edits accurate when the number of digits changes. Only the affected pattern needs rebuilding. The existing note data and transport position stay valid.

Each committed drag records one source change and its track. Undo and redo select that track again. A gesture that ends at its original value leaves history intact. Escape, lost pointer capture and a cancelled touch all drop the preview. Export uses the last applied text, even during a drag.

Monaco owns undo while typing. The session keeps the exact draft separate from the applied source. A [worker](src/code/editor.worker.ts) checks syntax and supported calls in the background. Results only update markers for the current draft. **Apply** checks again, builds the changed patterns and queries any changed notes before committing one revision. A failed edit leaves the previous patterns, tempo and history intact. **Revert** restores the source and **Export draft** saves a separate copy.

A blocked editor download leaves Studio and applied export available. If just the worker is blocked, **Apply** still validates the draft. The [browser checks](test/browser/code.spec.ts) cover both failures and a tab switch while the import is pending.

**Try it.** Remove the closing parenthesis from `stack` while the demo plays. Apply the draft, follow the marker to the unmatched opening parenthesis, then revert. The running loop should stay in time.

## Bars and repeats

The [grid reader](src/project/grid.ts) accepts a track whose notes form one alternation of eight groups, each with sixteen notes or rests, and no `.fast` or `.slow`. Every step maps to the offsets of one token. A step edit, a move or a copy replaces only the tokens that differ and is validated like a Cutoff change. Each bar is written out, so changing one occurrence of a repeat leaves the others alone.

A move swaps two bars and their clip IDs, so the selection stays with the music. A copy keeps the target's ID. Tuning a key by dragging previews a temporary pattern and commits one revision on release, like the dial. Escape or a cancelled pointer restores the applied sound.

Any other note pattern is a rule. Studio draws its events in the arrangement and the piano roll, keeps its steps read-only and opens **Edit in Code** at its source range. The piano roll is a view of a time range. It cannot describe every rule that produced those events, so Crust never flattens a rule into steps. A change to a single occurrence must remain expressible in Strudel.

**Try it.** Change only the fourth bar of Glass Keys, then undo. Compare the original source with the result, including comments. [Unit tests](test/bars.test.ts) cover the grid, moves and rules. [Browser tests](test/browser/arrange.spec.ts) cover pointer, keyboard and touch input.

## Playback

The transport belongs to the session. Opening an editor or resizing the timeline should leave its clock running. Schedule sound against the audio clock. Draw playheads and meters separately, and pause visual updates when the page is hidden.

Studio reads the transport position to draw each frame. On returning to the tab, read the current position again. Canvas handles dense graphics. Keep focusable controls and the selected step in HTML so keyboard navigation works without pointing at pixels. Clips, keys and piano roll cells are buttons with a roving focus.

With **Follow** on, the keys and the piano roll show the bar under the playhead, and a zoomed arrangement turns a page at a time. Clicking a clip during playback, moving the focus to another bar or editing a step turns Follow off, so the keys stay on the chosen bar. Dragging a clip or tuning a key holds the current bar until release.

**Try it.** Switch views during a loop, resize the window and return to Studio. The playhead should stay in time with the audio.

## Input and dependencies

Project files are data. Validate their shape, sizes and parameter ranges before changing the current session. Opening a file must never execute arbitrary JavaScript. Keep unrecognized source intact and explain which expressions are available in Code only. Include the Strudel copyright, license and corresponding source with integrated builds.
