import { voiceLimit } from '../audio/live.ts'
import type { Load } from '../audio/probe.ts'
import type { Session } from '../session/session.ts'
import { create, get } from './dom.ts'
import { palette } from './timeline.ts'

// The panel has room for these many tracks, and the light ones after them change little.
const rows = 5
const high = 0.75
// How long the bar stays red after the sound broke up, in reports. There are two a second.
const alarm = 6

const percent = (part: number) => Math.round(part * 100) + '%'
const small = (part: number) => part < 0.01 ? '<1%' : percent(part)

/** The load of the audio thread in the footer, like the meter in a DAW, and a panel that says where it comes from. */
export function mountLoad(session: Session, select: (index: number) => void) {
  const toggle = get('load-toggle')
  const panel = get('load')
  const bar = toggle.querySelector<HTMLElement>('.load-bar i')!
  const tracks = get('load-tracks')
  const list = Array.from({ length: rows }, () => {
    const row = create('button')
    const name = create('span')
    const most = create('small')
    const part = create('b')
    row.append(name, most, part)
    row.onclick = () => {
      const index = session.project.tracks.findIndex(track => track.id === row.dataset.track)
      if (index >= 0) select(index)
    }
    return { row, name, most, part }
  })
  tracks.append(...list.map(item => item.row))
  let load: Load = { voices: 0, dropouts: 0, broken: false, tracks: [] }
  // Peaks matter more than dips, so the number rises at once and falls slowly. Shares settle the same way.
  let level = 0
  let shares = new Map<string, { share: number, most: string }>()
  let red = 0

  const write = (element: HTMLElement, text: string) => { if (element.textContent !== text) element.textContent = text }

  function advice() {
    if (load.dropouts) return 'The sound broke up, because the processor could not keep up. Freeze or mute the heaviest track, or turn down what it uses most.'
    if (load.voices >= voiceLimit()) return 'Every voice is in use, so a new note cuts the oldest one. Shorter releases free voices sooner.'
    if (!load.tracks.length) return 'Press Play to see what each track takes.'
    return load.cpu === undefined ? 'This browser does not show how busy the processor is.' : ''
  }

  function render() {
    // A voice that was cut fades for a moment beside the new one.
    const limit = voiceLimit()
    const voices = Math.min(load.voices, limit)
    const known = load.cpu !== undefined || !voices
    write(get('load-now'), known ? percent(level) : `${voices}/${limit}`)
    bar.style.transform = `scaleX(${known ? level : voices / limit})`
    toggle.dataset.state = red ? 'broken' : level >= high ? 'high' : ''
    if (panel.hidden) return
    write(get('load-cpu'), known ? percent(level) : 'Unknown')
    write(get('load-voices'), `${voices} of ${limit}`)
    write(get('load-dropouts'), load.dropouts ? String(load.dropouts) : 'None')
    panel.dataset.state = load.dropouts ? 'broken' : ''
    // A track that was deleted a moment ago may still ring out.
    const loads = [...shares].sort((a, b) => b[1].share - a[1].share).flatMap(([id, item]) => {
      const index = session.project.tracks.findIndex(track => track.id === id)
      return index < 0 ? [] : [{ id, index, ...item }]
    })
    list.forEach(({ row, name, most, part }, i) => {
      const item = loads[i]
      row.hidden = !item
      if (!item) return
      row.dataset.track = item.id
      row.style.setProperty('--tint', palette[item.index % palette.length])
      row.style.setProperty('--share', String(item.share))
      write(name, session.project.tracks[item.index].name)
      write(most, 'mostly ' + item.most)
      write(part, small(item.share * (load.cpu === undefined ? 1 : level)))
    })
    write(get('load-note'), advice())
  }

  function show(open: boolean) {
    panel.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    render()
  }
  toggle.onclick = () => show(!!panel.hidden)
  get('load-close').onclick = () => {
    show(false)
    toggle.focus()
  }

  return {
    update(next: Load) {
      load = next
      const cpu = next.cpu ?? 0
      level = cpu > level ? cpu : level * 0.7 + cpu * 0.3
      red = next.broken ? alarm : Math.max(0, red - 1)
      const now = new Map(next.tracks.map(item => [item.track, item]))
      shares = new Map([...new Set([...shares.keys(), ...now.keys()])].flatMap(id => {
        const before = shares.get(id)
        const { share, most } = now.get(id) ?? { share: 0, most: before!.most }
        const settled = (before?.share ?? share) * 0.7 + share * 0.3
        return settled > 0.005 ? [[id, { share: settled, most }] as const] : []
      }))
      render()
    },
    /** Escape closes the panel. Says whether there was one to close. */
    close() {
      if (panel.hidden) return false
      show(false)
      return true
    },
  }
}
