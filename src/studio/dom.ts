import code from '@phosphor-icons/core/assets/regular/code.svg?raw'
import file from '@phosphor-icons/core/assets/regular/file-code.svg?raw'
import undo from '@phosphor-icons/core/assets/regular/arrow-counter-clockwise.svg?raw'
import redo from '@phosphor-icons/core/assets/regular/arrow-clockwise.svg?raw'
import add from '@phosphor-icons/core/assets/regular/file-plus.svg?raw'
import open from '@phosphor-icons/core/assets/regular/folder-open.svg?raw'
import rename from '@phosphor-icons/core/assets/regular/pencil-simple.svg?raw'
import upload from '@phosphor-icons/core/assets/regular/upload-simple.svg?raw'
import download from '@phosphor-icons/core/assets/regular/download-simple.svg?raw'
import gear from '@phosphor-icons/core/assets/regular/gear.svg?raw'
import down from '@phosphor-icons/core/assets/regular/caret-down.svg?raw'
import left from '@phosphor-icons/core/assets/regular/caret-left.svg?raw'
import right from '@phosphor-icons/core/assets/regular/caret-right.svg?raw'
import play from '@phosphor-icons/core/assets/fill/play-fill.svg?raw'
import pause from '@phosphor-icons/core/assets/fill/pause-fill.svg?raw'
import stop from '@phosphor-icons/core/assets/fill/stop-fill.svg?raw'
import repeat from '@phosphor-icons/core/assets/regular/repeat.svg?raw'
import sound from '@phosphor-icons/core/assets/regular/speaker-high.svg?raw'
import muted from '@phosphor-icons/core/assets/regular/speaker-slash.svg?raw'
import rows from '@phosphor-icons/core/assets/regular/rows.svg?raw'
import sliders from '@phosphor-icons/core/assets/regular/sliders-horizontal.svg?raw'
import keys from '@phosphor-icons/core/assets/regular/piano-keys.svg?raw'
import help from '@phosphor-icons/core/assets/regular/question.svg?raw'
import close from '@phosphor-icons/core/assets/regular/x.svg?raw'
import copy from '@phosphor-icons/core/assets/regular/copy.svg?raw'
import paste from '@phosphor-icons/core/assets/regular/clipboard-text.svg?raw'
import trash from '@phosphor-icons/core/assets/regular/trash.svg?raw'
import follow from '@phosphor-icons/core/assets/regular/arrow-line-right.svg?raw'
import minus from '@phosphor-icons/core/assets/regular/minus.svg?raw'
import plus from '@phosphor-icons/core/assets/regular/plus.svg?raw'
import roll from '@phosphor-icons/core/assets/regular/chart-bar-horizontal.svg?raw'
import power from '@phosphor-icons/core/assets/regular/power.svg?raw'
import faders from '@phosphor-icons/core/assets/regular/faders.svg?raw'
import sidebar from '@phosphor-icons/core/assets/regular/sidebar-simple.svg?raw'
import out from '@phosphor-icons/core/assets/regular/arrow-up-right.svg?raw'
import sine from '@phosphor-icons/core/assets/regular/wave-sine.svg?raw'
import record from '@phosphor-icons/core/assets/regular/vinyl-record.svg?raw'
import waveform from '@phosphor-icons/core/assets/regular/waveform.svg?raw'
import guitar from '@phosphor-icons/core/assets/regular/guitar.svg?raw'
import sawtooth from '@phosphor-icons/core/assets/regular/wave-sawtooth.svg?raw'
import search from '@phosphor-icons/core/assets/regular/magnifying-glass.svg?raw'
import check from '@phosphor-icons/core/assets/regular/check.svg?raw'
import app from '@phosphor-icons/core/assets/regular/app-window.svg?raw'
import keyboard from '@phosphor-icons/core/assets/regular/keyboard.svg?raw'
import rec from '@phosphor-icons/core/assets/fill/record-fill.svg?raw'
import metronome from '@phosphor-icons/core/assets/regular/metronome.svg?raw'
import mic from '@phosphor-icons/core/assets/regular/microphone.svg?raw'
import enlarge from '@phosphor-icons/core/assets/regular/arrows-out-simple.svg?raw'
import snow from '@phosphor-icons/core/assets/regular/snowflake.svg?raw'
import shrink from '@phosphor-icons/core/assets/regular/arrows-in-simple.svg?raw'

const icons = {
  add, open, rename, upload, code, file, undo, redo, download, gear, down, left, right, play, pause, stop, repeat,
  sound, muted, rows, sliders, keys, help, close, copy, paste, trash, follow, minus, plus, roll, power, out, faders, sidebar,
  sine, record, waveform, guitar, sawtooth, search, check, app, keyboard, rec, mic, metronome, enlarge, shrink, snow,
}

export function initIcons() {
  for (const element of document.querySelectorAll<HTMLElement>('[data-icon]')) {
    element.setAttribute('aria-hidden', 'true')
    element.innerHTML = icons[element.dataset.icon as keyof typeof icons]
  }
}

export type Icon = keyof typeof icons

export function icon(name: Icon) {
  const element = document.createElement('i')
  element.dataset.icon = name
  element.setAttribute('aria-hidden', 'true')
  element.innerHTML = icons[name]
  return element
}

export function get<T extends HTMLElement = HTMLElement>(id: string) {
  const element = document.getElementById(id)
  if (!element) throw new Error(`Missing #${id}`)
  return element as T
}

// Closing a dialog leaves focus on its hidden field until the page draws again, so a quick key still arrives there.
export function keyTarget(event: KeyboardEvent) {
  const { target } = event
  return target instanceof Element && target.closest('dialog:not([open])') ? document.body : target
}

export function create<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const element = document.createElement(tag)
  element.className = className
  element.textContent = text
  return element
}

export function button(text: string, label: string, action: () => void) {
  const element = create('button', '', text)
  element.setAttribute('aria-label', label)
  element.title = label
  element.onclick = action
  return element
}

export const pad = (n: number) => String(n).padStart(2, '0')
export const pressed = (element: HTMLElement, on: boolean) => element.setAttribute('aria-pressed', String(on))
