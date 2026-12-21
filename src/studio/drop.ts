import type { DropTarget } from '../storage/projects.ts'
import { isAudioFile } from '../project/samples.ts'
import { get } from './dom.ts'

interface Actions {
  /** The track whose row holds this element, and whether it is on the step grid. */
  trackAt(element: Element): { index: number, name: string, grid: boolean } | undefined
  drop(files: File[], target: DropTarget): void
}

// Only a drag that carries files is ours. Text and clips dragged inside the page keep their own handling.
const carriesFiles = (event: DragEvent) => !!event.dataTransfer && [...event.dataTransfer.types].includes('Files')
// While a drag hovers, the page sees only MIME types. A MIDI file can have an audio/ type too.
const carriesAudio = (event: DragEvent) => [...event.dataTransfer?.items ?? []]
  .some(item => item.kind === 'file' && /^audio\//.test(item.type) && !/midi/.test(item.type))

/**
 * Files dropped anywhere open as a new project. A MIDI file dropped on the Arranger or the Browser adds its parts as
 * tracks, and one dropped on a track replaces that track's notes. An audio file becomes a new track, or the sound of
 * the track it lands on. The page never navigates to a dropped file.
 */
export function mountDrop(actions: Actions) {
  const hint = get('drop-hint')
  let marked: Element[] = []
  let depth = 0
  let watchdog = 0

  function mark(elements: Element[]) {
    for (const element of marked) element.classList.remove('drop-target')
    marked = elements
    for (const element of marked) element.classList.add('drop-target')
  }

  // An audio file becomes a track wherever it lands, or the sound of any track it lands on.
  function targetOf(element: Element | null, audio: boolean): { target: DropTarget, text: string, marks: Element[] } {
    const open = audio
      ? { target: { kind: 'add' } as DropTarget, text: 'Drop an audio file to add it as a new track', marks: [] }
      : { target: { kind: 'open' } as DropTarget, text: 'Drop a .strudel or MIDI file to open it as a new project', marks: [] }
    if (!element || document.querySelector('dialog[open]')) return open
    const row = element.closest('.track, .lane')
    const track = row && actions.trackAt(row)
    if (track) {
      const id = (row as HTMLElement).dataset.trackId
      const marks = [...document.querySelectorAll(`.track[data-track-id="${id}"], .lane[data-track-id="${id}"]`)]
      if (audio) return { target: { kind: 'track', index: track.index }, text: `Drop an audio file to play it on ${track.name}`, marks }
      if (track.grid) return { target: { kind: 'track', index: track.index }, text: `Drop a MIDI file to replace the notes of ${track.name}`, marks }
    }
    const zone = element.closest('#arrangement, #browser')
    if (zone) {
      return { target: { kind: 'add' }, text: audio ? open.text : 'Drop a MIDI file to add its parts as new tracks', marks: [zone] }
    }
    return open
  }

  function hide() {
    clearTimeout(watchdog)
    depth = 0
    hint.hidden = true
    mark([])
  }

  window.addEventListener('dragenter', event => {
    if (!carriesFiles(event)) return
    event.preventDefault()
    depth++
  }, true)
  window.addEventListener('dragover', event => {
    if (!carriesFiles(event)) return
    event.preventDefault()
    const busy = !!document.querySelector('dialog[open]')
    event.dataTransfer!.dropEffect = busy ? 'none' : 'copy'
    const { text, marks } = targetOf(event.target as Element, carriesAudio(event))
    if (hint.textContent !== text) hint.textContent = text
    hint.hidden = busy
    mark(busy ? [] : marks)
    // Browsers repeat dragover while a drag stays over the page. When it stops, the drag has left or ended.
    clearTimeout(watchdog)
    watchdog = window.setTimeout(hide, 600)
  }, true)
  window.addEventListener('dragleave', event => {
    if (!carriesFiles(event)) return
    // The drag leaves the window when every element it entered has been left.
    if (--depth <= 0) hide()
  }, true)
  window.addEventListener('drop', event => {
    if (!carriesFiles(event)) return
    event.preventDefault()
    event.stopPropagation()
    const files = [...event.dataTransfer!.files]
    const { target } = targetOf(event.target as Element, files.length === 1 && isAudioFile(files[0]))
    const busy = !!document.querySelector('dialog[open]')
    hide()
    if (!busy) actions.drop(files, target)
  }, true)
  window.addEventListener('dragend', hide, true)
}
