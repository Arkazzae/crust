<p align="center">
  <a href="https://arkazzae.github.io/crust/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
      <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.png">
      <img src="docs/assets/banner-light.png" width="100%" alt="Crust">
    </picture>
  </a>
</p>

<h1 align="center">Someone had to put knobs on a pastry.</h1>

<p align="center">
  Crust is a music studio for <a href="https://strudel.cc/">Strudel</a>, the live coding language.<br>
  Knobs on the outside, pure Strudel on the inside.
</p>

<p align="center">
  <a href="https://arkazzae.github.io/crust/"><b>Open the Studio</b></a>
  &nbsp;·&nbsp;
  <a href="docs/manual.md">Manual</a>
  &nbsp;·&nbsp;
  <a href="ARCHITECTURE.md">How it works</a>
</p>

![Crust Studio with five tracks, step keys and the Prism filter](docs/assets/studio-tabs.png)

Open it, press **Play**, and Bach's Prelude in C major starts up on five tracks. Now drag **Cutoff** down. The sound gets darker, and in the code one number changes:

```diff
  // Glass Keys
  note("<[c4 e4 g4 c5 e5 g4 c5 e5 …] …>").s("triangle")
    .delay(0.29).delaytime(0.37).room(0.49)
-   .lpf(3400).lpq(2.2).hpf(90)
+   .lpf(1200).lpq(2.2).hpf(90)
```

It works the other way too. Type a new number in **Code**, press Ctrl+Enter, and the knob is there when you get back. The music never stops.

You can finish a track without typing a line, or pick up some Strudel by turning things and looking underneath.

## What's under the crust

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/studio-arrange.png" alt="Arrangement, step keys and piano roll">
      <h3>Write the notes</h3>
      <p>Tap in a beat on the step keys, or open a piano roll that works like FL Studio's. Chords, velocity, eight tracks, up to 32 bars.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/studio-sound.png" alt="Inspector, devices and the sound browser">
      <h3>Find the sound</h3>
      <p>Nova is the synth. Nine effects follow it, from echo and filters to a sidechain pump. Flip through the presets while the loop plays.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/studio-changes.png" alt="Aura with a different preset in bars 5 and 6">
      <h3>Save something for the chorus</h3>
      <p>Move to a wide hall in bar 5 and go dry in bar 7. The echo becomes <code>.delay("&lt;0.29@4 0.13@2 0@2&gt;")</code>, in Strudel's own notation.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/studio-mix.png" alt="Mixer with a strip per track and the master">
      <h3>Mix it</h3>
      <p>A proper fader for every track, with pan, echo and reverb sends and shared buses. The master has a three-band EQ and a limiter.</p>
    </td>
  </tr>
</table>

There is more in the drawer:

- Play and record from a MIDI keyboard, or from the one you type on.
- Drop in a sample, record a microphone, import a MIDI file or load a sampled grand piano.
- Export WAV, FLAC, MP3, Ogg Opus, separate stems, MIDI or the plain-text `.strudel` file.
- Skip the sign-up. Projects and samples stay in your browser, and after the first visit Crust opens offline.

## The pastry test

Can you peel off Crust and still play the Strudel?

Every instrument and effect in Crust has to pass. Export the source, open it in the Strudel REPL with the same sounds, and the notes, synths and effects play without Crust. The master EQ and limiter are the exception: Strudel has nothing like them, so they stay in the Studio and in your audio exports.

In return, Crust is picky about what it reads. A project is a `stack` of up to eight `note(…).s(…)` tracks with plain values, and arbitrary JavaScript is never run. Patterns too clever for the step grid still play, and you edit them in Code. The [manual](docs/manual.md#edit-the-same-project-in-code) has the details, and the [design notes](ARCHITECTURE.md#the-pastry-test) have the full test.

## Bake it yourself

You need Node.js 24 or newer.

```sh
git clone https://github.com/Arkazzae/crust.git
cd crust
npm ci
npm run dev
```

Crust runs in current Chrome, Edge, Firefox and Safari. Safari has no Web MIDI, so there you play on the computer keys.

[Contributing](CONTRIBUTING.md) explains the tests and commit style. Please report security issues [privately](SECURITY.md). The [mockup](docs/mockup/) Crust grew out of still runs from a single HTML file.

## License

Crust's own files are [MIT](LICENSE) © 2026 Arkazzae. It is an independent project, built on [Strudel and SuperDough](https://codeberg.org/uzu/strudel) © the Strudel contributors and Microsoft's [Monaco Editor](https://github.com/microsoft/monaco-editor) (MIT).

The web app and the offline mockup include Strudel, so both combined builds are distributed under AGPL-3.0-or-later. **About Crust** in a production build links the corresponding source and notices. The mockup has [its own source archive](https://github.com/Arkazzae/crust/releases/download/mockup-03/CRUST-03-source.zip).

The demo, Glass Prelude, adapts bars 1–8 of J. S. Bach's Prelude in C major, BWV 846, from the [public-domain Bach-Gesellschaft edition edited by Franz Kroll in 1866](https://imslp.org/wiki/Special:ReverseLookup/2206). Sampled instruments are credited in the [manual](docs/manual.md#sampled-instruments).
