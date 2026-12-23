import { rest } from '../project/grid.ts'
import { ticks, type Span } from '../project/read.ts'
import type { monitorMix } from '../audio/score.ts'
import type { Session, Slot } from '../session/session.ts'
import type { Preferences, Sized } from '../storage/library.ts'
import { loopLabel, type Loop, type mountTimeline } from './timeline.ts'
import type { mountInspector } from './inspector.ts'
import type { Freezer } from './freeze.ts'
import { create, get } from './dom.ts'
import { openMenu, type MenuEntry } from './menu.ts'
import { learnItem } from './learn.ts'
import { bindSplitter, cancelSize, dragSize, sizing, type Resize } from './splitter.ts'
import { scale } from './scale.ts'
import { label as keysOf, mac } from './shortcuts.ts'

export interface Studio {
  session: Session
  mix: ReturnType<typeof monitorMix>
  prefs: Preferences
  save(): void
  timeline: ReturnType<typeof mountTimeline>
  inspector: ReturnType<typeof mountInspector>
  freezer: Freezer
  seek(at: number): void
  loop: Loop
  playing(): boolean
  code(range: Span): void
}

// The smallest and largest size each divider keeps, in rem. The window can make the largest smaller.
const bounds: Record<Sized, [number, number]> = {
  rail: [10, 22], row: [2.5, 12], lower: [12.5, 36], inspector: [13, 26], browser: [13, 26],
}
// Rows shorter than this use the tight track headers.
const short = 3.25
// The Arranger toolbar needs this much beside the track headers to keep its buttons full size.
const toolbar = 41.5
// The least height the arrangement keeps. Its rows scroll under the ruler when they need more.
const least = 8
const lowers = ['devices', 'roll', 'mixer'] as const
const rem = () => 16 * scale()
const height = (element: Element) => element.getBoundingClientRect().height / rem()
const width = (element: Element) => element.getBoundingClientRect().width / rem()
const within = (size: number, [min, max]: [number, number]) => Math.min(Math.max(min, max), Math.max(min, size))
const alt = mac ? '⌥' : 'Alt'
// A mixer strip's fader, as its label names it.
const name = (input: HTMLInputElement) => (input.closest('.prop')?.querySelector('span')?.textContent ?? 'fader').toLowerCase()

// Direct editing: dividers that resize the Studio's areas, menus on a right-click and double-clicks that open or reset.
export function mountDirect(studio: Studio) {
  const { session, mix, prefs, timeline, inspector } = studio
  const html = document.documentElement
  const arrangement = get('arrangement')
  const main = get('studio')
  const wide = matchMedia('(min-width: 901px)')
  const sizes = () => prefs.sizes ??= {}
  // The lower panels had a height each before they shared one. The first one kept becomes the height of all three.
  const former = sizes() as Record<string, number | undefined>
  former.lower ??= lowers.map(name => former[name]).find(size => size !== undefined)
  for (const name of lowers) delete former[name]
  const stored = (key: Sized) => {
    const value = prefs.sizes?.[key]
    return typeof value === 'number' && Number.isFinite(value) ? within(value, bounds[key]) : undefined
  }
  function keep(key: Sized, size: number | undefined) {
    if (size === undefined) delete sizes()[key]
    else sizes()[key] = size
    studio.save()
  }

  // A stored size has a cap in viewport units for the first frame. Then fit() trims it to the room this window has.
  function show(element: HTMLElement, size: number | undefined, cap: string) {
    element.classList.toggle('resized', size !== undefined)
    if (size === undefined) element.style.removeProperty('--size')
    else element.style.setProperty('--size', `min(${size}rem, ${cap})`)
  }

  const apply: Record<Sized, (size: number | undefined) => void> = {
    rail(size) {
      html.classList.toggle('rail-sized', size !== undefined)
      if (size === undefined) html.style.removeProperty('--rail-size')
      else html.style.setProperty('--rail-size', `min(${size}rem, 25vw)`)
    },
    row(size) {
      const on = size !== undefined && wide.matches
      arrangement.classList.toggle('sized', on)
      arrangement.classList.toggle('short', on && size! < short)
      if (size === undefined) arrangement.style.removeProperty('--row')
      else arrangement.style.setProperty('--row', size + 'rem')
    },
    // Every lower panel has the same height, so changing from one to another moves nothing above them.
    lower(size) {
      main.classList.toggle('lower-sized', size !== undefined)
      if (size === undefined) main.style.removeProperty('--lower')
      else main.style.setProperty('--lower', `min(${size}rem, 55svh)`)
    },
    inspector: size => show(get('inspector'), size, '24vw'),
    browser: size => show(get('browser'), size, '24vw'),
  }
  for (const key of Object.keys(bounds) as Sized[]) apply[key](stored(key))
  wide.addEventListener('change', () => apply.row(stored('row')))

  function resize(key: Sized, options: Pick<Resize, 'orientation' | 'direction' | 'measure'> & { room(): number, ratio?(): number }): Resize {
    return {
      ...options,
      limits: () => [bounds[key][0], Math.max(bounds[key][0], Math.min(bounds[key][1], options.room()))],
      stored: () => stored(key),
      apply: size => apply[key](size),
      commit: size => keep(key, size),
    }
  }
  const resizes: Partial<Record<Sized, Resize>> = {}

  // The track headers' column. The Arranger toolbar keeps its buttons full size beside it.
  const caption = arrangement.querySelector<HTMLElement>('.caption')!
  const railGrip = create('div')
  railGrip.id = 'rail-grip'
  caption.append(railGrip)
  resizes.rail = resize('rail', {
    orientation: 'vertical', direction: 1,
    measure: () => width(caption),
    room: () => width(main) - toolbar,
  })
  bindSplitter(railGrip, 'Resize the track headers', resizes.rail)

  // The lower panel's top edge. The rows above it scroll once they are as low as their headers allow.
  const headers = () => [...arrangement.querySelectorAll<HTMLElement>('.track')]
  const overflow = () => Math.max(0, html.scrollHeight - innerHeight) / rem()
  const panel = () => get(lowers.find(name => !get(name).hidden) ?? 'devices')
  resizes.lower = resize('lower', {
    orientation: 'horizontal', direction: -1,
    measure: () => height(panel()),
    room: () => height(panel()) + height(arrangement) - least - overflow(),
  })
  const lowerGrip = create('div')
  lowerGrip.id = 'lower-grip'
  main.insertBefore(lowerGrip, get('devices'))
  bindSplitter(lowerGrip, 'Resize the lower panel', resizes.lower)

  // Each side panel's inner edge, while it sits beside the Studio.
  const docked = matchMedia('(min-width: 1180px)')
  for (const side of ['inspector', 'browser'] as const) {
    const panel = get(side)
    const grip = create('div')
    panel.append(grip)
    resizes[side] = resize(side, {
      orientation: 'vertical', direction: side === 'inspector' ? 1 : -1,
      measure: () => width(panel),
      room: () => width(panel) + width(main) - width(caption) - toolbar,
    })
    bindSplitter(grip, `Resize the ${side === 'inspector' ? 'Inspector' : 'Browser'}`, resizes[side])
  }

  // A size kept on a larger screen, or before a panel opened beside it, shrinks to fit without changing what is kept.
  // The side panels give way first, then the headers, then the lower panel.
  const shown: Partial<Record<Sized, () => boolean>> = {
    inspector: () => docked.matches && !get('inspector').hidden,
    browser: () => docked.matches && !get('browser').hidden,
    rail: () => wide.matches,
    lower: () => wide.matches && !panel().hidden,
  }
  let pending = 0
  function fit() {
    pending = 0
    // Rows that no longer fit scroll under the ruler, so the page keeps the height of the window.
    const last = headers().at(-1)
    const content = last ? last.offsetTop + last.offsetHeight : 0
    const scrolls = wide.matches && !arrangement.classList.contains('sized') && content > arrangement.clientHeight + 1
    arrangement.classList.toggle('scrolls', scrolls)
    if (scrolls) arrangement.style.setProperty('--content', content + 'px')
    else arrangement.style.removeProperty('--content')
    if (sizing()) return
    for (const key of ['inspector', 'browser', 'rail', 'lower'] as const) {
      const size = stored(key)
      if (size === undefined) continue
      apply[key](size)
      if (shown[key]!()) apply[key](Math.min(size, resizes[key]!.limits()[1]))
    }
  }
  const watch = new ResizeObserver(() => { pending ||= requestAnimationFrame(fit) })
  watch.observe(main)
  watch.observe(arrangement)
  // Tracks come and go without changing the size of the arrangement.
  new MutationObserver(() => { pending ||= requestAnimationFrame(fit) }).observe(arrangement, { childList: true })

  // The bottom edge of any track header sets the height of every row. The edge stays under the pointer.
  const rows = (ratio = () => 1) => resize('row', {
    orientation: 'horizontal', direction: 1, ratio,
    measure: () => height(headers()[0] ?? caption),
    room: () => bounds.row[1],
  })
  arrangement.addEventListener('pointerdown', event => {
    const grip = (event.target as HTMLElement).closest<HTMLElement>('.row-grip')
    if (!grip) return
    const index = headers().indexOf(grip.parentElement!)
    if (!wide.matches) return
    // Fixed rows start from the height the rows have now, so nothing jumps.
    if (stored('row') === undefined) apply.row(within(height(grip.parentElement!), bounds.row))
    dragSize(event, grip, rows(() => index + 1))
  })
  function setRows(size: number | undefined) {
    const next = size === undefined ? undefined : within(size, bounds.row)
    apply.row(next)
    keep('row', next)
  }

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && cancelSize()) {
      event.preventDefault()
      event.stopPropagation()
    }
  }, true)

  // Menus
  const showRoll = () => {
    const option = get<HTMLInputElement>('roll-option')
    if (!option.checked) option.click()
  }
  const showInspector = () => {
    if (!prefs.inspector) get('inspector-toggle').click()
  }
  function play(bar: number) {
    studio.seek(bar)
    if (!studio.playing()) get('play').click()
  }
  const proxy = (id: string, label: string, keys?: string): MenuEntry => {
    const button = get<HTMLButtonElement>(id)
    return { label, keys, disabled: button.disabled, run: () => button.click() }
  }

  // The bar tools act on the bar the menu opened on, even if the playing bar has moved on since.
  function barItems(slot: Slot): MenuEntry[] {
    const track = session.project.tracks[slot.track]
    const at = (run: () => void) => () => {
      timeline.pick(slot)
      run()
    }
    if (!track.grid) return [{ label: 'Edit in Code', run: at(() => studio.code(track.literal)) }]
    const filled = timeline.notesAt(slot.track, slot.bar).some(note => note !== rest)
    return [
      { label: 'Edit in piano roll', run: at(showRoll), disabled: !get('roll').hidden },
      'line',
      { label: 'Cut bar', keys: keysOf('cut'), run: at(timeline.cut), disabled: !filled },
      { label: 'Copy bar', keys: keysOf('copy'), run: at(timeline.copy) },
      { label: 'Paste bar', keys: keysOf('paste'), run: at(timeline.paste), disabled: !timeline.canPaste() },
      { label: 'Duplicate bar', keys: keysOf('duplicate'), run: at(timeline.duplicate), disabled: slot.bar + 1 === session.project.length },
      { label: 'Clear bar', keys: 'Delete', run: at(timeline.clear), disabled: !filled },
      'line',
      { label: 'Transpose up a semitone', run: at(() => inspector.transpose(1)), disabled: !filled },
      { label: 'Transpose down a semitone', run: at(() => inspector.transpose(-1)), disabled: !filled },
      { label: 'Shift left a step', run: at(() => inspector.shift(-1)), disabled: !filled },
      { label: 'Shift right a step', run: at(() => inspector.shift(1)), disabled: !filled },
      { label: 'Reverse', run: at(inspector.reverse), disabled: !filled },
      'line',
      { label: 'Show in Code', run: at(() => studio.code(track.grid![slot.bar])) },
    ]
  }

  const rowItems = (): MenuEntry[] => !wide.matches ? [] : [
    'line',
    { label: 'Taller tracks', run: () => setRows((stored('row') ?? height(headers()[0])) + 1) },
    { label: 'Shorter tracks', run: () => setRows((stored('row') ?? height(headers()[0])) - 1) },
    { label: 'Fit tracks to the window', run: () => setRows(undefined), disabled: stored('row') === undefined },
  ]

  function trackItems(index: number): MenuEntry[] {
    const track = session.project.tracks[index]
    const channel = mix.channels[index]
    const gain = track.controls.gain?.value ?? 1
    return [
      { label: 'Mute', keys: keysOf('mute', index), checked: channel.muted, run: () => timeline.channel(index, 'muted') },
      { label: 'Solo', keys: keysOf('solo'), checked: channel.solo, run: () => timeline.channel(index, 'solo') },
      { label: 'Reset volume', run: () => timeline.resetVolume(index), disabled: gain === 1 },
      learnItem(headers()[index]?.querySelector('input[type=range]'), 'Link volume to MIDI control…'),
      { label: studio.freezer.labelOf(index), run: () => studio.freezer.toggle(index) },
      'line',
      { label: 'Move up', keys: alt + ' ↑', run: () => timeline.moveTrack(index, index - 1), disabled: index === 0 },
      { label: 'Move down', keys: alt + ' ↓', run: () => timeline.moveTrack(index, index + 1), disabled: index === session.project.tracks.length - 1 },
      'line',
      { label: 'Open in Inspector', run: showInspector, disabled: prefs.inspector },
      { label: 'Show in Code', run: () => studio.code(track) },
      ...rowItems(),
      'line',
      { label: 'Remove track…', keys: 'Delete', danger: true, run: inspector.remove, disabled: session.project.tracks.length < 2 },
    ]
  }

  type Found = { label: string, items: MenuEntry[] }
  const menus: [string, (element: HTMLElement, at?: { x: number, y: number }) => Found | undefined][] = [
    ['.lane button', clip => {
      const slot = { track: Number(clip.dataset.track), bar: Number(clip.dataset.bar) }
      timeline.pick(slot)
      return {
        label: `${session.project.tracks[slot.track].name}, bar ${slot.bar + 1}`,
        items: [{ label: `Play from bar ${slot.bar + 1}`, run: () => play(slot.bar) }, 'line', ...barItems(slot)],
      }
    }],
    ['.track', header => {
      const index = headers().indexOf(header)
      if (index < 0) return
      timeline.select(index)
      return { label: session.project.tracks[index].name, items: trackItems(index) }
    }],
    ['#ruler', (_, at) => {
      const range = get<HTMLInputElement>('seek')
      const box = range.getBoundingClientRect()
      const length = session.project.length
      const bar = at
        ? Math.max(0, Math.min(length - 1, Math.floor((at.x - box.left) / box.width * length)))
        : Math.floor(range.valueAsNumber / ticks)
      const loop = studio.loop.range
      const reach = loop && { from: Math.min(loop.from, bar), to: Math.max(loop.to, bar + 1) }
      const longer = loop && reach && (reach.from < loop.from || reach.to > loop.to)
      return {
        label: `Bar ${bar + 1}`,
        items: [
          { label: `Play from bar ${bar + 1}`, run: () => play(bar) },
          { label: `Cue bar ${bar + 1}`, run: () => studio.seek(bar) },
          'line',
          { label: loopLabel({ from: bar, to: bar + 1 }), run: () => timeline.setLoop({ from: bar, to: bar + 1 }) },
          !!longer && { label: loopLabel(reach), run: () => timeline.setLoop(reach) },
          !!loop && { label: loopLabel(undefined), run: () => timeline.setLoop(undefined) },
          'line',
          proxy('zoom-in', 'Zoom in', keysOf('zoomIn')),
          proxy('zoom-out', 'Zoom out', keysOf('zoomOut')),
          proxy('zoom-fit', 'Fit all bars'),
        ],
      }
    }],
    ['#keyboard, #roll', () => {
      const slot = { track: session.selected, bar: session.bar }
      return { label: `${session.project.tracks[slot.track].name}, bar ${slot.bar + 1}`, items: barItems(slot) }
    }],
    ['.insert', insert => {
      insert.querySelector<HTMLButtonElement>('.pick')!.click()
      const power = insert.querySelector<HTMLButtonElement>('.power')
      const nova = !get('synth').hidden
      const name = insert.querySelector('strong')?.textContent ?? 'Device'
      return {
        label: name,
        items: [
          power ? { label: 'On', checked: power.ariaPressed === 'true', run: () => power.click() } : false,
          proxy(nova ? 'nova-save' : 'save-preset', 'Save as a preset…'),
          proxy(nova ? 'nova-code' : 'device-code', 'Show in Code'),
        ],
      }
    }],
    ['.editable', item => {
      const dial = item.querySelector<HTMLElement>('.dial')
      if (!dial) return
      return {
        label: dial.ariaLabel ?? 'Dial',
        items: [{ label: 'Reset', run: () => dial.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) }, learnItem(dial)],
      }
    }],
    ['#strips .strip:not(.bus-master)', strip => {
      const index = [...get('strips').querySelectorAll('.strip:not(.bus-master)')].indexOf(strip)
      if (index < 0) return
      const channel = mix.channels[index]
      const faders = [...strip.querySelectorAll<HTMLInputElement>('input[type=range]')]
      return {
        label: session.project.tracks[index].name,
        items: [
          { label: 'Mute', keys: keysOf('mute', index), checked: channel.muted, run: () => timeline.channel(index, 'muted') },
          { label: 'Solo', keys: keysOf('solo'), checked: channel.solo, run: () => timeline.channel(index, 'solo') },
          'line',
          ...faders.map(input => ({
            label: 'Reset ' + name(input),
            run: () => input.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })),
          })),
          'line',
          ...faders.map(input => learnItem(input, `Link ${name(input)} to MIDI control…`)),
          'line',
          { label: 'Open in Inspector', run: () => { timeline.select(index); showInspector() } },
        ],
      }
    }],
    ['input[type=range]', input => {
      if (!input.ondblclick) return
      return {
        label: input.ariaLabel ?? 'Fader',
        items: [{ label: 'Reset', run: () => input.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) }, learnItem(input)],
      }
    }],
    ['.splitter', grip => ({
      label: grip.ariaLabel ?? 'Divider',
      items: [{ label: 'Fit to the window', run: () => grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) }],
    })],
    ['#arrangement', () => wide.matches ? { label: 'Tracks', items: rowItems() } : undefined],
  ]

  // Text fields and the Code editor keep the browser's own menu.
  const native = '#code, dialog, input:not([type=range]), select, textarea, .menu'

  function open(target: HTMLElement, at?: { x: number, y: number }) {
    if (target.closest(native) || main.hidden) return false
    for (const [selector, build] of menus) {
      const element = target.closest<HTMLElement>(selector)
      const found = element && build(element, at)
      if (!found) continue
      // A press that opens a menu, such as Control-click on a Mac, does not also drag.
      timeline.cancel()
      const from = target.closest<HTMLElement>('button, input, [tabindex]') ?? target
      const box = from.getBoundingClientRect()
      openMenu(found.items, at ?? { x: box.left + 8, y: box.bottom }, { label: found.label, from, keyboard: !at })
      return true
    }
    return false
  }

  document.addEventListener('contextmenu', event => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    // A menu key with no pointer reports the corner of the page.
    const at = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined
    if (open(target, at)) event.preventDefault()
  })
  document.addEventListener('keydown', event => {
    if (!(event.key === 'F10' && event.shiftKey) && event.key !== 'ContextMenu') return
    const target = document.activeElement
    if (target instanceof HTMLElement && open(target)) {
      event.preventDefault()
      event.stopPropagation()
    }
  }, true)

  // Double-clicks open a clip in the piano roll, a rule in Code and a track in the Inspector,
  // play from the ruler and give the rows back to the window.
  arrangement.addEventListener('dblclick', event => {
    const target = event.target as HTMLElement
    const clip = target.closest<HTMLElement>('.lane button')
    if (clip) {
      const slot = { track: Number(clip.dataset.track), bar: Number(clip.dataset.bar) }
      const track = session.project.tracks[slot.track]
      if (track.grid) {
        timeline.pick(slot)
        showRoll()
      } else studio.code(track.literal)
    } else if (target.closest('.track-name')) showInspector()
    else if (target.closest('#seek') && !studio.playing()) get('play').click()
    else if (target.closest('.row-grip')) setRows(undefined)
  })
}
