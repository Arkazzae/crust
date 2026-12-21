import { hasSound, isReady, loadSounds, type Wants } from '../audio/sounds.ts'
import type { Voice } from '../audio/score.ts'
import { isOwnName } from '../project/samples.ts'
import { keyMidi, packsFor, sampleOf } from '../project/sounds.ts'
import type { Session } from '../session/session.ts'
import { create, get } from './dom.ts'

export interface SoundActions {
  /** Whether this browser may load sampled instruments. */
  allowed(): boolean
  allow(on: boolean): void
  /** New sounds are ready, so playback can include them. */
  loaded(): void
  report(error: unknown): void
  /** The project's own samples: whether one plays now, and which it plays without a file. */
  own: { ready(name: string): boolean, missing(): { names: string[], loading: boolean } }
}

// Playback keeps going past the project's end, and an export can last 128 bars. A rule can change between loops,
// so the notes come from that whole span, once for each pattern.
const span = 128
const heard = new WeakMap<object, Set<number>>()
function notesOf(track: Voice, length: number) {
  let notes = heard.get(track.pattern)
  if (!notes) {
    notes = new Set(track.pattern.queryArc(0, Math.max(span, length)).filter(hap => hap.hasOnset()).flatMap(hap => {
      const note: unknown = hap.value.note
      const value = typeof note === 'number' ? note : typeof note === 'string' ? keyMidi(note) : undefined
      return value === undefined ? [] : [value]
    }))
    heard.set(track.pattern, notes)
  }
  return notes
}

const list = (names: string[]) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1)

// Sampled instruments load only after this browser allows it. Until then their tracks stay silent and a note says so.
export function mountSounds(session: Session, actions: SoundActions) {
  const note = get('sounds-note')
  const text = get('sounds-text')
  const load = get<HTMLButtonElement>('sounds-load')
  const dialog = get<HTMLDialogElement>('sounds-dialog')
  const option = get<HTMLInputElement>('network-option')
  let asked = false
  let busy = 0
  let progress = ''
  // Sounds that failed load again only when asked, so each edit does not repeat the error.
  const failed = new Set<string>()

  // Each sampled sound with the notes its tracks play.
  function used(tracks: readonly Voice[] = session.project.tracks): Wants {
    const wants = new Map<string, Set<number>>()
    for (const track of tracks.filter(item => sampleOf(item.synth))) {
      const notes = wants.get(track.synth) ?? new Set()
      for (const note of notesOf(track, session.project.length)) notes.add(note)
      wants.set(track.synth, notes)
    }
    return wants
  }
  const missing = (tracks?: readonly Voice[]): Wants => new Map([...used(tracks)].filter(([name, notes]) => !isReady(name, notes)))
  const labels = (names: Iterable<string>) => [...names].map(name => sampleOf(name)!.label)

  function render() {
    option.checked = actions.allowed()
    const names = [...missing().keys()]
    const own = actions.own.missing()
    note.hidden = !names.length && !busy && !own.names.length
    load.hidden = !!busy || !names.length
    const silent = labels(names.filter(name => !hasSound(name)))
    const partial = labels(names.filter(name => hasSound(name)))
    const files = own.loading ? [] : own.names
    text.textContent = [
      busy ? `Loading sampled instruments… ${progress}` : '',
      !busy && silent.length ? `${list(silent)} ${silent.length === 1 ? 'is' : 'are'} not loaded, so ${silent.length === 1 ? 'its track stays' : 'their tracks stay'} silent.` : '',
      !busy && partial.length ? `Some notes of ${list(partial.map(word => word.toLowerCase()))} play from the nearest recording until theirs loads.` : '',
      own.loading && own.names.length ? 'Loading your samples…' : '',
      files.length ? `This browser has no file for ${list(files)}, so ${files.length === 1 ? 'its track stays' : 'their tracks stay'} silent. Load ${files.length === 1 ? 'it' : 'them'} in the Inspector.` : '',
    ].filter(Boolean).join(' ')
  }

  function ask(names: string[]) {
    get('sounds-uses').textContent = `This project uses ${list(labels(names).map(word => word.toLowerCase()))}.`
    get('sounds-packs').replaceChildren(...packsFor(names).map(pack => {
      const item = create('li')
      const link = create('a', '', pack.name)
      Object.assign(link, { href: pack.source, target: '_blank', rel: 'noopener' })
      item.append(link, `, ${pack.credit}, ${pack.licence}`)
      return item
    }))
    dialog.showModal()
    return new Promise<boolean>(resolve => {
      const finish = (yes: boolean) => {
        get('sounds-allow').onclick = get('sounds-later').onclick = dialog.onclose = null
        if (dialog.open) dialog.close()
        resolve(yes)
      }
      get('sounds-allow').onclick = () => finish(true)
      get('sounds-later').onclick = () => finish(false)
      dialog.onclose = () => finish(false)
    })
  }

  // Asks unless this browser allows it. A quiet call does not ask again after Not now.
  async function permitted(names: string[], quiet: boolean) {
    if (actions.allowed()) return true
    if (quiet && asked) return false
    asked = true
    if (!await ask(names)) return render(), false
    actions.allow(true)
    return true
  }

  /**
   * Make the sampled instruments of these tracks ready. Asks first unless this browser allows it.
   * A quiet call does not ask again after Not now. Returns whether every one of them is ready.
   */
  async function ensure(tracks?: readonly Voice[], quiet = false) {
    const wants = missing(tracks)
    const names = [...wants.keys()]
    if (!names.length) return true
    if (!await permitted(names, quiet)) return false
    busy++
    render()
    try {
      await loadSounds(wants, (done, total) => {
        progress = `${done} of ${total} ${total === 1 ? 'file' : 'files'}`
        render()
      })
      names.forEach(name => failed.delete(name))
      return true
    } catch (error) {
      names.forEach(name => failed.add(name))
      actions.report(error)
      return false
    } finally {
      // Whatever loaded can play, even when another file failed.
      actions.loaded()
      busy--
      progress = ''
      // Notes added while files loaded may need more of them.
      if (busy) render()
      else sync()
    }
  }

  /** Show what is missing, and load new sounds right away once this browser allows it. */
  function sync() {
    render()
    if (actions.allowed() && !busy && [...missing().keys()].some(name => !failed.has(name))) void ensure(undefined, true)
  }

  load.onclick = () => void ensure()
  option.onchange = () => {
    actions.allow(option.checked)
    if (option.checked) void ensure()
    render()
  }
  sync()

  return {
    ensure,
    sync,
    /** Before Play: ask if needed, then load in the background. Each track joins once its sound is ready. */
    async prepare() {
      const names = [...missing().keys()]
      if (names.length && await permitted(names, true)) void ensure(undefined, true)
    },
    /** Whether a track can play now. A synth always can. */
    playable: (track: Voice) => isOwnName(track.synth) ? actions.own.ready(track.synth) : !sampleOf(track.synth) || hasSound(track.synth),
  }
}
