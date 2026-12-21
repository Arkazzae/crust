# Design notes

Crust runs in the browser as a static site built with TypeScript, HTML, CSS and Vite. Stage 6 completes the Studio with four devices, a mixer, the Inspector, the Browser and track edits, all on the session that Studio and Monaco share with the local project library. The notes below also cover future editing features. [Crust 03](docs/mockup/) is the working design reference. The [implementation plan](docs/implementation-plan.md) describes how to move from the mockup to the web app.

## Pure Strudel

The Strudel program is the source of truth. Studio and Monaco edit it. Strudel evaluates patterns, schedules events and renders their sound. A device maps a few controls to standard Strudel functions. The interface must never require a private playback engine or a Crust-only function to reproduce a session.

## The pastry test

Can you peel off Crust and still play the Strudel?

1. Turn a knob in Studio and export the plain source.
2. Open it in a compatible Strudel REPL with the same sounds. Leave Crust closed.
3. For a deterministic pattern, compare the events and effect settings over the same cycles. For a varying pattern, check that its rules survived.

If the REPL needs a spoonful of our own runtime to play the file, the feature fails the test.

## Session

A project opens locally without an account. The [identity matcher](src/project/identity.ts) uses track content, unique orbit numbers and names to follow edits in Code. It matches the explicit bar groups by content, preferring the same position for indistinguishable repeats. For more complex patterns the IDs stay with the timeline slots. Revisions carry these IDs through undo and redo. Exported `.strudel` files contain only the source.

The session owns one applied source revision. It derives the track list, source ranges and playable patterns from that revision. Studio and Code submit changes to the same session. A successful edit updates the source, selection and undo history together. A delayed result can only update the revision it was prepared for.

## Local projects

The [library](src/storage/library.ts) queues snapshots in order. One IndexedDB transaction writes a project record and the active project pointer with the display preferences. The record holds the applied source, an optional draft, track and clip IDs, the last explicit cue and the selected view and device. An empty draft is valid. Saved presets have a record of their own in the same database. Drag previews, monitor changes, playback ticks and undo history stay in memory.

A transaction checks the prior content revision before writing. Only the most recent successful commit displays **Saved locally**. A stale tab, blocked database or write failure leaves the session in memory with **Session only** and both export paths available. Clearing site data removes local copies.

[File actions](src/storage/projects.ts) read up to 1 MB of UTF-8 text and 240,000 characters and validate the source and patterns before stopping playback or replacing the session. A successful import gets fresh IDs. A rejected file can be inspected and downloaded. The user can explicitly open a text file within the editor limit as a draft if no draft is pending. Reopening also validates the applied source before loading the draft in Monaco.

The [MIDI reader](src/import/midi.ts) treats the file as untrusted bytes. It accepts formats 0 and 1 timed in beats, up to 1 MB and 200,000 notes, checks every read against the chunk it is in and refuses numbers longer than four bytes. It handles running status, note-ons at velocity 0 and notes left without a note-off. The [arranger](src/import/arrange.ts) splits each track by channel and writes the whole project as text with the same track writer as **Add track**. A part takes 16 steps when every note starts and ends on a sixteenth and 32 otherwise. Tones that start on the same step form a chord, the loudest four first, with one length and one velocity. Velocities are measured against the part's loudest note, and the instrument keeps its own volume. The result is scored like any file, and the dialog counts the notes that play as written by comparing the file with the scored events, so the summary cannot drift from what plays. Nothing replaces the session until the user confirms.

A MIDI file can also join the open project. [Placement](src/import/place.ts) is shared: it turns timed notes into bars of steps and counts what moved, was cut or fell after the last bar, and recording will use it too. Added parts take the project's tempo and bars, free orbits and names that do not clash, and [the session](src/session/session.ts) appends them in one revision with `appendTracks`, which **Add track** also uses. A single-track project is wrapped in `stack()` first. Replacing a track's notes keeps its grid size and rewrites only its note and velocity patterns with `replaceNotes`, so its sound, devices and gain stay. Both are checked like any edit and are one undo step. The dialog's callback checks that no other file was chosen and that the source has not changed since it opened, so a stale summary never writes. [Drop handling](src/studio/drop.ts) listens in the capture phase, only to drags that carry files, ignores drops while a dialog is open and always prevents the browser from opening the file itself.

**Try it.** Cue a clip, change Cutoff, then leave a broken draft in Code. Wait for **Saved locally**, reload and export both versions. Revert to check the selected clip and dial. [Browser tests](test/browser/projects.spec.ts) cover recovery and failure cases.

## Studio and Code

Studio selects a track and device. [Code](src/code/view.ts) loads [Monaco](src/code/monaco.ts) on the first visit and selects the corresponding source range. The editor, JavaScript tokenizer and worker load from the same origin. The shared header owns the transport and output controls. Switching views leaves the scheduler running.

The [reader](src/project/read.ts) accepts up to 240,000 characters, one to eight local synth tracks and an optional tempo from 45 to 200 BPM. That is enough for eight tracks of 32 bars at 32 steps with a chord on every step. Acorn provides source offsets. The reader checks the call structure, controls, note and velocity tokens, grouping depth and repeat bounds before Strudel builds any patterns. A velocity pattern takes only numbers from 0 to 1, rests and groups, because a chord or a repeat in it would add or drop notes. Each track is queried for at most 4096 notes over the project's bars. The playhead and the arrangement use the same event positions.

The [session](src/session/session.ts) previews a dial or fader on a temporary version of the selected Strudel pattern. Each movement starts from the same applied pattern. Release replaces only the numeric argument at its parsed offsets, then validates the new text. Re-reading the ranges keeps later edits accurate when the number of digits changes. Only the affected pattern needs rebuilding. The existing note data and transport position stay valid.

Each committed drag records one source change and its track. Undo and redo select that track again. A gesture that ends at its original value leaves history intact. Escape, lost pointer capture and a cancelled touch all drop the preview. Export uses the last applied text, even during a drag.

Monaco owns undo while typing. The session keeps the exact draft separate from the applied source. A [worker](src/code/editor.worker.ts) checks syntax and supported calls in the background. Results only update markers for the current draft. **Apply** checks again, builds the changed patterns and queries any changed notes before committing one revision. A failed edit leaves the previous patterns, tempo and history intact. **Revert** restores the source and **Export draft** saves a separate copy.

A blocked editor download leaves Studio and applied export available. If just the worker is blocked, **Apply** still validates the draft. The [browser checks](test/browser/code.spec.ts) cover both failures and a tab switch while the import is pending.

**Try it.** Remove the closing parenthesis from `stack` while the demo plays. Apply the draft, follow the marker to the unmatched opening parenthesis, then revert. The running loop should stay in time.

## Bars and repeats

The [grid reader](src/project/grid.ts) accepts a track whose notes form one alternation of bracketed bars with 16 or 32 steps each, the same count in every bar, and no `.fast` or `.slow`. A step is a pitch, a chord of two to four pitches, a hold or a rest. Mini ends a note at `]`, so a hold must follow a note or another hold in its own bar. Every step maps to the offsets of one token. A step edit, a move or a copy replaces only the tokens that differ and is validated like a Cutoff change. Each bar is written out, so changing one occurrence of a repeat leaves the others alone.

The project's length is the bar count most step-grid tracks share, the longer one on a tie, or eight when there is none. A track with another count plays as a rule. Changing the length adds empty bars to every step-grid track or removes their last bars in one revision, and rules keep their text. Moving a track between 16 and 32 steps rewrites each bar and refuses notes that start or end between sixteenths. The ruler, cues and saved positions keep sixteen positions per bar on either grid.

A `.velocity()` call right after `note()` is read with the same splitter. Its bars and steps must match the notes, with a number where each note starts. Mini drops a note whose velocity is a rest, so a track with a rest there plays as a rule, and the piano roll says the velocity is the cause. Every note edit patches the call in the same revision: a note keeps the number at the step where it starts, a new note gets 1, and moves, copies, shifts, the length and the grid carry the values along. A number equal in value keeps its spelling. The first softer note writes the call, quoted like the notes, and a velocity edit that brings every note back to 1 removes it.

A move swaps two bars and their clip IDs, so the selection stays with the music. A copy keeps the target's ID. Tuning a key by dragging previews a temporary pattern and commits one revision on release, like the dial. Escape or a cancelled pointer restores the applied sound.

Any other note pattern is a rule. Studio draws its events in the arrangement and the piano roll, keeps its steps read-only and opens **Edit in Code** at its source range. The piano roll is a view of a time range. It cannot describe every rule that produced those events, so Crust never flattens a rule into steps. A change to a single occurrence must remain expressible in Strudel.

**Try it.** Change only the fourth bar of Glass Keys, then undo. Compare the original source with the result, including comments. [Unit tests](test/bars.test.ts) cover the grid, moves and rules. [Browser tests](test/browser/arrange.spec.ts) cover pointer, keyboard and touch input.

## Devices, mixer and tracks

A [device](src/devices/devices.ts) is a name for a few literal Strudel calls on one track. Aura owns `.delay()`, `.delaytime()` and `.room()`. Prism, Rust and Orbit own their filter, saturation and vibrato calls. The [control table](src/devices/controls.ts) gives each call its range, step and scale, and checks them against the reader's limits when the module loads.

Every control edit goes through one session function. It replaces an argument, appends a missing call at the end of the track or removes calls. A removed call takes its line only when nothing else is on it, so later calls never join a comment above. Before committing, the session reads the result again. The edited track must hold exactly the expected calls and values, and every other track must keep its text. Otherwise Studio refuses the edit and points to Code. A preset is one revision. Consecutive presets on one device and track join one undo step: the session merges a grouped edit into the previous history entry while nothing else changed the source in between, and drops the entry when the run ends on the text it started from. Switching a device off removes its calls and keeps their values in memory by track ID, so switching it on restores the sound until the page reloads.

[Nova](src/studio/synth.ts) is the track's sound. It owns `.s()` and cannot be switched off. Its modules are small devices of their own: a module is on while any of its calls is present, and switching it off keeps its values in memory like a device. A module stays visible after an oscillator change while its calls remain, with a note that the new oscillator ignores it. Presets are values by control name, so a device can gain a control without breaking them. A Nova preset also names the oscillator and removes the modules it leaves out, in the same revision as the sound change. The reader accepts a minus sign before a number, as in `.penv(-12)`.

[Saved presets](src/devices/presets.ts) have the same shape as the built-in ones. Every preset is checked against the device's controls and ranges when it is saved, imported or read from storage. An effect preset needs every control of its device, and a Nova preset needs an oscillator. A stored preset that no longer fits is skipped and the others still load. A name may not repeat a built-in preset or Custom, and saving an existing name replaces that preset. A saved preset whose name a newer built-in preset takes is renamed to `Name (saved)` when it loads or arrives in a file, so an update never drops it. Values that already make another preset are refused. A menu shows the preset applied last when two match, then the first in menu order, so the arrows never jump back to an earlier twin. Built-in presets only ever join at the end of a device's list, because the first one is its starting sound. Nova's menu groups them under headings, and the arrows follow the menu order. Without IndexedDB, presets last until the tab closes and both dialogs say so. Presets belong to the browser, not to a project: they sit in their own IndexedDB record, at most 200, and travel as a JSON file with `"format": "crust-presets"` and `"version": 1`. Applying a saved preset is the same revision as applying a built-in one.

An [instrument](src/project/instruments.ts) is a Nova sound with its envelope, level and any other controls. Those other controls go on a third line of the new track, so a Hyper Saw track starts with Unison on.

The track faders and the mixer write `.gain()` and `.pan()`, and the mixer also writes `.orbit()`, `.room()` and `.delay()`. Mute, solo, the monitor volume and loop change only what this tab plays. A muted track plays at gain 0, so it still ducks with Pump. Mute and solo follow track IDs, so they stay with a track when another one moves or leaves.

The Inspector edits the selected track. Its sound menu replaces only the name between the quotes of `.s()`. Its bar tools write the focused bar through the same step edits as the keys. Adding a track appends it to `stack()` with an empty bar for each bar of the project, a unique name and the lowest free orbit. A track without `.orbit()` counts as orbit 1, as in SuperDough. A single track is wrapped in `stack()` first. Removing a track takes its name comment and the comma that separates it from its neighbour. Both structural edits carry explicit IDs, keep every other track byte for byte and record one revision.

The Inspector and the Browser sit beside the Studio from 1180 px and side by side from 1440 px. Narrower screens open one at a time as a drawer between the header and the footer, so the transport stays in reach.

Every size in the [stylesheets](src/styles/studio.css) is in rem, and the root font size is the scale of the whole interface. It stays at 16 px up to 1440 × 900, where the layout reflows at its breakpoints. A larger screen shows the 1440 × 900 layout magnified by the smaller of its width and height ratios, so its proportions hold and the timeline takes any extra width. A phone shows the 375 px layout magnified to its width, so phones from 375 to 450 px wide look alike, and wider phones up to 540 px keep that 1.2 times scale. Sizes that follow the window stop at their 1440 × 900 value. Script that draws in pixels, the canvases and the Monaco text, multiplies by [the same scale](src/studio/scale.ts). [Scale tests](test/browser/scale.spec.ts) check that a 2160 × 1350 window is exactly 1.5 times the reference, and that phone buttons keep their size without overlapping.

[Dividers](src/studio/splitter.ts) resize the track headers, the lower panel, the side panels and the track rows, and a double-click returns each to the size that follows the window. A dragged size is kept in rem with the other preferences in this browser, so it scales with the interface. The Arranger toolbar keeps its buttons whole beside the headers, and fitted rows keep their headers whole, so a divider never makes the page scroll. In a smaller window, or when a panel opens beside it, the size on screen shrinks to the room there is and the kept size stays: the side panels give way first, then the headers, then the lower panel. Dragged sizes apply only where the area has an edge to drag: the headers, lower panel and rows from 901 px, and the side panels from 1180 px, where they sit beside the Studio. Rows of a set height scroll under the ruler, and rows shorter than 3.25 rem use the tight headers of a crowded project.

[Menus](src/studio/menu.ts) open on a right-click, Shift + F10 or the menu key, at the pointer or below the focused control, and stay inside the window. A right-click chooses the clip or track it opens on, as a click does, and every bar tool chooses it again before it acts, so a menu never edits a bar that Follow has since moved to. [Direct editing](src/studio/direct.ts) builds each menu from the tools that already exist, such as the Inspector's bar tools, the rack's power button and the faders' reset, so a menu edit is the same revision as the button it stands for. Keys pressed in an open menu never reach the Studio's shortcuts. Text fields and the Code editor keep the browser's own menu. [Direct editing tests](test/browser/direct.spec.ts) cover the menus, the double-clicks and the kept sizes at 1440 × 900, 1280 × 720, 2160 × 1350 and on a phone.

**Try it.** Add a track, give it a preset and a new sound, then export and open the file in the Strudel REPL. Remove the first track and undo. [Unit tests](test/tracks.test.ts) cover the text of each structural edit. [Browser tests](test/browser/devices.spec.ts) cover dials, presets and power, and [preset tests](test/browser/presets.spec.ts) cover saving, reloading, export and import.

## Buses, sidechain and master

A bus is a Strudel orbit. SuperDough gives each orbit one echo and one reverb, so `.room()` and `.delay()` are send levels, and the echo time of the latest note applies to every track on the orbit. The [mixer](src/studio/mixer.ts) marks buses whose tracks send to the echo with different times. Studio says bus because Orbit is already the vibrato device.

[Pump](src/devices/devices.ts) writes `.duckorbit()`, `.duckdepth()`, `.duckonset()` and `.duckattack()`. A device can keep a control out of its presets, so Pump's presets shape the dip and leave the target alone. SuperDough lowers only an orbit that has already played and clears its orbits on every Stop, so [playback and export](src/audio/duck.ts) open the target before each trigger. SuperDough starts the dip from a timer 10 ms before the trigger, which reads the clock. The offline render pauses there too, after a short silent lead that it trims from the file. A stem or a selected-track export plays the tracks that duck it at gain 0, because SuperDough ducks before it applies gain.

The [master](src/audio/master.ts) is Crust's own: gain, three biquad bands and a limiter after SuperDough's output. Strudel has no master chain, so the `.strudel` file cannot carry it. The project record in IndexedDB keeps it next to the device view, outside undo. One function builds it for playback, ahead of the monitor volume and meters, and for export. Flat settings add no nodes, so such an export matches the source sample for sample. The limiter is a DynamicsCompressorNode without its makeup gain, followed by a clipper at −0.3 dBFS. Its look-ahead delays the sound by a few milliseconds. The render measures that delay with a click through the same nodes and trims it, so a mastered mix still lines up with stems.

**Try it.** Turn Pump on for Pulse Drum and export Sub Bass alone: its dips stay without the kick. [Unit tests](test/mix.test.ts) cover targets, presets, stems and clashing echo times. [Browser tests](test/browser/mix.spec.ts) measure the dips, the limiter's level and ceiling, and its alignment in exported WAV files.

## Playback

The transport belongs to the session. Opening an editor or resizing the timeline should leave its clock running. Schedule sound against the audio clock. Draw playheads and meters separately, and pause visual updates when the page is hidden.

Studio reads the transport position to draw each frame. On returning to the tab, read the current position again. Canvas handles dense graphics. Keep focusable controls and the selected step in HTML so keyboard navigation works without pointing at pixels. Clips, keys and piano roll cells are buttons with a roving focus. The velocity lane under the piano roll has one slider per note start with its own roving focus. A drag fills the notes it passes on a line between pointer events and writes one revision on release.

With **Follow** on, the keys and the piano roll show the bar under the playhead, and a zoomed arrangement turns a page at a time. Clicking a clip during playback, moving the focus to another bar or editing a step turns Follow off, so the keys stay on the chosen bar. Dragging a clip or tuning a key holds the current bar until release.

**Try it.** Switch views during a loop, resize the window and return to Studio. The playhead should stay in time with the audio.

## Rendering and export

[Export](src/studio/export.ts) renders the applied project in an [offline context](src/audio/render.ts) through the same SuperDough calls as playback. It queries one beat at a time and pauses the render before the next beat, so voices end and leave the polyphony count as they do live. SuperDough keeps one global audio context and closes the live one when it switches, so export stops the transport and the next **Play** prepares a new context.

The [encoders](src/export/) work on plain sample arrays and need no browser APIs, except Opus, which uses WebCodecs, and MP3, which runs LAME in a worker that loads only for an MP3 export. FLAC uses fixed predictors, Rice coding and stereo decorrelation. MIDI queries each track's pattern over the whole export, so a rule that changes between loops exports as heard.

**Try it.** Export stems and the mix as 32-bit float WAV without normalizing. The stems add up to the mix, apart from the noise in each reverb. [Unit tests](test/export.test.ts) decode FLAC and check WAV, MIDI and Ogg bytes. [Browser tests](test/browser/export.spec.ts) decode every format and play again afterwards.

## Sampled instruments

[Sampled instruments](src/project/sounds.ts) use the names and maps the Strudel REPL loads from `strudel.b-cdn.net`, so a file sounds the same in both. Crust lists only packs with a stated licence and asks before the first request. [The loader](src/audio/sounds.ts) fetches a pack's map, keeps only the listed sounds with plain paths inside the pack's folder, and fetches only the recordings the tracks' notes use, without cookies or a referrer. It reads the notes over the first 128 bars, the longest export, because playback continues past the project's end and a rule can change between loops. For each note it takes the closest key the way SuperDough picks it, the first listed key on a tie, and registers the loaded keys in the map's order, so SuperDough picks the same key as the Strudel REPL. SuperDough gets each file as a local blob, because its own loader would request the file again and keep a failed load for good. Live playback leaves a track out until its sound has a recording, so SuperDough never fetches on its own. A note whose key is still loading, or failed to load, plays from the nearest loaded one. Export waits for every recording the tracks it plays need.

Soundfonts and wavetables are left out for now. Soundfonts need the `@strudel/soundfonts` package and a second host, and the wavetables the REPL loads state no licence.

## Offline

[The service worker](src/pwa/worker.ts) is written by hand. After `vite build`, [scripts/offline.ts](scripts/offline.ts) strips its types and writes `dist/sw.js` with the list of built files and a version, a hash of the worker and every listed file. A build that changes no byte keeps the version, so returning visitors download nothing. On install the worker fetches the list past the HTTP cache. It answers requests for those files from its cache and navigations to the site with `index.html`. Everything else goes to the network: sampled instruments, the source archive and the screenshots the install dialog shows.

A new worker waits instead of taking over a page that runs older code. [The page](src/pwa/offline.ts) shows the update bar, and **Reload** tells the worker to take over, then reloads once it controls the page. On activation the worker deletes the caches of other versions and controls open tabs, so a tab that did not ask is told that Crust was updated in another tab. The page registers the worker only in a production build, after Studio opens, so the first visit does not wait for the download. It checks for an update when the tab becomes visible, at most once an hour.

[scripts/icons.ts](scripts/icons.ts) renders the app icons from the mark. Playwright blocks service workers in every spec, so a run never gets files cached by the previous one. [The PWA spec](test/browser/pwa.spec.ts) allows them to check the manifest and its images, playing and opening Code offline, the update bar and the install item. The Pages workflow compares `sw.js` and the manifest with the live site like every other file.

## Own samples

An own sample is a name in `.s()` and a file in this browser. [The reader](src/project/read.ts) accepts any name that [the sample rules](src/project/samples.ts) allow, without knowing whether a file exists, so a project from another browser still opens. Names are lowercase words that cannot be one of the Strudel REPL's default sounds: SuperDough's synths, the VCSL, piano, Uzu drum kit and Mridangam banks, the banks the REPL lists itself, and anything named like a drum machine, soundfont, wavetable or ZZFX sound. SuperDough lowercases names, so a name differing only by case would collide.

[The audio side](src/audio/own.ts) decodes a file once, in its own offline context, and registers it as a one-item bank, exactly as the REPL's folder import registers what it finds. Such a bank plays at the recorded pitch on `c2`. A base note is written as `.speed(2^((36 − base) / 12))`, rounded to six decimals, because SuperDough multiplies the note's transposition by `speed` and the REPL does the same. The Inspector reads a speed back as a base note when it lands within a hundredth of a semitone. A sample track has no envelope, because SuperDough plays a sample's whole slice only while `release` is unset. With a release it stops at the note's end plus the release, and `.end()` has no effect. SuperDough cannot play a slice that ends before it starts, so the reader refuses `.begin()` at or past `.end()`, and the Start and End faders stop one step short of each other, also while dragging.

The Inspector's envelope faders show what SuperDough plays. Without envelope calls a synth and a sample have different defaults, and with some calls SuperDough works out the rest, so a decay alone fades to silence. [The envelope](src/project/instruments.ts) follows SuperDough's rules, and a unit test compares the two for every combination of calls.

[The registry](src/studio/samples.ts) keeps each project's list of names, files and lengths in its record. The bytes go in a `samples` store, keyed by SHA-256, so two projects or two names share one copy. The database moved to version 2 to add that store, and an upgrade from version 1 keeps the projects. A file is stored before the source names it. A rename adds the new name and keeps the old one until the project is opened again, so undo still plays. Opening a project drops names its source and draft no longer mention. Startup deletes stored files that no project names, except those from the last day, which another tab may be about to save. Without storage, files stay in memory for the tab. The sound map is shared by the whole tab, so playback includes a sample's track only while the name plays the current project's file.

**Try it.** Drop a short WAV on the Arranger, rename it in the Inspector and undo. Reload, then export the zip and compare the WAV inside with the one you dropped. [Unit tests](test/samples.test.ts) cover names, speeds and the zip. [Browser tests](test/browser/samples.spec.ts) render the sample, check that no request leaves the origin and upgrade a version 1 database.

## Live input

A live note runs through SuperDough's own `superdough()` call, so it gets the track's filters, effects, orbit, Pump and master exactly as playback does. [The live voice](src/audio/live.ts) is a sound registered as `crust-live`, a name no own sample can take. It starts the track's real sound with a 30-second hold and puts a gain of its own after it. A key's release fades that gain over the track's release, which is the release SuperDough would have used, and stops the voice. SuperDough schedules an envelope only when a voice starts, so this is the one way to give a voice a length decided later. A drum or a sample without a release is a one-shot: it plays one step long, as in the arrangement, and its key's release changes nothing.

SuperDough frees a voice's polyphony slot only when its full length is over. A held live note would keep its slot for the whole hold, and once 48 slots filled, each new voice would cut the oldest one, often a long note of the arrangement. Each held note therefore raises the limit by one until its hold is over, so playback keeps its 48 voices.

[The live controller](src/studio/live.ts) builds each note's value with Strudel from the track's calls, reading the value a dial is previewing, and leaves out `fast` and `slow`. [MIDI messages](src/live/input.ts) are read without system exclusive, so Crust only listens. Notes outside `c1` to `b7` stay silent, because a step grid cannot hold them, so what plays live is what a recording keeps. A link moves a control through the same preview as a dial: messages arrive faster than frames, so each frame moves it once, and 350 ms at rest writes the revision. Only one control previews at a time, so a second knob finishes the first one's revision. A link to a device that is switched off does nothing, as its dial is disabled. Links and program changes rest while Code or a dialog is open, because Code keeps its own text and the next Apply would undo a change made behind it. An export ends every live note and forgets the voices before it takes SuperDough's context. [Links](src/live/links.ts) are kept with each project's record, outside undo like the master, and are checked when read.

A MIDI message is not a user gesture, so it cannot start audio. The Connect button, the computer keys and Play start it, and a note that arrives before then asks for one click.

**Try it.** Connect a MIDI keyboard, hold a pad note through a few bars of playback and play fast runs over it. The arrangement's long notes should keep sounding. [Unit tests](test/live.test.ts) read MIDI messages, the key layout and links. [Browser tests](test/browser/live.spec.ts) play a simulated MIDI keyboard, learn a knob, change programs and check a browser without Web MIDI.

## Input and dependencies

Project files are data. Validate their shape, sizes and parameter ranges before changing the current session. Opening a file must never execute arbitrary JavaScript. Keep unrecognized source intact and explain which expressions are available in Code only. Include the Strudel copyright, license and corresponding source with integrated builds.
