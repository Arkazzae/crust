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

**Design stage.** This repository holds the design notes and contribution checks. There is no app to install yet.

## Why Crust?

Someone had to put knobs on a pastry.

Strudel has layers. Crust is the crispy one you get your hands on. Turn the cutoff knob in Studio, peek under the crust in Code and you'll find the number you just changed in `.lpf(1200)`. You can make music without typing a line, or learn a little Strudel by turning things and looking underneath.

[How to tell if we got the recipe right](ARCHITECTURE.md#the-pastry-test)

## One project, two views

In **Studio**, pick a sound, place a clip on the timeline and turn a dial while the loop plays. In **Code**, follow the selected track to its source. Both views should keep the same playback position, selection and undo history.

When a pattern varies on each pass, the timeline shows what Strudel plays over a chosen range. The rule that produced those events stays in the source.

- [Design notes](ARCHITECTURE.md) cover the session, editor and playback boundaries.
- [Contributing](CONTRIBUTING.md) explains how to check a change locally.
- [Security](SECURITY.md) explains how to report a vulnerability privately.

## License

The original files in this repository are [MIT licensed](LICENSE) © 2026 Arkazzae.

Crust is an independent project. Strudel is © the Strudel contributors and licensed under the [GNU AGPL](https://strudel.cc/technical-manual/project-start/). This repository does not bundle the runtime. Integrated distributions must respect Strudel’s license and provide the corresponding source.
