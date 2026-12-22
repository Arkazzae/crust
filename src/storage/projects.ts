import { readMaster, type Master } from '../audio/master.ts'
import { score, type Score } from '../audio/score.ts'
import { identity, newId } from '../project/identity.ts'
import { limits, ticks } from '../project/read.ts'
import type { Session } from '../session/session.ts'
import { mountDisk } from '../studio/disk.ts'
import { button, create, get } from '../studio/dom.ts'
import { arrangeInto, arrangeMidi, arrangeTrack } from '../import/arrange.ts'
import { midiLimits, parseMidi } from '../import/midi.ts'
import { showAddition, showMidi, showReplacement } from '../studio/midi.ts'
import { blankProject, describe, download, readFile } from './files.ts'
import type { Library, LocalProject, State } from './library.ts'
import { isAudioFile, isMidiFile, type OwnSample } from '../project/samples.ts'
import type { Link } from '../live/links.ts'
import type { SampleTarget } from '../studio/samples.ts'

/** Where a file was dropped: anywhere, onto the Arranger or Browser, or onto one track. */
export type DropTarget = { kind: 'open' } | { kind: 'add' } | { kind: 'track', index: number }

const isText = (file: File) => /\.(strudel|txt)$/i.test(file.name)

interface Actions {
  closeMenu(): void
  activate(device: string, code: boolean, master: Master, links: unknown): void
  view(): { device: string, code: boolean, master: Master, links: Link[] }
  refreshCode(): void
  openDraft(): void
  samples: {
    /** The project that just opened keeps these samples. */
    open(records: unknown): Promise<void>
    list(): OwnSample[]
    receive(file: File, target: SampleTarget): Promise<void>
  }
}

let disk: ReturnType<typeof mountDisk> | undefined

export function reportStorage(state: State, content = false) {
  const label = get('save-state')
  const mark = get('save-disk')
  disk ??= mountDisk(mark)
  // Moving the cue is saved too, but only a change to the project turns the disk.
  if (content) disk.save()
  else if (state !== 'Saving…') disk.done()
  if (label.textContent === state) return
  const temporary = state === 'Session only'
  label.textContent = mark.title = state
  label.dataset.state = mark.dataset.state = temporary ? 'temporary' : 'saved'
  get('session-note').hidden = !temporary
  if (temporary) get('library-hint').textContent = 'Available in this tab. Export your work before closing it.'
}

function restore(record: LocalProject) {
  const ids = record.ids.map(identity)
  const keys = ids.flatMap(item => [item.id, ...item.clips])
  // The score checks that every track has a clip ID for each bar.
  if (keys.some(key => typeof key !== 'string')
    || new Set(keys).size !== keys.length || !Number.isInteger(record.step) || record.step < 0 || record.step >= ticks
    || (record.draft !== undefined && typeof record.draft !== 'string')) throw new Error('Invalid local project data.')
  return score(record.source, undefined, ids)
}

export function mountProjects(session: Session, library: Library, demo: string, actions: Actions) {
  const { preferences, projects } = library
  const rename = get<HTMLButtonElement>('rename')
  const picker = get<HTMLInputElement>('file')
  const list = get<HTMLDialogElement>('library')
  const problem = get<HTMLDialogElement>('problem')
  let active = newId()
  let switching = false
  let request = 0

  function save(content = false) {
    if (switching) return
    const modified = content ? Date.now() : projects.get(active)?.modified ?? Date.now()
    rename.disabled = session.dirty
    rename.title = session.dirty ? 'Apply or revert the Code draft to rename this project.' : ''
    void library.save({
      ...session.snapshot(), ...actions.view(), samples: actions.samples.list(), id: active, title: session.project.title,
      modified,
    })
  }

  function activate(next: Score, saved?: LocalProject, name?: string) {
    request++
    switching = true
    try {
      active = saved?.id ?? newId()
      session.open(next, saved, name)
      actions.activate(saved?.device ?? 'Prism', saved?.code ?? false, readMaster(saved?.master), saved?.links)
      // The Studio and its mix know the new tracks by now, since the sound is built again for them right away.
      void actions.samples.open(saved?.samples)
    } finally {
      switching = false
    }
    save()
  }

  function showError(error: unknown, title: string, text?: string, file?: File) {
    const source = get<HTMLTextAreaElement>('problem-source')
    const edit = get<HTMLButtonElement>('edit-file')
    const copy = get<HTMLButtonElement>('export-file')
    get('problem-message').textContent = describe(error, text) + ' Your applied project is unchanged.'
    source.hidden = text === undefined
    source.value = text ?? ''
    copy.hidden = !file && text === undefined
    copy.onclick = () => download(title, file ?? source.value)
    edit.hidden = session.dirty || text === undefined || text.length > limits.source
    edit.onclick = () => {
      if (session.dirty || text === undefined) return
      problem.close()
      session.setDraft(text)
      actions.openDraft()
    }
    problem.onclose = () => {
      source.value = ''
      copy.onclick = edit.onclick = null
    }
    problem.showModal()
  }

  function reopen(record: LocalProject) {
    let candidate
    try {
      candidate = restore(record)
    } catch (error) {
      showError(error, record.title, record.draft ?? record.source)
      return false
    }
    activate(candidate, record)
    return true
  }

  get('new').onclick = () => {
    actions.closeMenu()
    const taken = new Set([...projects.values()].map(item => item.title))
    let name = 'Untitled'
    for (let i = 2; taken.has(name); i++) name = 'Untitled ' + i
    activate(score(blankProject(name)))
  }
  get('restore').onclick = () => {
    list.close()
    activate(score(demo))
  }
  get('open').onclick = () => {
    actions.closeMenu()
    const rows = [...projects.values()].sort((a, b) => b.modified - a.modified).map(record => {
      const current = record.id === active
      const row = button('', 'Open ' + record.title, () => {
        list.close()
        reopen(record)
      })
      row.disabled = current
      if (current) row.setAttribute('aria-current', 'true')
      const details = [current && 'Current', record.draft !== undefined && 'Draft'].filter(Boolean).join(' · ')
      row.append(create('span', '', record.title), create('b', '', details),
        create('small', '', new Date(record.modified).toLocaleString()))
      return row
    })
    get('project-list').replaceChildren(...rows)
    list.showModal()
  }

  // Both items do what a drop of the same file would: anywhere on the page, or onto the Arranger.
  get('import').onclick = () => {
    actions.closeMenu()
    picker.click()
  }
  picker.onchange = () => {
    const file = picker.files?.[0]
    picker.value = ''
    // A text file opens whatever its name ends with.
    if (file) isMidiFile(file) ? void openMidi(file, { kind: 'open' }) : void openText(file)
  }
  const addition = get<HTMLInputElement>('addition')
  get('add-file').onclick = () => {
    actions.closeMenu()
    addition.click()
  }
  addition.onchange = () => {
    const file = addition.files?.[0]
    addition.value = ''
    if (file) drop([file], { kind: 'add' })
  }
  async function openText(file: File) {
    const current = ++request
    const title = file.name.replace(/\.(strudel|txt)$/i, '').trim().slice(0, 80) || 'Untitled'
    let text
    let candidate
    try {
      text = await readFile(file)
      if (current !== request) return
      candidate = score(text)
    } catch (error) {
      if (current === request) showError(error, title, text, file)
      return
    }
    activate(candidate, undefined, title)
  }

  // The Inspector gives a track the notes of a MIDI file. The track is remembered by its ID, since tracks can move while
  // the picker is open.
  const midi = get<HTMLInputElement>('midi-file')
  let midiTrack = ''
  function chooseMidi(index: number) {
    midiTrack = session.project.tracks[index]?.id ?? ''
    midi.click()
  }
  midi.onchange = () => {
    const file = midi.files?.[0]
    midi.value = ''
    const index = session.project.tracks.findIndex(track => track.id === midiTrack)
    if (file && index >= 0) void openMidi(file, { kind: 'track', index })
  }

  // A MIDI file changes something only after the user has seen what the step grid does to it. Its bytes are never offered
  // as a .strudel file. The same file opens as a new project, joins this one as new tracks, or gives one track its notes.
  async function openMidi(file: File, target: DropTarget) {
    const current = ++request
    const title = file.name.replace(/\.midi?$/i, '').trim().slice(0, 80) || 'Untitled'
    let parsed
    try {
      if (file.size > midiLimits.bytes) throw new RangeError('Choose a MIDI file up to 1 MB.')
      if (target.kind !== 'open' && session.dirty) throw new Error('Apply or revert the Code draft first.')
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (current !== request) return
      parsed = parseMidi(bytes)
      if (target.kind === 'open') {
        const plan = arrangeMidi(parsed, title)
        showMidi(plan, () => {
          if (current === request) activate(plan.project, undefined, plan.title)
        })
      } else if (target.kind === 'add') {
        const { indent, eol } = session.layout()
        const plan = arrangeInto(parsed, session.project, title, indent, eol)
        const before = session.project.source
        showAddition(plan, () => {
          if (current !== request || session.project.source !== before) return
          attempt(() => session.appendTracks(plan.tracks), title)
        })
      } else {
        const track = session.project.tracks[target.index]
        const before = session.project.source
        const midiFile = parsed
        const show = (part?: number) => {
          const plan = arrangeTrack(midiFile, session.project, target.index, title, part)
          showReplacement(plan, { name: track.name, sound: track.synth }, show, () => {
            if (current !== request || session.project.source !== before) return
            attempt(() => session.replaceNotes(target.index, plan.bars), title)
          })
        }
        show()
      }
    } catch (error) {
      if (current === request) showError(error, title)
    }
  }

  // A change the dialog confirmed can still fail its checks. Then nothing is written and the reason shows.
  function attempt(change: () => void, title: string) {
    try {
      change()
    } catch (error) {
      showError(error, title)
    }
  }

  /**
   * Files dropped on the page. One file at a time: a .strudel file opens, a MIDI file goes where it was dropped, and
   * an audio file becomes a new track, or the sound of the track it was dropped on.
   */
  function drop(files: readonly File[], target: DropTarget) {
    const file = files[0]
    if (!file) return
    const title = file.name.trim().slice(0, 80) || 'Untitled'
    if (files.length > 1) return showError(new RangeError('Drop one file at a time.'), title)
    if (isMidiFile(file)) return void openMidi(file, target)
    if (isAudioFile(file)) return void actions.samples.receive(file, target.kind === 'track' ? target : { kind: 'add' })
    if (isText(file)) return void openText(file)
    showError(new RangeError('Crust opens .strudel, MIDI and audio files. Drop one of those.'), title)
  }

  const dialog = get<HTMLDialogElement>('rename-dialog')
  const input = get<HTMLInputElement>('project-name')
  const warning = get('name-error')
  rename.onclick = () => {
    actions.closeMenu()
    input.value = session.project.title
    warning.hidden = true
    dialog.showModal()
    input.select()
  }
  get('cancel-rename').onclick = () => dialog.close()
  get('rename-form').onsubmit = event => {
    event.preventDefault()
    try {
      session.rename(input.value)
      actions.refreshCode()
      dialog.close()
    } catch (error) {
      warning.textContent = describe(error)
      warning.hidden = false
      input.focus()
    }
  }

  const last = projects.get(preferences.active)
  if (!last || !reopen(last)) save()
  return { save, drop, chooseMidi }
}
