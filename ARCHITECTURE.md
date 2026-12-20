# Design notes

This is a proposal for the first working version of Crust. Each section gives a behavior we can check in a browser.

## Session

A project opens locally without an account. Tracks, clips and devices have stable IDs so a rename or reorder can keep the current selection. Save a versioned project file with the source, device settings and clip placement. A browser cache alone is an unreliable way to move work to another computer.

**Try it.** Rename a track, save, reopen and inspect the same clip and device settings.

## Studio and Code

Studio edits the selected clip or device. Code opens the corresponding source range in Monaco. A dial changes one parameter and its source range. A complete drag is one undo step. Keep a draft separate from the last valid session until the user applies it.

**Try it.** Change a parameter, switch views, introduce an error and apply. The editor should show where the edit failed. Playback and the saved session should stay intact.

## Repeats

Store the source of a repeating clip once. A change to a single occurrence can be an override. The piano roll is a view of a time range. It cannot describe every rule that produced those events. Preserve unsupported expressions and show which edits need Code.

**Try it.** Change only the fourth repeat, then undo. Compare the original source with the result, including comments.

## Playback

The transport belongs to the session. Opening an editor or resizing the timeline should leave its clock running. Schedule sound against the audio clock. Draw playheads and meters separately, and pause visual updates when the page is hidden.

**Try it.** Switch views during a loop, resize the window and return to Studio. The playhead should stay in time with the audio.

## Input and dependencies

Project files are data. Validate their shape, sizes and parameter ranges before changing the current session. Opening a file must never execute arbitrary JavaScript. Keep the choice of a pattern runtime separate from the design of the editor. Review its license and the intended distribution before integrating it.
