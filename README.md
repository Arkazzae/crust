<p align="center">
  <img src="docs/assets/crust.svg" width="100%" alt="Crust">
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-ff874e?style=flat-square&labelColor=25272b" alt="MIT license"></a>
  <a href="https://github.com/Arkazzae/crust/actions/workflows/contributions.yml"><img src="https://github.com/Arkazzae/crust/actions/workflows/contributions.yml/badge.svg" alt="Contribution checks"></a>
</p>

# Crust

A browser music studio for people who want to work with patterns by ear, by hand or in code.

**Design stage.** This repository holds the design notes and contribution checks. There is no app to install yet.

## One project, two views

In **Studio**, pick a sound, place a clip on the timeline and turn a dial while the loop plays. In **Code**, follow the selected track to its source. Both views should keep the same playback position, selection and undo history.

The first design question is what happens when you change just one repeat. If a clip varies on each pass, editing the fourth bar should leave the rule for the other bars intact.

- [Design notes](ARCHITECTURE.md) cover the session, editor and playback boundaries.
- [Contributing](CONTRIBUTING.md) explains how to check a change locally.
- [Security](SECURITY.md) explains how to report a vulnerability privately.

## License

[MIT](LICENSE) © 2026 Arkazzae.

Crust is an independent project. [Strudel](https://strudel.cc/) is an inspiration for the pattern editor. This repository does not include its runtime or source code.
