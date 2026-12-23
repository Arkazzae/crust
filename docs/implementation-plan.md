# Building Crust in TypeScript

The first web version should let someone open a URL, press **Play**, shape a sound and take the result into Strudel. Opening **Code** is optional. No account, installation or application server is needed.

This is the plan for the web app. It started from the [Crust 03 mockup](https://github.com/Arkazzae/crust/tree/mockup-03/docs/mockup), the reference for the layout, controls and file format. The mockup now lives only at that tag.

## Start with one knob

Use **Glass Prelude → Glass Keys → Prism → Cutoff** as the first complete edit. It exercises the parts that have to agree before we add more controls.

1. Press **Play**. Focus Cutoff and press Arrow Down once. The mockup moves from 3400 Hz to 3030 Hz while the loop keeps running.
2. Open **Code**. Monaco selects `3030` in `.lpf(3030)` on Glass Keys. Other arguments, comments and spacing survive the edit.
3. Replace the number with `1200`, press **Apply** and return to **Studio**. The dial now reads 1.2 kHz.
4. Undo twice to hear 3030 Hz and then 3400 Hz. Redo twice to get back to 1200 Hz.
5. In **Code**, leave a parenthesis open and press **Apply**. The editor points to the problem while playback continues with the last valid source. **Revert** restores it.
6. Export the applied `.strudel` file from the gear menu. Close Crust and run the [pastry test](../ARCHITECTURE.md#the-pastry-test).

The reference demo at 104 BPM produces 198 events across five tracks over cycles 0–8, excluding the end boundary. After the filter edit, all 128 Glass Keys events should carry the new cutoff. Compare each event's start, duration, sound, pitch and controls with the independent Strudel run. The event count alone cannot catch a change to the wrong track.

## What goes where

Use [Vite's vanilla TypeScript template](https://vite.dev/guide/) with strict TypeScript, regular HTML, CSS and native browser APIs. Write application logic in `.ts` files. Vite produces the [static site](https://vite.dev/guide/static-deploy.html) in `dist/`. Run `tsc --noEmit` separately to check types.

| Proposed location | Responsibility | Start from |
| --- | --- | --- |
| `index.html`, `src/main.ts` | Mount Studio, connect the session to its views and open the last project or demo. | [Shell](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/shell.html) |
| `src/project/` | Parse source with Acorn, validate supported calls, keep source ranges and apply precise text edits. | [Reader and patches](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/music.js#L62-L130) |
| `src/session/` | Own applied revisions, the draft, selection, gestures and undo/redo. Coordinate playback and saving. | [Session changes](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/app.js#L77-L106) |
| `src/audio/` | Build Strudel patterns, query events and own the clock, synth output, effects and meters. | [Playback](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/music.js#L132-L191) |
| `src/devices/` | Describe the synth and effect controls, their Strudel names, ranges, display units and presets. | [Instruments and effects](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/music.js#L6-L21) |
| `src/studio/` | Render the transport, arrangement, keys, piano roll, devices, mixer and panels. | [Studio](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/app.js) and [dial interaction](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/visual.js) |
| `src/code/` | Load Monaco and its worker on demand. Map selection, edits and diagnostics to source ranges. | [Editor](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/editor.js) and [integration](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/app.js#L363-L437) |
| `src/storage/` | Save and restore local projects, import text and export portable files. | [File actions](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/app.js#L438-L498) |
| `src/styles/` | Share colors, typography, spacing, focus states and control geometry. | [Layout](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/ui.css) and [instrument styling](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/instrument.css) |

Keep the first version in one package. Add a module when there is behavior to move into it. A view can mount into an HTML element, update its own elements and release its listeners when closed. Views ask the session to make edits. They never reach into another panel to find the current value.

For example, define Cutoff once in TypeScript with its label, `lpf` argument, logarithmic dial scale and Hz display. Distinguish the dial's useful range from the values the reader accepts. Opening an imported value outside the dial's range must preserve that value until the user edits it.

## How an edit travels

| Moment | What changes |
| --- | --- |
| Open a project | Read the text, validate it and derive the controls and playable Strudel patterns. Keep source ranges tied to that revision. |
| Start a drag | Capture the selected track ID, parameter, revision and starting value. Keep the current applied text. |
| Move the pointer | Paint the dial immediately. Feed the latest value into a temporary version of the selected Strudel pattern. Reuse unchanged tracks. |
| Release | Patch the literal in the captured revision, validate once and commit one undo entry. Queue a local save. A drag back to the original value needs no entry. |
| Escape, pointer cancellation or stale revision | Drop the preview and restore the currently applied sound. Ignore late updates from the abandoned gesture. |
| Apply in Code | Validate the draft through the same path. On success, rebuild affected controls and source ranges. On failure, keep the draft and show the error location. |

The [mockup's dial handler](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/app.js#L811-L820) currently parses the whole project and queries every track on each move. For Cutoff, the timing and pitches stay the same. Reuse their drawing data and update the filter through Strudel. A tempo or note edit can invalidate different data.

Use recent applied source snapshots and selection IDs for project undo. Keep Monaco's typing history within the draft. While a draft is pending, offer **Apply**, **Revert** and **Export draft** before another edit can replace it.

## What Studio can edit

Every project exports as plain Strudel text. Start with the [mockup reader](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/music.js#L62-L114), which understands an optional `setcpm`, a single note pattern or a `stack` of tracks, local synth names and supported literal controls.

| Input | Studio behavior |
| --- | --- |
| A supported literal parameter such as `.lpf(1200)` | Bind the dial to that argument. Preserve the surrounding expression. |
| A simple bar with sixteen explicit steps | Enable the keys and piano roll. Editing one step changes the corresponding token. |
| A playable rule with no unique mapping from a displayed note to a source token | Show the events over the visible cycles. Offer **Edit in Code** for that rule. Keep other editable controls available. |
| Unknown syntax, invalid input or a file outside the supported limits | Preserve the text for inspection and export. Explain the issue in Code. Keep the current applied project and playback intact. |

Validate input size, nesting, repetitions, allowed calls and argument ranges before constructing patterns. Bound work when querying events. Never evaluate imported JavaScript. Keep the rule that produces a repeating pattern intact until an edit can be expressed in ordinary Strudel.

## Build order

Each milestone ends with something a contributor can try. The first three deliver the complete Cutoff example.

### 1. Open Studio and play

[Run Studio](manual.md#run-studio) or [inspect the browser checks](../test/browser/studio.spec.ts).

- Set up the Vite entry point, type check, unit tests and static build. Keep the mockup dependencies and build independent.
- Bring over the existing demo, Studio shell and transport. Start Strudel audio from the user's Play action. Draw the playhead from the audio clock.
- **Check** that Play, Pause, Stop and seeking work after a resize. A fresh visit loads no Monaco code or editor worker.

### 2. Edit one parameter

[Try Cutoff and export](manual.md#run-studio), [inspect the session](../src/session/session.ts) or [read the gesture tests](../test/browser/cutoff.spec.ts).

- Implement the session, exact source edits and undo/redo. Connect Prism Cutoff to pointer, touch and keyboard input. Add plain source export to Project settings.
- **Check** that a long drag creates one undo step. Cancel restores the original value. The exported text differs only at the selected argument.

### 3. Switch between Studio and Code

[Try Studio and Code](manual.md#edit-the-same-project-in-code), [inspect the editor](../src/code/monaco.ts) or [read the cross-view tests](../test/browser/code.spec.ts).

- Use a dynamic import to load Monaco on the first visit to **Code**. Keep the same transport and session through tab switches. Add **Apply**, **Revert**, diagnostics and draft export.
- **Check** the [complete Cutoff example](#start-with-one-knob) in both directions. Run the independent comparison using the trusted demo fixture. If the editor fails to load, Studio and export remain usable.

### 4. Save, reopen and share a file

[Try local projects](manual.md#save-and-reopen-projects), [inspect IndexedDB writes](../src/storage/library.ts) or [read the recovery tests](../test/browser/projects.spec.ts).

- Put New, Rename, Import, Export and Restore demo in the gear menu. Save applied source and a separate recoverable draft in IndexedDB. Store view preferences locally.
- Keep track and clip identity across moves and renames. A fresh import can assign new IDs. Serialize writes per project and show **Saved locally** only after a successful write.
- **Check** reload with an invalid draft, import a mockup export and try a fresh browser profile. With storage blocked, show **Session only** and keep file export available.

### 5. Arrange and edit bars

[Try arranging bars](manual.md#arrange-and-edit-bars), [inspect the step grid](../src/project/grid.ts) or [read the arrangement tests](../test/browser/arrange.spec.ts).

- Start with the mockup's eight-bar view, up to eight synth tracks and sixteen keys. Add clip selection, copy, move, swap, zoom, Follow and the piano roll. Offer keyboard and touch alternatives to dragging.
- Draw dense note previews on Canvas. Keep selection, focus, step editing and labels accessible in HTML. Derive note positions and lengths from Strudel events.
- **Check** that changing bar four leaves the other seven intact. Undo restores the original text. A rule outside the grid stays playable without being flattened into steps.

### 6. Complete the studio and publish a preview

[Try shaping the sound](manual.md#shape-the-sound), [inspect the device controls](../src/devices/controls.ts) or [read the track tests](../test/tracks.test.ts).

- Add the remaining devices, presets, mixer, Inspector and Browser. Start both side panels closed. Keep mute, solo, master level and loop local to monitoring.
- Exercise the [desktop](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/images/studio.png) and [mobile](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/images/mobile.png) layouts with keyboard, pointer and touch. Check uninterrupted playback while switching views, hiding the tab and resizing.
- Build the static site in CI. Check the deployed asset paths, Monaco worker and source download. Include the corresponding source and notices with the integrated build as in [Crust 03](https://github.com/Arkazzae/crust/tree/mockup-03/docs/mockup#credits).

### 7. Export audio and MIDI

[Export a loop](manual.md#export-audio-and-midi), [inspect the offline render](../src/audio/render.ts) or [read the export tests](../test/browser/export.spec.ts).

- Render the applied source offline through SuperDough, one beat at a time, so voices end and the polyphony limit behaves as in playback. Leave monitor mute, solo and level out of the file.
- Write WAV (16-bit, 24-bit, 32-bit float), FLAC, MP3, Ogg Opus where the browser can encode it, and MIDI. Offer the mix, one track or zipped stems, a number of loops, a tail and peak normalization.
- **Check** that every format decodes with the expected length, that stems add up to the mix and that playback, the meters and the volume work after an export, a cancelled export and an export during playback.

## Next stages

Each stage follows the same rule as the first six: Studio writes ordinary Strudel, and the pastry test still passes. The order follows what each stage needs from the one before.

### 8. A synth device for every built-in source

[Try Nova](manual.md#shape-the-sound), [inspect its modules](../src/devices/devices.ts) or [read the synth tests](../test/browser/synth.spec.ts).

Add a device that chooses the oscillator and sets unison, detune, pulse width, FM, the filter envelope and LFO and the pitch envelope. It needs choice controls next to dials and a larger panel, and it owns `.s()`. Phaser, chorus, tremolo and a per-track compressor follow as small devices. There is no modulation matrix: only what SuperDough offers as controls.

### 9. Presets

[Save a preset](manual.md#shape-the-sound), [inspect the preset store](../src/devices/presets.ts) or [read the preset tests](../test/browser/presets.spec.ts).

Keep instrument and device presets in one table, keyed by control name so a preset survives a device gaining a control. Save your own presets in this browser, export and import them, and find them in the Browser. Add instruments that start with Nova's modules on: Hyper Saw, FM Bell, Pulse Bass and Noise Hat.

### 10. A richer note model

[Hold, stack and soften notes](manual.md#arrange-and-edit-bars), [inspect the step grid](../src/project/grid.ts) or [read the note tests](../test/notes.test.ts) and [velocity tests](../test/velocity.test.ts).

Add note lengths with holds, chords of up to four notes, a velocity for each note, projects from one to 32 bars and a grid of 32 steps. This touches the reader, the step grid, the piano roll, identities and undo, so it comes before any MIDI import.

### 11. MIDI import

[Import a MIDI file](manual.md#save-and-reopen-projects), [inspect the MIDI reader](../src/import/midi.ts) or [read the import tests](../test/midi.test.ts).

Turn the tracks of a MIDI file into Crust tracks with their tempo, and show what will be simplified before anything is written. The file opens as a new project, because its tempo and length belong to the whole project.

### 12. Mix

[Mix a project](manual.md#mix), [inspect the master](../src/audio/master.ts) or [read the mix tests](../test/browser/mix.spec.ts).

Use what Strudel already offers: sidechain ducking between orbits and shared orbit reverb and delay as sends. SuperDough has no EQ bands and no master chain, so a master EQ and limiter can only exist locally in Crust. The audio export includes them by default, clearly labelled, with an option to render exactly what the Strudel file plays.

### 13. Network sounds

[Load sampled instruments](manual.md#sampled-instruments), [inspect the loader](../src/audio/sounds.ts) or [read the sound tests](../test/browser/sounds.spec.ts).

Samples, drum kits, soundfonts and wavetables load files over the network. Crust bundles none of them. It loads the Strudel REPL's own maps from one host after the user allows it, and only from packs with a stated licence. The `.strudel` file keeps the REPL's names, so the pastry test compares the same events in both. Soundfonts and wavetables wait for a dependency and a licence.

## Checks and scope

Use unit tests for input validation, text edits, history and event comparisons. Port the [three existing tests](https://github.com/Arkazzae/crust/blob/mockup-03/docs/mockup/mockup.test.mjs) first. Use Playwright for the cross-view, storage and input checks above. Keep the existing [contribution checks](../CONTRIBUTING.md) in CI.

The published [Crust 03 HTML](https://github.com/Arkazzae/crust/releases/tag/mockup-03) contains 3,930,765 bytes of Monaco JavaScript and encoded worker data in a 5,820,409-byte file. For the web build, check the network requests before and after the first **Code** visit. The offline HTML can remain a separate download.

The first release focuses on browser editing and portable Strudel files. Cloud sync, collaboration and external MIDI hardware can be considered separately. The MIDI-style display in the arrangement is a view of Strudel events.
