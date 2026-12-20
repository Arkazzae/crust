# Design notes

Crust runs in the browser as a static site built with TypeScript, HTML, CSS and Vite. Stage 3 connects Studio and Monaco to a shared session. Playback, Prism Cutoff, code edits, undo and both source exports work locally. The notes below also cover future editing features. [Crust 03](docs/mockup/) is the working design reference. The [implementation plan](docs/implementation-plan.md) describes how to move from the mockup to the web app.

## Pure Strudel

The Strudel program is the source of truth. Studio and Monaco edit it. Strudel evaluates patterns, schedules events and renders their sound. A device maps a few controls to standard Strudel functions. The interface must never require a private playback engine or a Crust-only function to reproduce a session.

## The pastry test

Can you peel off Crust and still play the Strudel?

1. Turn a knob in Studio and export the plain source.
2. Open it in a compatible Strudel REPL with the same sounds. Leave Crust closed.
3. For a deterministic pattern, compare the events and effect settings over the same cycles. For a varying pattern, check that its rules survived.

If the REPL needs a spoonful of our own runtime to play the file, the feature fails the test.

## Session

A project opens locally without an account. Tracks, clips and devices have stable IDs so a rename or reorder can keep the current selection. Save the music as a plain `.strudel` file. Keep optional layout hints in comments or local preferences. A browser cache alone is an unreliable way to move work to another computer.

The session owns one applied source revision. It derives the track list, source ranges and playable patterns from that revision. Studio and Code submit changes to the same session. A successful edit updates the source, selection and undo history together. A delayed result can only update the revision it was prepared for.

Keep the playback clock, meters, monitor mix and panel visibility out of the project text. Keep a recoverable editor draft separate from the last applied revision in IndexedDB. A fresh import works from the text alone.

**Try it.** Rename a track, save, reopen and inspect the same clip and device settings.

## Studio and Code

Studio selects a track and device. [Code](src/code/view.ts) loads [Monaco](src/code/monaco.ts) on the first visit and selects the corresponding source range. The editor, JavaScript tokenizer and worker load from the same origin. The shared header owns the transport and output controls. Switching views leaves the scheduler running.

The [reader](src/project/read.ts) accepts up to 32,000 characters, one to eight local synth tracks and an optional tempo from 45 to 200 BPM. Acorn provides source offsets. The reader checks the call structure, controls, note tokens, grouping depth and repeat bounds before Strudel builds any patterns. The playhead and the eight-cycle arrangement use the same event positions.

The [session](src/session/session.ts) previews Cutoff on a temporary version of the selected Strudel pattern. Each movement starts from the same applied pattern. Release replaces only the numeric argument at its parsed offsets, then validates the new text. Re-reading the ranges keeps later edits accurate when the number of digits changes. Only the affected pattern needs rebuilding. The existing note data and transport position stay valid.

Each committed drag records one source change and its track. Undo and redo select that track again. A gesture that ends at its original value leaves history intact. Escape, lost pointer capture and a cancelled touch all drop the preview. Export uses the last applied text, even during a drag.

Monaco owns undo while typing. The session keeps the exact draft separate from the applied source. A [worker](src/code/editor.worker.ts) checks syntax and supported calls in the background. Results only update markers for the current draft. **Apply** checks again, builds the changed patterns and queries any changed notes before committing one revision. A failed edit leaves the previous patterns, tempo and history intact. **Revert** restores the source and **Export draft** saves a separate copy.

A blocked editor download leaves Studio and applied export available. If just the worker is blocked, **Apply** still validates the draft. The [browser checks](test/browser/code.spec.ts) cover both failures and a tab switch while the import is pending.

**Try it.** Remove the closing parenthesis from `stack` while the demo plays. Apply the draft, follow the marker to the unmatched opening parenthesis, then revert. The running loop should stay in time.

## Repeats

Store the source of a repeating clip once. A change to a single occurrence must remain expressible in Strudel. The piano roll is a view of a time range. It cannot describe every rule that produced those events. Preserve unsupported expressions and show which edits need Code.

**Try it.** Change only the fourth repeat, then undo. Compare the original source with the result, including comments.

## Playback

The transport belongs to the session. Opening an editor or resizing the timeline should leave its clock running. Schedule sound against the audio clock. Draw playheads and meters separately, and pause visual updates when the page is hidden.

Studio reads the transport position to draw each frame. On returning to the tab, read the current position again. Canvas handles dense graphics. Keep focusable controls and the selected step in HTML so keyboard navigation works without pointing at pixels.

**Try it.** Switch views during a loop, resize the window and return to Studio. The playhead should stay in time with the audio.

## Input and dependencies

Project files are data. Validate their shape, sizes and parameter ranges before changing the current session. Opening a file must never execute arbitrary JavaScript. Keep unrecognized source intact and explain which expressions are available in Code only. Include the Strudel copyright, license and corresponding source with integrated builds.
