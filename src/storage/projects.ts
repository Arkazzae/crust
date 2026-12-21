import { readMaster, type Master } from '../audio/master.ts'
import { score, type Score } from '../audio/score.ts'
import { identity, newId } from '../project/identity.ts'
import { limits, ticks } from '../project/read.ts'
import type { Session } from '../session/session.ts'
import { button, create, get } from '../studio/dom.ts'
import { arrangeMidi } from '../import/arrange.ts'
import { midiLimits, parseMidi } from '../import/midi.ts'
import { showMidi } from '../studio/midi.ts'
import { blankProject, describe, download, readFile } from './files.ts'
import type { Library, LocalProject, State } from './library.ts'

interface Actions {
  closeMenu(): void
  activate(device: string, code: boolean, master: Master): void
  view(): { device: string, code: boolean, master: Master }
  refreshCode(): void
  openDraft(): void
}

export function reportStorage(state: State) {
  const label = get('save-state')
  if (label.textContent === state) return
  const temporary = state === 'Session only'
  label.textContent = state
  label.dataset.state = temporary ? 'temporary' : state === 'Saving…' ? 'busy' : 'saved'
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
      ...session.snapshot(), ...actions.view(), id: active, title: session.project.title, modified,
    })
  }

  function activate(next: Score, saved?: LocalProject, name?: string) {
    request++
    switching = true
    try {
      active = saved?.id ?? newId()
      session.open(next, saved, name)
      actions.activate(saved?.device ?? 'Prism', saved?.code ?? false, readMaster(saved?.master))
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
    actions.closeMenu()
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

  get('import').onclick = () => {
    actions.closeMenu()
    picker.click()
  }
  picker.onchange = async () => {
    const file = picker.files?.[0]
    picker.value = ''
    if (!file) return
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

  // A MIDI file becomes a new project after the user has seen what the step grid changes.
  // Its bytes are never offered as a .strudel file.
  const midi = get<HTMLInputElement>('midi-file')
  get('import-midi').onclick = () => {
    actions.closeMenu()
    midi.click()
  }
  midi.onchange = async () => {
    const file = midi.files?.[0]
    midi.value = ''
    if (!file) return
    const current = ++request
    const title = file.name.replace(/\.midi?$/i, '').trim().slice(0, 80) || 'Untitled'
    let plan
    try {
      if (file.size > midiLimits.bytes) throw new RangeError('Choose a MIDI file up to 1 MB.')
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (current !== request) return
      plan = arrangeMidi(parseMidi(bytes), title)
    } catch (error) {
      if (current === request) showError(error, title)
      return
    }
    showMidi(plan, () => {
      if (current === request) activate(plan.project, undefined, plan.title)
    })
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
  return { save }
}
