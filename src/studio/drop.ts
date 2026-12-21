import type { DropTarget } from '../storage/projects.ts'
import { get } from './dom.ts'

interface Actions {
  /** The index of the track whose row holds this element, if it is on the step grid. */
  trackAt(element: Element): { index: number, name: string, grid: boolean } | undefined
  drop(files: File[], target: DropTarget): void
}

// Only a drag that carries files is ours. Text and clips dragged inside the page keep their own handling.
const carriesFiles = (event: DragEvent) => !!event.dataTransfer && [...event.dataTransfer.types].includes('Files')

/**
 * Files dropped anywhere open as a new project. A MIDI file dropped on the Arranger or the Browser adds its parts as
 * tracks, and one dropped on a track replaces that track's notes. The page never navigates to a dropped file.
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

  function targetOf(element: Element | null): { target: DropTarget, text: string, marks: Element[] } {
    const open = { target: { kind: 'open' } as DropTarget, text: 'Drop a .strudel or MIDI file to open it as a new project', marks: [] }
    if (!element || document.querySelector('dialog[open]')) return open
    const row = element.closest('.track, .lane')
    const track = row && actions.trackAt(row)
    if (track) {
      const id = (row as HTMLElement).dataset.trackId
      const marks = [...document.querySelectorAll(`.track[data-track-id="${id}"], .lane[data-track-id="${id}"]`)]
      if (track.grid) return { target: { kind: 'track', index: track.index }, text: `Drop a MIDI file to replace the notes of ${track.name}`, marks }
    }
    const zone = element.closest('#arrangement, #browser')
    if (zone) return { target: { kind: 'add' }, text: 'Drop a MIDI file to add its parts as new tracks', marks: [zone] }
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
    const { text, marks } = targetOf(event.target as Element)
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
    const { target } = targetOf(event.target as Element)
    const busy = !!document.querySelector('dialog[open]')
    hide()
    if (!busy) actions.drop([...event.dataTransfer!.files], target)
  }, true)
  window.addEventListener('dragend', hide, true)
}
