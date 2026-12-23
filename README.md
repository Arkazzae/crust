<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.png">
    <img src="docs/assets/banner-light.png" width="100%" alt="Crust">
  </picture>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-ff874e?style=flat-square&labelColor=25272b" alt="MIT license"></a>
  <a href="https://github.com/Arkazzae/crust/actions/workflows/contributions.yml"><img src="https://github.com/Arkazzae/crust/actions/workflows/contributions.yml/badge.svg" alt="Contribution checks"></a>
</p>

# Crust

**A visual studio for [Strudel](https://strudel.cc/).** Knobs on the outside, pure Strudel on the inside.

Crust provides the interface. Strudel handles patterns, timing, instruments and effects. A project is ordinary Strudel source that you can read, edit and take back to the Strudel REPL.

Try it at [arkazzae.github.io/crust](https://arkazzae.github.io/crust/) without installing anything. Projects stay in that browser. Crust runs in current versions of Chrome, Edge, Firefox and Safari. A MIDI keyboard works in all of them except Safari.

## Run Studio

Use Node.js 24 or newer and run these commands from the repository root.

```sh
npm ci
npm run dev
```

Open the local URL and press **Play**. On your first visit, Studio opens **Glass Keys → Prism** in [Glass Prelude](src/project/glass-prelude.strudel). Drag **Cutoff** down to soften the sound or type `1200` in the Hz field and press Enter. Watch the value in `.lpf(1200)` change with the dial.

![Studio with the Prism Cutoff control at 1200 Hz on Glass Keys](docs/assets/studio-tabs.png)

The floppy disk next to the project name turns while a change is being saved. Point at it to read **Saved locally**, and refresh the page to pick up where you left off. A crossed-out disk with **Session only** means that this browser cannot save the project, so export it before you close the tab. The gear menu’s **Export .strudel** command and Ctrl+S (⌘S on Mac) download the applied Strudel source.

| Action | Control |
| --- | --- |
| Play or pause / stop and rewind | Space / Shift + Space |
| Seek | Drag the ruler, click a clip while stopped, or focus the ruler and press ← / → |
| Loop over a few bars | Hold Shift and drag across them on the ruler. [More ways](#loop-over-a-few-bars) |
| Switch the metronome on or off | **Metronome** next to **Rec**, or O |
| Change the tempo | Click the BPM in the display and type, drag it up or right to go faster, or focus it and press ↑ / ↓ |
| Adjust Cutoff | Drag vertically or focus the dial and press an arrow key |
| Fine adjustment | Hold Shift while dragging or use Shift + ↑ / ↓ for 1 Hz steps |
| Cancel a drag / restore the track’s starting cutoff | Escape / double-click the dial |
| Undo / redo | Arranger buttons or Ctrl+Z / Ctrl+Shift+Z (⌘ on Mac) |

## Edit the same project in Code

1. Start playback with **Glass Keys → Prism** selected. Press ↓ on the Cutoff dial to move from 3400 to 3030 Hz.
2. Open **Code**. Monaco selects `3030` in the right track’s `.lpf(3030)`. Type `1200` and press **Apply** or Ctrl+Enter (⌘Enter on Mac).
3. Return to **Studio**. The dial reads 1200 Hz. Undo once for 3030, again for 3400. The transport keeps running.

![Monaco with an unapplied 1200 Hz edit on Glass Keys](docs/assets/studio-code.png)

While you type, playback follows the applied source. The status bar shows errors with a line and column. **Revert** restores the last applied text. **Export draft** downloads your unfinished work as a separate `.draft.strudel` file, even if it has a syntax error. Apply or revert before switching back to Studio. Press Esc to move focus from Monaco to the Code tab.

Crust supports an optional `setcpm`, a single `note(…).s(…)` track or a `stack` of up to eight tracks, an optional `.velocity("…")` right after `note(…)`, and [literal controls](src/project/read.ts). The local synths are `sbd`, `sine`, `triangle`, `sawtooth`, `square`, `supersaw`, `pulse` and the `white`, `pink` and `brown` noises. A control of a device can take one value for each bar, such as `.lpf("<3400@4 1200@4>")`, and so can a local synth in `.s()`. Studio can play note groups, chords, holds, rests and small repeats. Unsupported expressions stay in the draft. Crust never runs arbitrary JavaScript from the editor.

The tempo goes from 45 to 200 BPM, with up to two decimals. Hold Shift while dragging or pressing an arrow key for steps of 0.1. Playback changes speed without stopping, and the new tempo goes into the project as `setcpm(26)`, where Strudel counts four beats to a cycle, so 26 is 104 BPM. Undo takes it back. Notes keep their places in the bars. A recorded sample keeps its own speed, so it can run shorter or longer than its bars at another tempo. You cannot change the tempo while recording or with an unapplied Code draft.

The metronome clicks on every beat while the project plays, higher on the first beat of a bar. You can switch it at any time without stopping playback, and this browser remembers it. It is never part of the project or an export.

## Arrange and edit bars

Each track shows the bars of the project, eight in the demo. Click a clip to cue it. While the project plays, a click shows the clip and leaves the playhead alone. Its steps appear on the keys below the arrangement: sixteen per bar, or thirty-two when you set the track's **Grid** in the Inspector.

1. Press **Play** and click **Glass Keys** in bar 4. This bar repeats bar 1 note for note. **Follow** turns off, so the keys stay on bar 4 while the loop plays on.
2. Drag the first key up slightly, or give it focus and press ↑. The step rises from c4 to c#4 on the next pass. Open **Piano roll** to see the same bar as notes.
3. Open **Code**. Only the first note of the fourth group changed. The other seven bars, comments and spacing stay as they were. Undo restores the original text.

![Glass Keys bar 4 with its first step raised to c#4 in the keys and piano roll](docs/assets/studio-arrange.png)

| Action | Control |
| --- | --- |
| Choose a clip | Click it or press an arrow key on a focused clip |
| Swap two bars / copy one over another | Drag a clip / hold Alt while dragging. Alt + arrow / Alt + Shift + arrow |
| Move a track to another place | Drag its header, press Alt + ↑ / ↓ on its name, or right-click it |
| Cut, copy, paste or clear a bar | Arranger buttons, Ctrl+X / Ctrl+C / Ctrl+V (⌘ on Mac) or Delete |
| Duplicate a bar to the next one | Ctrl+D (⌘D on Mac), or right-click its clip |
| Switch a step on or off | Click a key, or press Enter on a key or a piano roll cell |
| Tune a step | Drag a key up or down, or press ↑ / ↓. Shift or Page Up / Page Down moves an octave |
| Hold a note longer | Drag its right end in the piano roll, or press Shift + ← / → on a key or cell |
| Stack a chord | Click more pitches on the first step of a note in the piano roll, up to four |
| Set how hard a note plays | Drag across the **VEL** lane under the piano roll, or press ↑ / ↓ on a handle. Page Up / Page Down moves 25%, Home and End go to 0% and 100% |
| Change the project length | Choose 1 to 32 bars in the menu next to the time. Removing bars with notes asks first |
| Keep the playhead in view / zoom | **Follow** and the zoom buttons in the Arranger, or + / − |
| Mute / solo a track | **M** / **S** on its header, F1 to F8 for the eight tracks / S for the selected one |
| Remove a track | Press Delete on its name, or right-click it. Crust asks first |
| Open a bar in the piano roll | Double-click its clip. A rule opens in Code |
| Bar tools for one clip | Right-click it, or press Shift + F10 on a focused clip |
| Resize the track headers, the rows or the lower panel | Drag the edge, or focus it and press the arrows. Double-click an edge to fit the window again |

### Piano roll

With a mouse or a pen the piano roll works like the one in FL Studio.

| Action | Control |
| --- | --- |
| Place a note | Click an empty place. It is as long as the last note you placed, stretched or clicked. Drag right before you let go to set another length |
| Move a note | Drag it, or press Alt + an arrow on its cell. A chord changes step together, and one tone changes pitch by itself |
| Copy a note | Hold Shift and drag it |
| Make a note longer or shorter | Drag its right end |
| Remove notes | Right-click one, drag across several with the right button, or press Delete |
| Hear a pitch | Click a key on the left. Notes sound as you place them while playback is stopped |
| See more of the keyboard | Scroll, or hold Ctrl (⌘ on Mac) and scroll to change the height of the rows |
| Fill the Studio with it | **Enlarge**. Esc or **Smaller** brings the arrangement back |

The roll shows one bar at a time. A right-click on an empty place opens the menu of the bar.

### Loop over a few bars

**Loop** goes round the whole project at first. The bracket along the top of the ruler shows which bars it covers. Hold Shift and drag across the bar numbers to choose others, or drag either end of the bracket, also with a finger. A press on an end that does not move it still cues playback. Drag the ends back out to loop the whole project again.

Choosing bars turns **Loop** on and moves the cue into them. While they loop, **Stop** returns to the first of them. You can still cue any other bar: playback runs from there until it gets to the end of the range, and then keeps to it. Switch **Loop** off to play on to the end of the project. The bracket stays, greyed out, for next time.

| Action | Pointer | Keyboard |
| --- | --- | --- |
| Choose the bars to loop over | Shift and drag on the ruler, or drag an end of the bracket | Shift + F10 on the ruler → **Loop bar 3** |
| Stretch the loop to another bar | Drag an end, or right-click the bar on the ruler | Cue that bar, Shift + F10 → **Loop bars 3 to 5** |
| Loop the whole project | Right-click the ruler | Shift + F10 → **Loop the whole project** |

The range belongs to this tab, like mute and solo. It is not in the Strudel source or an export, and another project opens without one. A track that plays as a rule repeats what it plays the first time round.

On a touch screen, tap a clip to cue it and a key to switch its step. Tap a piano roll cell to place a note or take it away. The Arranger buttons copy, paste and clear bars.

Studio edits steps only in tracks written like the demo: bracketed bars inside `<…>`, one for each bar of the project, each with 16 or 32 steps. A step is a pitch, a chord of up to four pitches such as `[c4,e4,g4]`, a hold (`_`) that continues the note before it in the same bar, or a rest (`~`). A `.velocity("<…>")` call right after `note(…)` has the same bars and steps, with a number from 0 to 1 where each note starts. Studio writes it with the first softer note and takes it out when every note is back at 1. Other patterns stay playable, and their steps are read-only. **Edit in Code** opens their source.

## Keyboard shortcuts

Where Crust and Ableton Live do the same thing, they use the same keys. Press **?** in Crust for the whole list. On a Mac, ⌘ takes the place of Ctrl and ⌥ that of Alt.

| Keys | What they do |
| --- | --- |
| Space / F9 / O | Play or pause / record / metronome |
| Ctrl+Z / Ctrl+Shift+Z or Ctrl+Y | Undo / redo |
| Ctrl+X, Ctrl+C, Ctrl+V / Ctrl+D | Cut, copy, paste / duplicate the chosen bar |
| Ctrl+L | Loop over the chosen bar. Again, and the whole project loops |
| F1 to F8 / S | Mute that track / solo the selected one |
| M | Play notes from the computer keys. Letters then play and do nothing else, and M switches it off |
| + / − | Zoom the arrangement in / out |
| Ctrl+F | Search the Browser |
| Ctrl+Alt+B / 3 / 4 / M | Show or hide the Browser / piano roll / devices / mixer |
| Ctrl+Shift+T / Ctrl+T | Add an instrument track / record audio onto a new track |
| Ctrl+N / Ctrl+O / Ctrl+S | New project / open a project / export the `.strudel` file |
| Ctrl+Shift+R / Ctrl+, | Export audio or MIDI / open the [settings](#settings) |

Tab moves the focus, as everywhere on the web, so it does not switch views. Ctrl+R still reloads the page.

**Ctrl+W does not throw you out.** In Chrome and Edge it does nothing once Crust is [installed as an app](#install-and-work-offline) or on the **Full screen** you choose under **Settings → Display**. In an ordinary tab the browser keeps Ctrl+W, Ctrl+T and Ctrl+N for itself and never tells the page about them, so there Crust has the browser ask before a shortcut closes the tab. It also asks while a take is recording or an export runs. The project itself is saved as you work.

## Settings

Choose **Settings…** in the gear menu or press Ctrl+, (⌘, on Mac). It opens on the page you last looked at.

![Settings window on the Recording page](docs/assets/studio-settings.png)

| Page | What is there |
| --- | --- |
| Playback | The metronome, and a reset for mute, solo and the master volume |
| Recording | Whether a take of notes replaces or overdubs, its click, and the input and latency for audio |
| MIDI and keys | MIDI devices, the computer keys and linked controls. **Live** in the footer opens this page |
| Sounds | Whether sampled instruments may load, and your saved presets |
| Display | Which panels show, bars or elapsed time, and the full screen |
| Shortcuts | Every key. **?** opens this page |

This browser remembers them. They are never part of a project or an export, apart from linked controls, which each project keeps in this browser.

## Shape the sound

Every track starts with **Nova**, its synth, followed by nine effects: **Aura** for echo and space, **Prism** for filters, **Rust** for saturation, **Orbit** for vibrato, **Halo** for phasing, **Sway** for a moving wah, **Tide** for tremolo, **Press** for compression and **Pump** for sidechain ducking. The **Inspector** and the **Browser** open from the footer. Both start closed.

1. Press <kbd>/</kbd> to open the **Browser** and choose **Mono Lead** under **Instruments**. A sixth track appears with an empty bar for each bar of the project. Click a few keys to give bar 1 some notes.
2. Under **Devices**, choose **Aura**, then **Wide hall** under **Aura presets**. The track gains `.delay(0.13).delaytime(0.56).room(0.73)`. Aura’s power button takes the line out again and keeps the values until you reload.
3. Open **Inspector**. Set **Sound** to **Square**, drag **Release** to the right and press **Transpose +** to raise the bar a semitone.
4. Open **Mixer**. Volume and pan write `.gain()` and `.pan()` into the source. **M** and **S** change only what this tab plays. [Mix](#mix) covers buses, sends, Pump and the master.

![Inspector, Arranger and Browser with Aura's Wide hall preset on a new Mono Lead track](docs/assets/studio-sound.png)

**Nova** chooses the oscillator: sine, triangle, sawtooth, square, a detuned supersaw, a pulse with a moving width, three noise colours or the kick drum. Its modules each have a power button: **Unison** for the supersaw, **Pulse** for the pulse, **FM**, a **Filter envelope**, a **Pitch envelope** and a **Filter LFO**. The filter modules move Prism’s cutoff, so they switch Prism on when the track has no cutoff. A Nova preset sets the oscillator and every module at once, for example `.s("supersaw").unison(7).detune(0.32).spread(0.85)`. **Hyper Saw**, **FM Bell**, **Pulse Bass** and **Noise Hat** under **Instruments** start with their Nova modules on.

In **Aura**, **Repeats** sets how much of the echo comes back each time and **Size** how long the space rings, from 0.2 to 10 seconds. They write `.delayfeedback()` and `.roomsize()` once they differ from what Strudel plays on its own, half back and two seconds. **Sway** lets a band of the sound through and moves it up and down, for example `.bpf(900).bpq(2.5).bprate(4).bpdepth(1.4)`. With **Depth** at 0 the band stands still. Little passes through a narrow band, so the track gets quieter: turn up its volume or turn down **Focus**.

Every device has at least eight presets, and Nova's sit under headings such as **Bass**, **Pads** and **Drums and effects**. The arrows beside a preset menu, or <kbd>[</kbd> and <kbd>]</kbd>, step to the previous or next preset while the music plays. A run of preset changes on one device is one undo step, so <kbd>Ctrl</kbd> + <kbd>Z</kbd> returns to the sound you started from. Stepping onto a sampled instrument loads it only if you already allowed it.

### Change a sound along the song

The strip under a device shows the bars of the project and the preset each stretch of them plays. At first one stretch covers them all.

1. Choose **Glass Keys → Aura** and click its clip in bar 5.
2. Open **From bar 5** at the end of the strip and choose **Wide hall**. Bars 1–4 keep **Night tunnel** and bars 5–8 play the new space.
3. Cue bar 7 and choose **Off** the same way. The code now says `.delay("<0.29@4 0.13@2 0@2>")`, Strudel’s own notation for one value over four bars, another over two and none after that.

![Aura on Glass Keys with Night tunnel in bars 1–4, Wide hall in bars 5–6 and Off in bars 7–8](docs/assets/studio-changes.png)

The dials, the preset menu and the graph show the bar on show, and an edit changes the stretch that bar is in. While the project plays with **Follow** on, the panel goes along with the sound. As soon as you touch a dial it stays on that bar. A stretch that plays the same as the one beside it joins it. A device that is off can come in for a chorus only: choose a preset from its first bar on, then **Off** from the bar after it. The power button still takes the whole device out of the project.

**Nova** changes the same way, with its oscillator and modules, for example `.s("<supersaw@4 sine@4>")`. It is the sound itself, so it has no **Off**. The kick drum, the sampled instruments and your own samples play one sound for the whole project.

A change belongs to its bars. When you move a clip, its notes take the sound of the bar they land in. A longer project goes on with its last sound. The bus, volume, pan and envelope of a track, and Pump’s **Target**, keep one value for the whole project.

The **+** next to a preset menu saves the device’s current values under a new name. Saved presets appear under **Saved** in that menu and in the **Browser**. They stay in this browser and do not change the project until you apply one. A switched-off device saves the values its power button would restore. **Manage presets…** under **Settings → Sounds** deletes them or exports and imports them as a JSON file.

Each change is one undo step. **Remove track** in the Inspector asks first, and Undo brings the track back. The **+** next to **Arranger** adds a track too, up to eight.

| Action | Control |
| --- | --- |
| Turn a dial / by its smallest step | Drag it or press ↑ / ↓. Shift + ↑ / ↓ |
| Restore a dial’s starting value | Double-click it |
| Switch a device off or on | Its power button |
| Apply a preset | The menu on the device or **Browser** |
| Step to the previous or next preset | The arrows beside the menu, or <kbd>[</kbd> / <kbd>]</kbd> |
| Save your own preset | **+** next to the preset menu |
| Change the sound from a bar on | Cue the bar, then **From bar 5** at the end of the strip |
| Move a change to another bar | Drag the line between two stretches, or focus it and press ← / → |
| Remove a change | Click its stretch, then the bin beside the strip |
| Search the Browser | <kbd>/</kbd> |
| Close a side panel | × in its header, or Esc when it covers the Studio |
| Resize a side panel | Drag its inner edge |
| Reset a fader | Double-click it |
| Mute, solo or reset a track | Right-click its header or its mixer strip |
| Switch a device, save a preset or show its code | Right-click it in the rack |

On a narrow screen the side panels open one at a time over the Studio. Tap outside a panel to close it.

## Mix

The **Mixer** has the master on the left, always in view, and a strip with a tall volume fader for each track. The mark beside a fader is 0 dB. Every strip control writes a Strudel call, so it is one undo step and the Strudel REPL plays it the same way.

- **Bus** writes `.orbit()`. Tracks on one bus share its echo and space. The menu lists the tracks already on each bus.
- **Pan** and **Volume** write `.pan()` and `.gain()`. **Space** and **Echo** send the track to its bus reverb and echo with `.room()` and `.delay()`, the same calls Aura makes.
- **M** and **S** change only what this tab plays. A muted track still ducks with Pump.

A bus has one echo and one space, and its latest note sets them for every track on it. When tracks on a bus ask for different ones, their strips say what differs: **Echo times**, **Echo repeats** or **Space sizes**. Give them the same value in Aura or move one to another bus.

![Mixer with a strip per track and the master, after Pump on Pulse Drum](docs/assets/studio-mix.png)

**Pump** ducks another bus each time its track plays, like a sidechain compressor.

1. Select **Pulse Drum**, choose **Pump** under **Devices** and press its power button.
2. **Target** names the tracks Pump lowers, here **Sub Bass**. The track gains `.duckorbit(1).duckdepth(0.8).duckonset(0.005).duckattack(0.25)`.
3. Turn **Depth** for how far the target dips, **Dip** for how fast it falls and **Recover** for how long it takes to come back.

A Pump preset changes the dip and keeps the target. A target with no track on it reads **Empty bus**.

The **Master** strip shows the output level and adds **Gain**, a three-band EQ and a **Limiter** that holds peaks under −0.3 dBFS. **Low** shelves at 120 Hz, **Mid** peaks at 1 kHz and **High** shelves at 8 kHz, each by up to ±12 dB. Double-click a master fader to return it to 0 dB. The master is not part of the source, because SuperDough has no EQ or master chain. Crust keeps it with the project in this browser, outside undo, and the `.strudel` file plays without it.

### See what a project costs

The percentage in the footer is the **Audio load**: how much of its time the browser's audio thread spends on the sound. It turns orange from 75%, and red when the sound breaks up. Click it for the details.

- **Voices** counts the notes that sound at once. Past 48, a new note cuts the oldest one.
- **Dropouts** counts how often the sound broke up since you pressed Play.
- **Heaviest tracks** estimates the part of each track and names what takes the most in it, such as reverb or unison. Click a track to select it. A muted track takes nothing.

A reverb takes as much as dozens of plain notes. Tracks with the same **Size** in Aura share one while they play, on any bus, so matching sizes lowers the load without changing the sound. A track that Pump lowers keeps its own. Some sound cards give the browser no way to measure the load, and then the footer counts voices.

## Sampled instruments

**Sampled** in the Browser and the **+** menu adds recorded instruments: **Grand Piano**, **Marimba**, **Vibraphone**, **Kalimba**, **Bass Drum**, **Snare Drum**, **Hi-hat** and **Clap**. **Sound** in the Inspector and Nova's oscillator menu list more, such as harp, tenor sax and cowbell. The track gains `.s("piano")` or `.s("bassdrum1")`, the names the Strudel REPL loads by default, so the `.strudel` file plays there as it is.

The recordings are not part of Crust. They load from `strudel.b-cdn.net`, the server the Strudel REPL uses, and only after you allow it. Crust asks before the first request, when a track gets a sampled sound or when you press **Play**, **Load sounds** or **Export**. The question lists where the recordings come from. Until you allow it, its track stays silent and a note says so. Once you allow it, a project's recordings load as soon as it opens or changes, and **Play** does not wait for them. Only the recordings your notes use load, as in the Strudel REPL, so a piano part needs a few files rather than one per key. **Load sampled instruments** under **Settings → Sounds** changes your choice for this browser. Crust sends no cookies and no referrer with these requests, and the server sees your IP address.

A drum plays its recording as is on `c2`, where a new step on a drum track starts. Other notes play it higher or lower. Nova's filter envelope, pitch envelope and filter LFO shape samples too. An export loads the recordings first and fails with a message when they cannot load.

| Pack | Sounds | Licence |
| --- | --- | --- |
| [Versilian Community Sample Library](https://github.com/sgossner/VCSL) | Marimba, vibraphone, glockenspiel, kalimba, harp, tenor sax, pipe organ, harmonica, tubular bells, alto recorder and ten drums | CC0 1.0 |
| [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm | Grand piano | CC BY 3.0 |

## Your own samples

Drop a WAV, FLAC, MP3 or Ogg file on the page, or choose **Add MIDI or a sample…** in the gear menu, to add it as a new track. Dropped on a track, or chosen with **Play a sample on this track…** in the Inspector, it becomes that track's sound and the notes stay. Before anything changes, Crust shows the file's length and asks for a name and how it plays:

- **As recorded, on c2** plays the file at its own pitch on `c2`, like a drum.
- **In tune, from a base note** treats the file as that note, so other notes play it higher or lower. The base note becomes `.speed()`, which plays the same in the Strudel REPL.

A new track starts with one note at the start of the bar shown on the keys.

The name goes into `.s("vox")`. It uses lowercase letters, digits and `_`, and cannot be a sound Crust or the REPL already has, such as `bd` or `piano`. For a track with its own sample, the Inspector edits the name on every track that uses it, the base note, **Start** and **End** as `.begin()` and `.end()`, and how long it plays. **From Start to End** plays the whole slice on every note, which suits drums and recorded phrases. **While the note lasts** adds a release, so the note's length decides where the sound stops and **End** no longer applies. Each change is one undo step, and undo keeps the sound playing even after a rename.

The files stay in this browser with the project and are never uploaded. A file can be up to 30 MB and 90 seconds long, and a project keeps up to 32 samples and 5 minutes of sound. **Export .strudel** saves only the text. **Export with samples (.zip)** saves the project with a `samples` folder, one subfolder per name. The Strudel REPL names a sound after the folder it imports it from, so after unzipping you can pick that `samples` folder in the REPL's sounds tab. Opening a project in another browser leaves its sample tracks silent, with a note, until you load each file with **Load its file…** in the Inspector.

| Action | Pointer | Keyboard |
| --- | --- | --- |
| Add a sample as a track | Drop an audio file on the page | Gear menu → **Add MIDI or a sample…** |
| Play a sample on a track | Drop an audio file on its row or clips | Inspector → **Play a sample on this track…** |

## Play live

Open **Live** in the footer, which is **MIDI and keys** in the [settings](#settings), to play the selected track from a MIDI keyboard or the computer keys. Notes go through the track's sound, devices, orbit and the master, as in playback, also while the transport is stopped. Playing writes nothing to the project.

- **Connect MIDI devices** asks the browser for access and then listens to every input and channel. With more than one device plugged in, **Play from** chooses one input, and this browser remembers it. A chosen device that comes back on another port is found again by its name. Crust asks without system exclusive messages and never sends a device anything. Velocity sets how hard each note plays, the sustain pedal holds notes, and All notes off silences them. Once the browser allows it, Crust connects again on the next visit.
- **Computer keys** play a piano on two rows: A S D F G H J K L ; ' are the white keys and W E T Y U O P the black ones, by position on any layout. A starts at `c4`, or `c2` on a drum track. Z and X change the octave and C and V the velocity. The keys rest while you type in a field, use Code or open a menu or dialog.
- **A program change** chooses that preset of the device on show for the selected track, as stepping through presets does, and can be switched off.
- **Linked controls**: right-click a dial or fader, or focus it and press Shift F10, choose **Link to MIDI control…**, then move a knob or fader on your device. A mixer strip's menu links each of its faders. Turning it previews the control and writes one undo step once the knob rests. A link belongs to the project and to its track, and **MIDI and keys** lists and forgets links.

Safari has no Web MIDI, so on Safari only the computer keys play. Firefox asks to install a site permission the first time. Notes outside `c1` to `b7`, the range of the step grid, stay silent. A sample without a release plays to its end, as it does in the arrangement, and a held note fades after 30 seconds. Knobs and program changes rest while Code or a dialog is open.

| Action | Pointer | Keyboard |
| --- | --- | --- |
| Open Play live | **Live** in the footer | Tab to **Live** and press Enter |
| Play notes / octave / velocity | A MIDI keyboard | A to ’ and W to P / Z, X / C, V once the computer keys are on |
| Link a dial or fader to a MIDI control | Right-click it, choose **Link to MIDI control…**, then move the knob | Shift + F10 on it, choose the same item, then move the knob. Esc cancels |

## Record notes

Press **Rec** in the transport, F9 or R, to record the selected track. A bar of clicks counts in, then the project plays from the cue, and every note you play on a MIDI keyboard or the computer keys is kept with its length and velocity. Notes that start on one step form a chord of up to four. The notes show in red on the clip, the step keys and the piano roll as you play them, on the steps where they will be written. A chord that a new note joins turns red as a whole. Press **Rec** again, Space or Stop to end the take: Crust writes it to the track's step grid as one undo step, each note on its nearest step, and says what it had to change. Escape during the count-in stops without recording.

With **Loop** on, a take goes round the project, or round [the bars you chose](#loop-over-a-few-bars), until you stop it. A take over chosen bars starts at the first of them unless the cue is already inside, so while you leave the loop alone, the others stay as they are. **Settings → Recording** chooses what happens to notes already there:

- **Replace what the playhead passes** clears each step as the playhead gets to it and keeps the take's notes there. The track's old notes stay silent while you record. Going round again, the last pass over a step wins, so you hear only what you play now.
- **Overdub** keeps every note and adds the take. A note on a step that already has one joins it as a chord, and a note ends where the next one starts. On every later pass you hear what the earlier ones added, on the steps where it will be written, so you can build a part up layer by layer. A key you still hold joins in after you let it go.

The click plays on every beat while recording, unless you switch it off under **Settings → Recording** and the metronome is off too. It is never part of the project or an export. A take needs a track on the step grid, Studio on show and no Code draft. Until it ends, the project and a download of it keep the notes as they were. Seeking, stopping, or opening Code or **Export audio or MIDI** ends it, and so does editing the notes of a track that shows one: Crust writes the take, then makes your edit, as two undo steps. Opening another project drops it.

| Action | Pointer | Keyboard |
| --- | --- | --- |
| Record notes / stop and write the take | **Rec** in the transport | R, or Space to stop |
| Stop during the count-in | **Rec** | Esc |

## Record audio

**Audio** in the footer records the microphone or an audio interface. The first time, the browser asks whether Crust may use it. Choose the input, watch its level, and set how many bars to record. The take starts at the bar the cue is in: a bar of clicks counts in, then the project plays and the input is recorded for that many bars at the project's tempo. It plays straight through them, whichever bars **Loop** covers. It becomes a sample, kept in this browser like [your own samples](#your-own-samples), on a new track that plays it once from the first step of that bar. Undo removes the track in one step.

Sound takes time to leave the speakers and come back through the input, so a take is cut that much earlier to line up with what you heard. Crust starts from the latency the browser reports. **Measure latency** plays a few clicks through your speakers and listens for them, which is more exact: measure with speakers, then record with wired headphones. You can also set the latency with the slider. Crust keeps the latency with the input it was measured or set for, and another input starts from what the browser reports. A measurement also holds only for the speakers it used: wireless headphones add a delay of their own, often a few hundred milliseconds, so raise the slider by that much when you listen through them. Crust never plays the input back, so wear headphones to hear the project while you record. The click plays only in the count-in, unless you switch it on for the whole take or the metronome is on. The microphone would record it through speakers.

**Rec**, R, Space or Stop end a take early, and Crust keeps what it recorded so far. Escape during the count-in stops without recording. A take needs Studio on show, no Code draft, a free track and room among the samples: up to 90 seconds, 30 MB as a 24-bit WAV, 32 samples and five minutes in all. If the tempo or the project length changed while recording, or the take could not be stored, Crust offers it as a WAV download instead.

The take sounds when playback passes the first step of its bar, so playback that starts later in the take leaves it silent until the next pass. A later tempo change does not stretch it, so at a faster tempo it runs on past its bars. Recording audio needs a secure page, such as the published site or a local server, and a browser with audio worklets and microphone access.

| Action | Pointer | Keyboard |
| --- | --- | --- |
| Open Record audio | **Audio** in the footer | — |
| Stop a take early | **Rec** in the transport | R, or Space |
| Stop during the count-in | **Rec** | Esc |

## Save and reopen projects

Crust autosaves in this browser on this site. The last project reopens paused, with the selected track, cue, device, view and master. If you left a draft in Code, you can review it before pressing **Apply**. Even an empty or invalid draft stays separate from the playable version.

![Project menu with local save status, import and export](docs/assets/studio-projects.png)

Open the gear menu next to the project name.

- **New project** starts with a single silent track. Open **Code** to edit it.
- **Open local project** lists this browser’s projects and marks those with a draft.
- **Rename project** updates the first title comment in the file. Apply or revert any draft first.
- **Import .strudel or MIDI** opens a file as a separate project. A `.strudel` file is UTF-8 text. Try a [Crust 03](docs/mockup/) export. If Studio cannot read the pattern, you can inspect the issue and keep the original file. **Open as draft** is available for text within the editor limit when you have no pending draft.
- A Standard MIDI File becomes a new project with its tempo. Each channel of each track becomes a track on the step grid, up to eight. Before it opens, Crust lists the tracks with their instruments and grids, how many notes play exactly as written, and what changed to fit: notes moved to the nearest step or cut at a bar line, chords of more than four notes, tempo changes, other meters, pitch bends and controllers. A program change picks the instrument, or the track name does when there is none, so a MIDI file exported from Crust comes back with the same sounds. Drums play on the Pulse Drum synth for now.
- **Add MIDI or a sample** adds to the open project. An audio file becomes a track, and [Your own samples](#your-own-samples) covers what that writes. A MIDI file's parts become new tracks, up to eight in all. The project keeps its tempo and length, and notes after its last bar are left out. The summary says what changed before anything is written, and one undo removes every added track.
- **Open the demo**, at the end of the project list, opens a fresh Glass Prelude and keeps earlier versions in the list.
- **Export with samples (.zip)** appears once the project has samples of its own.

You can also drop a file on the page. A `.strudel` or MIDI file dropped anywhere opens as a new project, and an audio file becomes a track. A MIDI file dropped on the Arranger or the Browser joins the open project, as **Add MIDI or a sample** does. Dropped on a track, it replaces that track's notes and keeps its sound, devices and volume. Crust asks first, shows which part of the file it took and lets you pick another, and undo brings the old notes back. **Replace notes from MIDI…** in the Inspector does the same for the selected track. A hint names what the drop will do before you let go. Apply or revert a Code draft before a file changes the open project.

**Session only** means changes are available in this tab until you leave. This can happen when browser storage is blocked, full or another tab has saved a newer revision. Use **Export .strudel** and **Export draft** to keep both versions. A private window forgets its projects and samples when you close it. Always export before clearing site data or moving to another browser, device or local server port. Undo history and monitor settings reset when you reopen a project.

## Install and work offline

After the first visit, the [published Studio](https://arkazzae.github.io/crust/) opens and plays without a connection, Code included. The browser keeps a copy of about 5 MB in the background. Sampled instruments still load from the network.

To open Crust in its own window, choose **Install Crust…** in the gear menu in Chrome or Edge. In Safari, use **Share → Add to Home Screen** on iPhone and iPad, or **File → Add to Dock** on a Mac. Chrome and Edge share projects between the app and the site. Safari gives the app its own storage, so export a project from the site and import it in the app.

When a new version is published, a bar under the header says **A new version of Crust is ready**. **Reload** switches to it. **Later** keeps the current version until every Crust tab and window is closed.

## Export audio and MIDI

Open the gear menu and choose **Export audio or MIDI…**.

1. Pick a **Format**: WAV, FLAC, MP3, Ogg Opus or MIDI. Opus appears when the browser can encode it.
2. Choose the **Tracks**: the full mix, the selected track, or stems, one file per track in a .zip.
3. Set the number of **Loops** of the project's bars and a **Tail** for releases, echoes and reverb. **Normalize** raises or lowers the loudest peak to −1 dBFS.
4. Press **Export**. Playback stops while Crust renders, and **Cancel** stops the render. Firefox and Safari take longer to render than Chrome.

The file holds the applied source with every track, as the Strudel REPL would play it. Mute, solo and the volume next to the meters stay out. **Apply the master** adds the mixer's master and names its settings. Turn it off to render exactly what the Strudel file plays. A flat master changes no sample either way. Stems always skip the master, so they add up to the mix as Strudel plays it. A stem or the selected track keeps the dips that Pump on other tracks gives it. MIDI writes one track per Crust track with the tempo, and follows the pattern over every loop. Each note's MIDI velocity comes from its gain times its velocity, as SuperDough plays it. Strudel’s reverb is generated from noise, so two renders of the same project can differ slightly.

## Crust 03 · Interactive mockup

[Download the offline HTML](https://github.com/Arkazzae/crust/releases/download/mockup-03/CRUST-03.html) · [Explore the mockup source](docs/mockup/) · [Mobile preview](docs/mockup/images/mobile.png)

Open the downloaded file in your browser and press **Play**. Select **Prism**, turn **Cutoff**, then switch to **Code** to see what changed in Strudel. The mockup runs offline without an account or installation.

[View the original mockup in Studio](docs/mockup/images/studio.png)

## Why Crust?

Someone had to put knobs on a pastry.

Strudel has layers. Crust is the crispy one you get your hands on. Turn the cutoff knob in Studio, peek under the crust in Code and you'll find the number you just changed in `.lpf(1200)`. You can make music without typing a line, or learn a little Strudel by turning things and looking underneath.

[How to tell if we got the recipe right](ARCHITECTURE.md#the-pastry-test)

## One project, two views

In **Studio**, pick a track, cue a clip, change its steps and turn its dials while the loop plays. In **Code**, follow the selected track to its source. Both views share the same playback position, track selection and applied revisions. Monaco keeps a separate typing history for the current draft.

When a pattern varies on each pass, the timeline shows what Strudel plays over a chosen range. The rule that produced those events stays in the source.

- [Design notes](ARCHITECTURE.md) cover the session, editor and playback boundaries.
- [Implementation plan](docs/implementation-plan.md) follows the first working control from Studio to Strudel and breaks the web app into milestones.
- [Contributing](CONTRIBUTING.md) explains how to check a change locally.
- [Security](SECURITY.md) explains how to report a vulnerability privately.

## License

The original files in this repository are [MIT licensed](LICENSE) © 2026 Arkazzae.

Crust is an independent project. Code uses Microsoft’s [Monaco Editor](https://github.com/microsoft/monaco-editor) under the MIT license. The web app and offline mockup include [Strudel and SuperDough](https://codeberg.org/uzu/strudel) © the Strudel contributors. Both combined builds are distributed under AGPL-3.0-or-later. Open **About Crust** in a production build for the corresponding source and notices. [Crust 03 has its own source archive](https://github.com/Arkazzae/crust/releases/download/mockup-03/CRUST-03-source.zip).

Glass Prelude adapts bars 1–8 of J. S. Bach’s Prelude in C major, BWV 846, from the [public-domain Bach-Gesellschaft edition edited by Franz Kroll in 1866](https://imslp.org/wiki/Special:ReverseLookup/2206). Playback uses local synthesis.
