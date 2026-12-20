# Crust 03 · Interactive mockup

[Download the standalone HTML](https://github.com/Arkazzae/crust/releases/download/mockup-03/CRUST-03.html) · [Download its source and notices](https://github.com/Arkazzae/crust/releases/download/mockup-03/CRUST-03-source.zip)

This design preview explores how far you can get in Strudel with a mouse, a keyboard and a row of sixteen keys. Open the HTML in a browser and press **Play**. Everything runs locally, including the Monaco editor, the synths and the effects.

![Glass Prelude in the Studio view](images/studio.png)

## Try it

1. Select **Prism** on **Glass Keys**. Drag **Cutoff** up or down. Hold Shift to make smaller changes. With the keyboard, Tab to Prism, press Enter, then Tab to Cutoff and use the arrow keys.
2. Switch to **Code**. Find the changed value in `.lpf()`, edit it and press **Apply**. Return to **Studio** to see the dial move.
3. Double-click a **Cloud Pad** clip to open the [piano roll](images/piano-roll.png). The sixteen keys below the timeline edit the selected bar. **Inspector** and **Browser** start closed.
4. Open [Project settings](images/settings.png) using the gear or project name. Start a blank project, restore the demo or import and export a `.strudel` file. The browser remembers the last applied project when local storage is available. Export a copy to keep it.

The [mobile layout](images/mobile.png) uses the same project. The preview shows eight bars and supports up to eight synth tracks. The editor accepts a limited subset of Strudel with note patterns, a single stack and literal controls. In **Code**, open **Browser** and choose **Supported syntax** for the details. Imported files are parsed without running arbitrary JavaScript. Mute, solo, master volume and loop only affect monitoring.

## Build from this directory

Use Node.js 22 or newer, npm and the `zip` command.

```sh
npm ci
npm test
npm run build
```

Open `dist/CRUST-03.html` directly. The build also writes `dist/CRUST-03-source.zip` and embeds it in the HTML. Click the Crust logo to open **About Crust** and download the archive offline.

## Credits

**Glass Prelude** adapts bars 1–8 of J. S. Bach’s Prelude in C major, BWV 846, from the [public-domain Bach-Gesellschaft edition, volume XIV, edited by Franz Kroll in 1866](https://imslp.org/wiki/Special:ReverseLookup/2206). The instrument and effect presets are settings defined in [music.js](music.js). Playback uses local synthesis without sample downloads.

Original Crust code and presets are [MIT licensed](LICENSE-MIT) © 2026 Arkazzae. The combined offline build includes [Strudel and SuperDough](https://codeberg.org/uzu/strudel) and is distributed under AGPL-3.0-or-later. The archive includes the pinned Strudel sources and license notices. Monaco Editor, Acorn, Phosphor Icons and esbuild use the MIT license. Archivo and IBM Plex Mono use the SIL Open Font License.
