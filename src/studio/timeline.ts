import { ticks, type Parameter, type Span } from '../project/read.ts'
import { isHit } from '../project/sounds.ts'
import { rest, velocitiesOf } from '../project/grid.ts'
import type { Restored, Session, Slot } from '../session/session.ts'
import type { LoopRange } from '../audio/route.ts'
import type { Voice, monitorMix } from '../audio/score.ts'
import { button, create, get, icon, pad, pressed } from './dom.ts'
import type { Frost } from './freeze.ts'
import { scale } from './scale.ts'
import { label as keysOf } from './shortcuts.ts'
import { noteBoxes } from './clip.ts'
import { mountKeys, type BarEditor } from './keys.ts'
import { mountRoll } from './roll.ts'
import { bindFader } from './fader.ts'

export const palette = ['#f58d63', '#ecc66b', '#b5a0f4', '#7acfb3', '#88bafb', '#e88faf', '#b9ce7a', '#71ccd7']
/** The colour of notes from a take that is still recording, as in the styles. */
const taken = '#ff6d61'
// A longer project zooms further, so a bar keeps a usable width.
const zooms = (bars: number) => [1, 2, 4, 8, 16].filter(zoom => zoom <= Math.max(4, bars / 2))

export function timeLabel(position: number, bpm: number, elapsed: boolean) {
  if (elapsed) {
    const tenths = Math.floor(position * 2400 / bpm)
    return `${pad(Math.floor(tenths / 600))}:${pad(Math.floor(tenths / 10) % 60)}.${tenths % 10}`
  }
  const index = Math.floor(position * ticks) % ticks
  return `${pad(Math.floor(position) + 1)}.${1 + Math.floor(index / 4)}.${1 + index % 4}`
}

/** A track colour part of the way to white, so small notes stand out from their clip. */
function lighter(color: string, part = 0.45) {
  const parts = [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16))
  return `rgb(${parts.map(value => Math.round(value + (255 - value) * part)).join(' ')})`
}

// Paint the lane once per resize. A separate DOM playhead tracks the audio clock.
function paint(canvas: HTMLCanvasElement, track: Voice, color: string, bars: number) {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  const density = Math.min(3, Math.max(2, devicePixelRatio))
  canvas.width = Math.round(w * density)
  canvas.height = Math.round(h * density)
  const c = canvas.getContext('2d')!
  c.scale(density, density)
  // Marks keep their weight on a magnified interface.
  const u = scale()
  if (isHit(track.synth, track.controls)) {
    const unit = w / bars
    for (const event of track.events) {
      c.fillStyle = event.taken ? taken : color
      const x = event.start * unit
      const tail = Math.min(unit / 2, event.duration * unit * 3)
      for (let k = u; k < tail; k += 2 * u) {
        const height = h * 0.84 * Math.exp(-3.7 * k / tail) * (0.7 + 0.3 * Math.sin(k / u))
        c.fillRect(x + k, (h - height) / 2, 1.3 * u, height)
      }
    }
    return
  }
  const bright = lighter(color)
  noteBoxes(track.events, w, h, bars, u).forEach((box, i) => {
    const { taken: fresh, velocity } = track.events[i]
    c.fillStyle = fresh ? taken : bright
    // A softer note is fainter, and still there to see.
    c.globalAlpha = 0.65 + 0.35 * velocity
    c.fillRect(box.x, box.y, box.width, box.height)
  })
  c.globalAlpha = 1
}

/** The bars playback loops over. */
export interface Loop {
  /** Nothing while the loop is the whole project. */
  readonly range: LoopRange | undefined
  readonly on: boolean
  set(range: LoopRange | undefined): void
}

/** The loop in words, for its button and the announcement. */
export const loopLabel = (range: LoopRange | undefined) => !range ? 'Loop the whole project'
  : range.to - range.from === 1 ? `Loop bar ${range.from + 1}` : `Loop bars ${range.from + 1} to ${range.to}`

// A drag on the ruler cues playback. Shift and drag chooses the bars to loop over, and so does dragging an end of the
// bracket above the bar numbers, which starts out around the whole project.
function mountRuler(seek: (at: number) => void, invalidate: () => void, loop: Loop) {
  const range = get<HTMLInputElement>('seek')
  const bracket = get('loop-range')
  // Dragging keeps one end still. A bar is an end of its own when Shift chooses whole bars.
  let picking: { still: number, bar: boolean, side: number, range?: LoopRange } | undefined
  let drawn = ''
  let bars = 0
  let total = 0
  let labels: HTMLElement[] = []
  let preview: number | undefined
  let last = -1
  function measure(length: number) {
    if (length === bars) return
    bars = length
    total = bars * ticks
    labels = Array.from({ length: bars }, (_, index) => create('span', '', pad(index + 1)))
    get('marks').replaceChildren(...labels)
    range.max = String(total - 1)
    last = -1
  }
  const ends = () => loop.range ?? { from: 0, to: bars }
  const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value))
  function point(event: PointerEvent) {
    const rect = range.getBoundingClientRect()
    return (event.clientX - rect.left) / rect.width * bars
  }
  /** The end of the bracket under the pointer, on the upper part of the ruler where it is drawn. */
  function end(event: PointerEvent) {
    const rect = range.getBoundingClientRect()
    // A finger covers more than the mark it aims at.
    const touch = event.pointerType === 'touch'
    if (event.clientY - rect.top > rect.height * (touch ? 0.5 : 0.32)) return
    // At bar 1 the headers' divider covers the nearest few pixels, so the reach goes past it.
    const reach = rect.height * (touch ? 0.6 : 0.35)
    const { from, to } = ends()
    const [near, still] = [[from, to], [to, from]].map(([edge, other]) =>
      ({ away: Math.abs(event.clientX - rect.left - edge / bars * rect.width), still: other, side: Math.sign(edge - other) }))
      .sort((a, b) => a.away - b.away)
    return near.away <= reach && near.away < still.away ? { still: near.still, bar: false, side: near.side } : undefined
  }
  function pick(event: PointerEvent) {
    const { still, bar, side } = picking!
    const at = bar ? clamp(Math.floor(point(event)), bars - 1) : clamp(Math.round(point(event)), bars)
    const other = bar || at !== still ? at : still + side
    picking!.range = { from: Math.min(still, other), to: Math.max(still, other) + (bar ? 1 : 0) }
  }
  function move(event: PointerEvent) {
    if (picking) pick(event)
    else preview = clamp(Math.floor(point(event) * ticks), total - 1) / ticks
    invalidate()
  }
  function release() {
    preview = picking = undefined
    invalidate()
  }
  range.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return
    event.preventDefault()
    range.focus({ preventScroll: true })
    range.setPointerCapture(event.pointerId)
    picking = event.shiftKey ? { still: clamp(Math.floor(point(event)), bars - 1), bar: true, side: 1 } : end(event)
    move(event)
  }
  range.onpointermove = event => {
    if (range.hasPointerCapture(event.pointerId)) {
      if (picking || preview !== undefined) move(event)
    } else range.classList.toggle('end', !!end(event))
  }
  range.onpointerup = event => {
    if (!picking && preview === undefined || !range.hasPointerCapture(event.pointerId)) return
    move(event)
    const chosen = picking
    const before = ends()
    // A press on an end that did not move it cues playback, like any other place on the ruler.
    const same = chosen && !chosen.bar && chosen.range!.from === before.from && chosen.range!.to === before.to
    if (same) {
      picking = undefined
      move(event)
    }
    const target = preview
    release()
    if (chosen && !same) loop.set(chosen.range)
    else if (target !== undefined) seek(target)
  }
  range.onlostpointercapture = release
  range.onkeydown = event => {
    if (event.key === 'Escape' && (picking || preview !== undefined)) release()
  }
  range.oninput = () => {
    if (preview === undefined) seek(range.valueAsNumber / ticks)
  }
  const cursor = get('cursor')
  return { measure, render(position: number) {
    const time = preview ?? position
    const step = Math.floor(time * ticks)
    cursor.style.left = `${time * 100 / bars}%`
    const shown = picking?.range ?? ends()
    const part = shown.to - shown.from < bars
    const on = !!picking || loop.on
    const next = [shown.from, shown.to, bars, on].join()
    if (drawn !== next) {
      drawn = next
      bracket.style.left = `${shown.from * 100 / bars}%`
      bracket.style.width = `${(shown.to - shown.from) * 100 / bars}%`
      bracket.classList.toggle('part', part)
      bracket.classList.toggle('off', !on)
    }
    if (last !== step) {
      last = step
      range.valueAsNumber = step
      range.setAttribute('aria-valuetext', `Bar ${Math.floor(time) + 1}, step ${step % ticks + 1}`)
      labels.forEach((label, index) => label.classList.toggle('current', index === Math.floor(time)))
    }
    return time
  } }
}


interface Actions {
  seek(at: number): void
  loop: Loop
  refresh(): void
  selectDevice(index: number, control?: Parameter): void
  invalidate(): void
  playing(): boolean
  code(range: Span): void
  /** Hear a note of the selected track, from 0 to 1 loud. */
  hear(pitch: number, level: number): void
  report(error: unknown): void
  /** Mute or solo changed here, so other views can show it. */
  mixed?(): void
  /** The keys and the piano roll moved to another track or bar. */
  shown?(): void
  /** Write the take that is recording, before an edit of the track it shows on. */
  settle(): void
  /** Ask whether to remove the selected track. */
  remove(): void
  /** How far a track is frozen, by its ID. */
  frost(id: string): Frost | undefined
}

type Row = ReturnType<typeof row>
const moves: Record<string, [number, number]> = {
  ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0],
}

function row(track: Voice, i: number) {
  const color = palette[i % palette.length]
  const header = create('div', 'track')
  const lane = create('div', 'lane')
  header.dataset.trackId = track.id
  lane.dataset.trackId = track.id
  header.style.setProperty('--tint', color)
  lane.style.setProperty('--tint', color)
  const name = button(track.name, track.name, () => {})
  name.title = `${track.name} · Drag to move the track, or press Alt with ↑ or ↓.`
  name.className = 'track-name'
  const frost = icon('snow')
  frost.classList.add('frost')
  name.prepend(create('span', '', pad(i + 1)), frost)
  const mute = button('M', 'Mute ' + track.name, () => {})
  const solo = button('S', 'Solo ' + track.name, () => {})
  mute.title += ` (${keysOf('mute', i)})`
  const slider = create('input')
  slider.type = 'range'
  slider.setAttribute('aria-label', track.name + ' volume')
  slider.title = 'Volume, saved in the Strudel source'
  const level = create('output')
  // The bottom edge of a header sets the height of every row.
  const grip = create('div', 'row-grip')
  grip.setAttribute('aria-hidden', 'true')
  header.append(name, mute, solo, slider, level, grip)
  const canvas = create('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  lane.append(canvas)
  const clips = track.clips.map((_, bar) => {
    const clip = create('button')
    clip.setAttribute('aria-label', `Cue ${track.name}, bar ${bar + 1}`)
    clip.dataset.clipId = track.clips[bar]
    clip.dataset.track = String(i)
    clip.dataset.bar = String(bar)
    clip.tabIndex = -1
    lane.append(clip)
    return clip
  })
  return {
    id: track.id, voice: track, color, name, frost, header, lane, canvas, clips, mute, solo, slider, level,
    fader: undefined as ReturnType<typeof bindFader> | undefined,
  }
}

export function mountTimeline(session: Session, mix: ReturnType<typeof monitorMix>, actions: Actions) {
  const root = get('arrangement')
  const ruler = mountRuler(actions.seek, actions.invalidate, {
    get range() { return actions.loop.range },
    get on() { return actions.loop.on },
    set: setLoop,
  })
  const copyButton = get<HTMLButtonElement>('copy-bar')
  const pasteButton = get<HTMLButtonElement>('paste-bar')
  const clearButton = get<HTMLButtonElement>('clear-bar')
  const followButton = get<HTMLButtonElement>('follow')
  const zoomIn = get<HTMLButtonElement>('zoom-in')
  const zoomOut = get<HTMLButtonElement>('zoom-out')
  const zoomFit = get<HTMLButtonElement>('zoom-fit')
  const announce = get('arrange-status')
  let selected = session.selected
  let follow = true
  let zoom = 1
  let clipboard: { notes: string[], label: string } | undefined
  let lastStep = -1
  let playbar = -1
  let swallow = false
  let drag: { id: number, from: Slot, clip: HTMLElement, x: number, y: number, moved: boolean, target?: HTMLElement } | undefined
  let rows: Row[] = []
  // A header on its way to another place. The gap counts the tracks above the line where it would land.
  let haul: { id: number, from: number, held: HTMLElement, y: number, moved: boolean, gap?: number } | undefined
  // A track as a take that is still recording would leave it. It is only on show: the project changes when it ends.
  let take: Voice | undefined
  const resize = new ResizeObserver(entries => {
    for (const entry of entries) {
      const item = rows.find(r => r.canvas === entry.target)
      if (item) paint(item.canvas, item.voice, item.color, session.project.length)
    }
  })

  const shown = (track: Voice) => take?.id === track.id ? take : track
  const current = () => shown(session.project.tracks[selected])
  const takes = (index: number) => !!take && take.id === session.project.tracks[index]?.id

  /** A bar of the take, if it shows on this track. */
  const takenBar = (index: number, bar: number) => takes(index) ? take!.grid?.[bar] : undefined

  /** A bar's steps as the views show them. */
  function notesAt(index: number, bar: number) {
    return takenBar(index, bar)?.steps.map(step => step.note) ?? session.notesAt(index, bar)
  }

  /** Read the notes for an edit after this. */
  function settle(index: number) {
    if (takes(index)) actions.settle()
  }
  const editor: BarEditor = {
    session,
    track: current,
    notes: bar => notesAt(selected, bar),
    levels(bar) {
      const taken = takenBar(selected, bar)
      return taken ? velocitiesOf(taken) : session.velocitiesAt(selected, bar)
    },
    begin(bar) {
      settle(selected)
      return session.notesAt(selected, bar)
    },
    edit(notes) {
      settle(selected)
      attempt(() => session.setNotes(selected, session.bar, notes))
    },
    velocity(values) {
      settle(selected)
      attempt(() => session.setVelocity(selected, session.bar, values))
    },
    gesture(bar) {
      editor.engage()
      settle(selected)
      try {
        return session.beginNotes(selected, bar)
      } catch (error) {
        actions.report(error)
      }
    },
    hear(pitch, level, alone = false) {
      if (alone || !actions.playing()) actions.hear(pitch, level)
    },
    focus: bar => navigate({ track: selected, bar }),
    engage() {
      if (actions.playing()) setFollow(false)
    },
    code() {
      const track = current()
      actions.code(track.grid?.[session.bar] ?? track.literal)
    },
  }
  const keys = mountKeys(editor)
  const roll = mountRoll(editor)

  function attempt(change: () => void) {
    editor.engage()
    try {
      change()
    } catch (error) {
      actions.report(error)
    }
  }

  function say(text: string) {
    announce.textContent = ''
    requestAnimationFrame(() => { announce.textContent = text })
  }

  function setLoop(range: LoopRange | undefined) {
    actions.loop.set(range)
    say(loopLabel(actions.loop.range))
  }

  function fill(item: Row) {
    const hint = item.voice.grid ? 'Click to show it, and to cue it while stopped. Double-click to edit. Drag to move, hold Alt to copy.'
      : 'Click to show it, and to cue it while stopped. Double-click to edit this rule in Code.'
    item.clips.forEach((clip, bar) => {
      clip.classList.toggle('filled', item.voice.events.some(e => Math.floor(e.start) === bar))
      clip.classList.toggle('fixed', !item.voice.grid)
      clip.title = `${item.voice.name}, bar ${bar + 1} · ${hint}`
    })
  }

  function tools() {
    const notes = current().grid?.[session.bar].steps
    copyButton.disabled = !notes
    pasteButton.disabled = !notes || !clipboard
    clearButton.disabled = !notes || notes.every(step => step.note === rest)
    pasteButton.title = clipboard ? 'Paste ' + clipboard.label : 'Paste bar'
  }

  function highlight() {
    rows.forEach((item, i) => item.clips.forEach((clip, bar) => {
      const on = i === selected && bar === session.bar
      clip.classList.toggle('selected', on)
      clip.tabIndex = on ? 0 : -1
      if (on) clip.setAttribute('aria-current', 'true')
      else clip.removeAttribute('aria-current')
    }))
  }

  function showNotes() {
    keys.show(current(), session.bar)
    roll.show(current(), session.bar)
    tools()
  }

  function showBar() {
    get('roll').style.setProperty('--tint', palette[selected % palette.length])
    highlight()
    showNotes()
    lastStep = -1
    actions.invalidate()
    actions.shown?.()
  }

  /** Show a take on its track while it records, or the written notes again once it has ended. */
  function showTake(next: Voice | undefined) {
    const id = next?.id ?? take?.id
    take = next
    const index = rows.findIndex(item => item.id === id)
    const track = session.project.tracks[index]
    if (!track || track.id !== id) return
    const item = rows[index]
    item.voice = shown(track)
    paint(item.canvas, item.voice, item.color, session.project.length)
    fill(item)
    if (index === selected) showNotes()
  }

  // Choosing a clip while the project plays shows its notes and leaves the playhead alone.
  function choose(to: Slot) {
    const playing = actions.playing()
    pick(to)
    if (!playing) actions.seek(to.bar)
  }

  // A right-click chooses a clip like a click does, without moving the cue.
  function pick(to: Slot) {
    editor.engage()
    if (to.track !== selected) select(to.track)
    session.focusBar(to.bar)
    showBar()
  }

  function select(index: number, control?: Parameter) {
    selected = index
    session.select(index)
    const track = current()
    get('number').textContent = pad(index + 1)
    get('number').style.color = palette[index % palette.length]
    get('name').textContent = track.name
    rows.forEach((item, i) => {
      pressed(item.name, i === selected)
      item.header.classList.toggle('selected', i === selected)
    })
    actions.selectDevice(index, control)
    showBar()
  }

  // Choosing another bar than the one playing stops Follow from moving it again.
  function navigate(to: Slot) {
    if (to.track !== selected) select(to.track)
    session.focusBar(to.bar)
    if (to.bar !== playbar) setFollow(false)
    showBar()
  }

  function setFollow(value: boolean) {
    if (follow === value) return
    follow = value
    pressed(followButton, value)
    if (value && playbar >= 0 && playbar !== session.bar) {
      session.focusBar(playbar)
      showBar()
    }
  }

  function move(from: Slot, to: Slot, copy: boolean) {
    settle(from.track)
    settle(to.track)
    const tracks = session.project.tracks
    if (!tracks[from.track]?.grid || !tracks[to.track]?.grid) return false
    attempt(() => session.moveBar(from, to, copy))
    navigate(to)
    say(`${copy ? 'Copied' : 'Moved'} ${tracks[from.track].name} bar ${from.bar + 1} to `
      + `${session.project.tracks[to.track].name} bar ${to.bar + 1}`)
    return true
  }

  function slot(clip: HTMLElement): Slot {
    return { track: Number(clip.dataset.track), bar: Number(clip.dataset.bar) }
  }

  function endDrag() {
    const active = drag
    if (!active) return
    drag = undefined
    if (active.clip.hasPointerCapture(active.id)) active.clip.releasePointerCapture(active.id)
    active.clip.classList.remove('carried')
    active.target?.classList.remove('landing', 'copying')
    root.classList.remove('moving')
  }

  /** Move a track to another place among the tracks and keep it selected. */
  function moveTrack(from: number, to: number) {
    if (from === to || !rows[from] || !rows[to]) return
    const { name } = session.project.tracks[from]
    try {
      session.moveTrack(from, to)
      say(`Moved ${name} to place ${to + 1}`)
    } catch (error) {
      actions.report(error)
    }
  }

  function endHaul() {
    const active = haul
    if (!active) return
    haul = undefined
    if (active.held.hasPointerCapture(active.id)) active.held.releasePointerCapture(active.id)
    rows.forEach(item => [item.header, item.lane].forEach(part => part.classList.remove('carried', 'gap-above', 'gap-below')))
    root.classList.remove('moving')
  }

  // A drag on a header moves its track. Its fader, its buttons and its lower edge keep their own drags, touch keeps
  // scrolling, and Alt with the arrow keys and the menu do the same.
  function bindHeader({ header, name }: Row, i: number) {
    name.onclick = () => {
      if (swallow) swallow = false
      else select(i)
    }
    name.onkeydown = event => {
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        select(i)
        actions.remove()
        return
      }
      const delta = moves[event.key]?.[0]
      if (!delta || !event.altKey || event.metaKey || event.ctrlKey) return
      event.preventDefault()
      const to = i + delta
      if (!rows[to]) return
      moveTrack(i, to)
      rows[session.selected].name.focus()
    }
    header.onpointerdown = event => {
      swallow = false
      if (haul || !event.isPrimary || event.button !== 0 || event.ctrlKey || event.pointerType === 'touch' || rows.length < 2) return
      if ((event.target as HTMLElement).closest('input, output, .row-grip, button:not(.track-name)')) return
      // The name keeps the pointer it was pressed with, so a press that stays put is still a click on it.
      const held = name.contains(event.target as Node) ? name : header
      haul = { id: event.pointerId, from: i, held, y: event.clientY, moved: false }
      held.setPointerCapture(event.pointerId)
    }
    header.onpointermove = event => {
      const active = haul
      if (active?.id !== event.pointerId) return
      if (!active.moved && Math.abs(event.clientY - active.y) < 6) return
      if (!active.moved) {
        active.moved = true
        root.classList.add('moving')
        for (const part of [header, rows[i].lane]) part.classList.add('carried')
      }
      const boxes = rows.map(item => item.header.getBoundingClientRect())
      const gap = boxes.filter(box => event.clientY > box.top + box.height / 2).length
      // The two gaps beside the track are where it already is.
      const next = gap === i || gap === i + 1 ? undefined : gap
      if (next === active.gap) return
      active.gap = next
      rows.forEach((item, at) => [item.header, item.lane].forEach(part => {
        part.classList.toggle('gap-above', next === at)
        part.classList.toggle('gap-below', next === rows.length && at === rows.length - 1)
      }))
    }
    header.onpointerup = event => {
      const active = haul
      if (active?.id !== event.pointerId) return
      endHaul()
      if (!active.moved) return
      // The click that ends the drag comes before the timer, if the name is still there to get one.
      swallow = true
      setTimeout(() => { swallow = false })
      if (active.gap !== undefined) moveTrack(i, active.gap > i ? active.gap - 1 : active.gap)
    }
    header.onpointercancel = header.onlostpointercapture = event => {
      if (haul?.id !== event.pointerId) return
      if (haul.moved) swallow = true
      endHaul()
    }
  }

  // Pointer drags move clips. Touch keeps scrolling, and the toolbar and arrow keys do the same edits.
  function bind(item: Row, i: number) {
    bindHeader(item, i)
    item.mute.onclick = () => {
      mix.channels[i].muted = !mix.channels[i].muted
      updateMix()
    }
    item.solo.onclick = () => {
      mix.channels[i].solo = !mix.channels[i].solo
      updateMix()
    }
    item.fader = bindFader(item.slider, {
      session, index: i, key: 'gain', fallback: 1, output: item.level, report: actions.report,
    })
    item.clips.forEach((clip, bar) => {
      const here = { track: i, bar }
      clip.onclick = () => {
        if (swallow) {
          swallow = false
          return
        }
        choose({ track: i, bar })
      }
      clip.onkeydown = event => {
        const delta = moves[event.key]
        if (delta && !event.metaKey && !event.ctrlKey) {
          event.preventDefault()
          const to = {
            track: Math.max(0, Math.min(rows.length - 1, i + delta[0])),
            bar: Math.max(0, Math.min(session.project.length - 1, bar + delta[1])),
          }
          if (!event.altKey) navigate(to)
          else if (!move(here, to, event.shiftKey)) return
          rows[to.track].clips[to.bar].focus()
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault()
          clear()
        } else if (event.key === 'Escape') endDrag()
      }
      clip.onpointerdown = event => {
        swallow = false
        if (drag || !event.isPrimary || event.button !== 0 || event.pointerType === 'touch'
          || !session.project.tracks[i].grid) return
        drag = { id: event.pointerId, from: here, clip, x: event.clientX, y: event.clientY, moved: false }
        clip.setPointerCapture(event.pointerId)
      }
      clip.onpointermove = event => {
        const active = drag
        if (active?.id !== event.pointerId) return
        if (!active.moved && Math.hypot(event.clientX - active.x, event.clientY - active.y) < 6) return
        active.moved = true
        clip.classList.add('carried')
        root.classList.add('moving')
        const under = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.lane button')
        const target = under && session.project.tracks[slot(under).track]?.grid ? under : undefined
        if (active.target !== target) active.target?.classList.remove('landing', 'copying')
        active.target = target
        target?.classList.add('landing')
        target?.classList.toggle('copying', event.altKey)
      }
      clip.onpointerup = event => {
        const active = drag
        if (active?.id !== event.pointerId) return
        endDrag()
        if (!active.moved) return
        swallow = true
        if (active.target) move(active.from, slot(active.target), event.altKey)
      }
      clip.onpointercancel = clip.onlostpointercapture = event => {
        if (drag?.id !== event.pointerId) return
        if (drag.moved) swallow = true
        endDrag()
      }
    })
  }

  function rebuild() {
    endDrag()
    endHaul()
    keys.cancel()
    roll.cancel()
    // A take that still fits these tracks shows itself again on the next frame.
    take = undefined
    resize.disconnect()
    for (const item of rows) {
      item.header.remove()
      item.lane.remove()
    }
    const { tracks, length } = session.project
    get('count').textContent = pad(tracks.length)
    root.style.setProperty('--tracks', String(tracks.length))
    root.style.setProperty('--bars', String(length))
    ruler.measure(length)
    const levels = zooms(length)
    if (zoom > levels.at(-1)!) setZoom(zoom)
    else zoomIn.disabled = zoom === levels.at(-1)
    root.classList.toggle('crowded', tracks.length > 5)
    rows = tracks.map(row)
    rows.forEach((item, i) => {
      root.append(item.header, item.lane)
      bind(item, i)
      fill(item)
      resize.observe(item.canvas)
    })
    select(session.selected)
    updateMix()
  }

  // Note edits keep every element, so keyboard focus survives the change.
  function refresh() {
    const { tracks, length } = session.project
    if (tracks.length !== rows.length || tracks.some((track, i) => track.id !== rows[i].id)
      || rows.some(item => item.clips.length !== length)) return rebuild()
    rows.forEach((item, i) => {
      const next = shown(tracks[i])
      const changed = item.voice.events !== next.events || item.voice.synth !== next.synth
      item.voice = next
      if (changed) paint(item.canvas, item.voice, item.color, length)
      fill(item)
    })
    if (session.selected !== selected) select(session.selected)
    else showBar()
  }

  // Mute and solo change what this tab plays. The volume faders show the source gain.
  function paintMix() {
    rows.forEach((item, i) => {
      const { muted, solo } = mix.channels[i]
      item.fader?.paint()
      item.lane.classList.toggle('quiet', !mix.audible(i))
      pressed(item.mute, muted)
      pressed(item.solo, solo)
    })
    paintFrost()
  }

  function paintFrost() {
    for (const { id, name, frost } of rows) {
      const state = actions.frost(id)
      frost.toggleAttribute('hidden', !state)
      frost.style.setProperty('--done', String(state?.done ?? 0))
      if (state) name.setAttribute('aria-description', state.frozen ? 'Frozen' : 'Freezing')
      else name.removeAttribute('aria-description')
    }
  }

  function updateMix() {
    paintMix()
    actions.refresh()
    actions.mixed?.()
  }

  function copy() {
    const track = current()
    if (!track.grid) return
    const label = `${track.name} bar ${session.bar + 1}`
    clipboard = { notes: [...notesAt(selected, session.bar)], label }
    tools()
    say('Copied ' + label)
  }

  function paste() {
    if (!clipboard || !current().grid) return
    editor.edit(clipboard.notes)
    say(`Pasted ${clipboard.label} to bar ${session.bar + 1}`)
  }

  function clear() {
    if (!current().grid) return
    editor.edit(Array(session.notesAt(selected, session.bar).length).fill(rest))
    say(`Cleared ${current().name} bar ${session.bar + 1}`)
  }

  function cut() {
    if (!current().grid) return
    copy()
    if (notesAt(selected, session.bar).every(note => note === rest)) return
    clear()
    say(`Cut ${clipboard!.label}`)
  }

  /** Copy the bar over the next one and choose that, so pressing the keys again goes on. The clipboard keeps its bar. */
  function duplicate() {
    if (!current().grid) return
    const from = { track: selected, bar: session.bar }
    const to = { ...from, bar: from.bar + 1 }
    if (to.bar < session.project.length) move(from, to, true)
    else actions.report(new Error(`Bar ${to.bar} is the last one. Make the project longer to duplicate it.`))
  }

  /** Loop over the bar on show, or over the whole project again. */
  function loopBar() {
    const { range, on } = actions.loop
    const { bar } = session
    setLoop(on && range?.from === bar && range.to === bar + 1 ? undefined : { from: bar, to: bar + 1 })
  }

  // Keep the playhead in view while zoomed. Jump a page at a time, like a score.
  function reveal(position: number) {
    if (zoom === 1 || !rows.length) return
    const rail = rows[0].header.offsetWidth
    const x = rail + position / session.project.length * (root.scrollWidth - rail)
    if (x < root.scrollLeft + rail || x > root.scrollLeft + root.clientWidth - 16) {
      root.scrollLeft = x - rail - 8
    }
  }

  function setZoom(value: number) {
    const levels = zooms(session.project.length)
    zoom = Math.max(levels[0], Math.min(levels.at(-1)!, value))
    root.style.setProperty('--zoom', String(zoom))
    zoomOut.disabled = zoom === levels[0]
    zoomIn.disabled = zoom === levels.at(-1)
    zoomFit.textContent = zoom === 1 ? 'Fit' : zoom + '×'
    zoomFit.disabled = zoom === 1
    root.classList.toggle('zoomed', zoom > 1)
    if (zoom === 1) root.scrollLeft = 0
    else requestAnimationFrame(() => {
      const clip = rows[selected]?.clips[session.bar]
      if (follow) reveal(playbar < 0 ? 0 : playbar)
      else clip?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
  }

  copyButton.onclick = copy
  pasteButton.onclick = paste
  clearButton.onclick = clear
  followButton.onclick = () => setFollow(!follow)
  zoomIn.onclick = () => setZoom(zoom * 2)
  zoomOut.onclick = () => setZoom(zoom / 2)
  zoomFit.onclick = () => setZoom(1)
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !(drag || haul)) return
    if (drag?.moved || haul?.moved) swallow = true
    endDrag()
    endHaul()
  })
  pressed(followButton, follow)
  setZoom(1)
  rebuild()

  return {
    select, moveTrack, rebuild, refresh, copy, cut, paste, duplicate, clear, loopBar, paintMix, paintFrost, updateMix, pick, notesAt, settle, showTake,
    /** Show a bar of the selected track, as a click on its clip does. */
    choose: (bar: number) => choose({ track: selected, bar }),
    /** An edit that belongs to the bar on show stops Follow from moving on while it is made. */
    hold: () => editor.engage(),
    canPaste: () => !!clipboard,
    channel(index: number, key: 'muted' | 'solo') {
      mix.channels[index][key] = !mix.channels[index][key]
      updateMix()
    },
    resetVolume: (index: number) => rows[index]?.fader?.reset(),
    openRoll: () => roll.open(),
    escapeRoll: () => roll.escape(),
    setLoop,
    // Undo and redo show the changed track. A note edit also holds its bar while playing.
    restored(index: number, kind: Restored['kind'], control?: Parameter) {
      select(index, control)
      if (kind === 'notes') editor.engage()
    },
    cancel() {
      endDrag()
      endHaul()
      keys.cancel()
      roll.cancel()
    },
    reset() {
      mix.reset()
      updateMix()
    },
    render(position: number) {
      const time = ruler.render(position)
      const bar = Math.floor(time)
      if (bar !== playbar) {
        playbar = bar
        if (follow && !drag && !keys.active && bar !== session.bar) {
          session.focusBar(bar)
          showBar()
        }
      }
      const step = Math.floor(time * ticks * 2)
      if (step !== lastStep) {
        lastStep = step
        keys.render(time)
      }
      roll.render(time)
      if (follow && actions.playing()) reveal(time)
      return time
    },
  }
}
