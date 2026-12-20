# Design notes

This is a proposal for the first working version of Crust. Each section gives a behavior we can check in a browser.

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

**Try it.** Rename a track, save, reopen and inspect the same clip and device settings.

## Studio and Code

Studio edits the selected clip or device. Code opens the corresponding source range in Monaco. A dial changes one parameter and its source range. A complete drag is one undo step. Keep a draft separate from the last valid session until the user applies it.

**Try it.** Change a parameter, switch views, introduce an error and apply. The editor should show where the edit failed. Playback and the saved session should stay intact.

## Repeats

Store the source of a repeating clip once. A change to a single occurrence must remain expressible in Strudel. The piano roll is a view of a time range. It cannot describe every rule that produced those events. Preserve unsupported expressions and show which edits need Code.

**Try it.** Change only the fourth repeat, then undo. Compare the original source with the result, including comments.

## Playback

The transport belongs to the session. Opening an editor or resizing the timeline should leave its clock running. Schedule sound against the audio clock. Draw playheads and meters separately, and pause visual updates when the page is hidden.

**Try it.** Switch views during a loop, resize the window and return to Studio. The playhead should stay in time with the audio.

## Input and dependencies

Project files are data. Validate their shape, sizes and parameter ranges before changing the current session. Opening a file must never execute arbitrary JavaScript. Keep unrecognized source intact and explain which expressions are available in Code only. Include the Strudel copyright, license and corresponding source with integrated builds.
