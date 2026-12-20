import { bars, steps } from '../project/read.ts'
import type { Session } from '../session/session.ts'
import type { Voice, monitorMix } from '../audio/score.ts'
import { button, create, get, pad, pressed } from './dom.ts'

export const palette = ['#f58d63', '#ecc66b', '#b5a0f4', '#7acfb3', '#88bafb']
const total = bars * steps

export function timeLabel(position: number, bpm: number, elapsed: boolean) {
  if (elapsed) {
    const tenths = Math.floor(position * 2400 / bpm)
    return `${pad(Math.floor(tenths / 600))}:${pad(Math.floor(tenths / 10) % 60)}.${tenths % 10}`
  }
  const index = Math.floor(position * steps) % steps
  return `${pad(Math.floor(position) + 1)}.${1 + Math.floor(index / 4)}.${1 + index % 4}`
}

function pitch(note: string) {
  const offset = [9, 11, 0, 2, 4, 5, 7][note.charCodeAt(0) - 97]
  return Number(note.at(-1)) * 12 + offset + Number(note.includes('#')) - Number(note[1] === 'b')
}

// Paint the lane once per resize. A separate DOM playhead tracks the audio clock.
function paint(canvas: HTMLCanvasElement, track: Voice, color: string) {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  const scale = Math.min(3, Math.max(2, devicePixelRatio))
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  const c = canvas.getContext('2d')!
  c.scale(scale, scale)
  c.fillStyle = color
  const pitches = track.events.map(e => pitch(e.note))
  const low = Math.min(...pitches)
  const span = Math.max(...pitches) - low
  const unit = w / bars
  for (const [i, event] of track.events.entries()) {
    const x = event.start * unit
    const y = h * (span ? 0.77 - (pitches[i] - low) / span * 0.54 : 0.5)
    const length = event.duration * unit
    if (track.synth === 'sbd') {
      const tail = Math.min(unit / 2, length * 3)
      for (let k = 1; k < tail; k += 2) {
        const height = h * 0.84 * Math.exp(-3.7 * k / tail) * (0.7 + 0.3 * Math.sin(k))
        c.fillRect(x + k, (h - height) / 2, 1.3, height)
      }
    } else if (track.synth === 'sine') {
      const width = Math.max(2, length * 4)
      c.beginPath()
      c.moveTo(x + 1, y - 6)
      c.lineTo(x + width * 0.67, y - 6)
      c.quadraticCurveTo(x + width, y - 6, x + width, y + 5)
      c.lineTo(x + 1, y + 5)
      c.fill()
    } else if (track.synth === 'sawtooth') {
      c.fillRect(x, y - 2, length, 4)
    } else {
      const width = Math.max(1.3, length * 0.55)
      c.fillRect(x, y - h * 0.1, width, h * 0.2)
      c.globalAlpha = 0.38
      c.fillRect(x + width, y - h * 0.04, width * 0.6, h * 0.08)
      c.globalAlpha = 1
    }
  }
}

function mountRuler(seek: (at: number) => void, invalidate: () => void) {
  const range = get<HTMLInputElement>('seek')
  const labels = Array.from({ length: bars }, (_, index) => create('span', '', pad(index + 1)))
  get('marks').append(...labels)
  let preview: number | undefined
  function move(event: PointerEvent) {
    const rect = range.getBoundingClientRect()
    const step = Math.floor((event.clientX - rect.left) / rect.width * total)
    preview = Math.max(0, Math.min(total - 1, step)) / steps
    invalidate()
  }
  range.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return
    event.preventDefault()
    range.focus({ preventScroll: true })
    range.setPointerCapture(event.pointerId)
    move(event)
  }
  range.onpointermove = event => {
    if (preview !== undefined && range.hasPointerCapture(event.pointerId)) move(event)
  }
  range.onpointerup = event => {
    if (preview === undefined || !range.hasPointerCapture(event.pointerId)) return
    move(event)
    const target = preview
    preview = undefined
    seek(target)
  }
  range.onlostpointercapture = () => {
    preview = undefined
    invalidate()
  }
  range.onkeydown = event => {
    if (event.key === 'Escape' && preview !== undefined) {
      preview = undefined
      invalidate()
    }
  }
  range.oninput = () => {
    if (preview === undefined) seek(range.valueAsNumber / steps)
  }
  const cursor = get('cursor')
  let last = -1
  return (position: number) => {
    const time = preview ?? position
    const step = Math.floor(time * steps)
    cursor.style.left = `${time * 100 / bars}%`
    if (last !== step) {
      last = step
      range.valueAsNumber = step
      range.setAttribute('aria-valuetext', `Bar ${Math.floor(time) + 1}, step ${step % steps + 1}`)
      labels.forEach((label, index) => label.classList.toggle('current', index === Math.floor(time)))
    }
    return time
  }
}

function mountKeys(seek: (at: number) => void) {
  let bar = 0
  let voice: Voice | undefined
  const keys = Array.from({ length: steps }, (_, index) => {
    const key = button('', '', () => seek(bar + index / steps))
    key.append(create('small', '', pad(index + 1)), create('b'))
    key.tabIndex = index ? -1 : 0
    key.onkeydown = event => {
      if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return
      event.preventDefault()
      const next = keys[(index + (event.key === 'ArrowRight' ? 1 : -1) + steps) % steps]
      key.tabIndex = -1
      next.tabIndex = 0
      next.focus()
    }
    return key
  })
  for (let i = 0; i < steps; i += 4) {
    const bank = create('div', 'bank')
    bank.append(...keys.slice(i, i + 4))
    get('steps').append(bank)
  }
  return (track: Voice, position: number) => {
    if (voice !== track || bar !== Math.floor(position)) {
      bar = Math.floor(position)
      voice = track
      get('bar').textContent = 'Bar ' + pad(bar + 1)
      keys.forEach((key, index) => {
        const note = track.events.find(e => e.start === bar + index / steps)?.note
        key.querySelector('b')!.textContent = note || '–'
        key.classList.toggle('rest', !note)
        key.title = `Cue step ${index + 1}, ${note || 'rest'}`
        key.setAttribute('aria-label', key.title)
      })
    }
    const current = Math.floor(position * steps) % steps
    keys.forEach((key, i) => key.classList.toggle('current', current === i))
  }
}

export function mountTimeline(session: Session, mix: ReturnType<typeof monitorMix>,
  seek: (at: number) => void, refresh: () => void, selectDevice: (index: number, focusCutoff: boolean) => void,
  invalidate: () => void) {
  const root = get('arrangement')
  const ruler = mountRuler(seek, invalidate)
  const updateKeys = mountKeys(seek)
  let selected = session.selected
  let lastStep = -1
  let lastBar = -1
  function row(track: Voice, i: number) {
    const color = palette[i % palette.length]
    const channel = mix.channels[i]
    const header = create('div', 'track')
    const lane = create('div', 'lane')
    header.dataset.trackId = track.id
    header.style.setProperty('--tint', color)
    lane.style.setProperty('--tint', color)
    const name = button(track.name, track.name, () => select(i))
    name.className = 'track-name'
    name.prepend(create('span', '', pad(i + 1)))
    const mute = button('M', 'Mute ' + track.name, () => {
      channel.muted = !channel.muted
      updateMix()
    })
    const solo = button('S', 'Solo ' + track.name, () => {
      channel.solo = !channel.solo
      updateMix()
    })
    const slider = create('input')
    slider.type = 'range'
    slider.setAttribute('aria-label', track.name + ' monitor level')
    slider.oninput = () => {
      channel.gain = slider.valueAsNumber / 100
      updateMix()
    }
    const level = create('output')
    header.append(name, mute, solo, slider, level)
    const canvas = create('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    lane.append(canvas)
    const clips = Array.from({ length: bars }, (_, index) => {
      const clip = button('', `Cue ${track.name}, bar ${index + 1}`, () => {
        select(i)
        seek(index)
      })
      clip.dataset.clipId = track.clips[index]
      if (track.events.some(e => Math.floor(e.start) === index)) clip.classList.add('filled')
      lane.append(clip)
      return clip
    })
    root.append(header, lane)
    const observer = new ResizeObserver(() => paint(canvas, track, color))
    observer.observe(canvas)
    return { name, header, lane, clips, mute, solo, slider, level, observer }
  }

  let rows: ReturnType<typeof row>[] = []
  function rebuild() {
    for (const { observer, header, lane } of rows) {
      observer.disconnect()
      header.remove()
      lane.remove()
    }
    const { tracks } = session.project
    get('count').textContent = pad(tracks.length)
    root.style.setProperty('--tracks', String(tracks.length))
    rows = tracks.map(row)
    select(session.selected)
    updateMix()
  }

  function select(index: number, focusCutoff = false) {
    selected = index
    session.select(index)
    lastStep = -1
    const track = session.project.tracks[index]
    get('number').textContent = pad(index + 1)
    get('number').style.color = palette[index % palette.length]
    get('name').textContent = track.name
    rows.forEach((row, i) => {
      pressed(row.name, i === selected)
      row.header.classList.toggle('selected', i === selected)
    })
    lastBar = -1
    selectDevice(index, focusCutoff)
    invalidate()
  }

  function updateMix() {
    rows.forEach((row, i) => {
      const { gain, muted, solo } = mix.channels[i]
      row.slider.max = (session.project.tracks[i].controls.gain?.value ?? 1) > 1 || gain > 1 ? '150' : '100'
      row.slider.valueAsNumber = Math.round(gain * 100)
      row.slider.style.setProperty('--gain', row.slider.valueAsNumber / Number(row.slider.max) * 100 + '%')
      row.level.textContent = gain ? (20 * Math.log10(gain)).toFixed(1) + ' dB' : '−∞ dB'
      row.lane.classList.toggle('quiet', !mix.audible(i))
      pressed(row.mute, muted)
      pressed(row.solo, solo)
    })
    refresh()
  }

  rebuild()
  return {
    select, rebuild,
    reset() {
      mix.reset()
      updateMix()
    },
    render(position: number) {
      const time = ruler(position)
      const step = Math.floor(time * steps)
      if (step !== lastStep) {
        lastStep = step
        updateKeys(session.project.tracks[selected], time)
      }
      if (lastBar !== Math.floor(time)) {
        lastBar = Math.floor(time)
        rows.forEach((row, i) => row.clips.forEach((clip, bar) =>
          clip.classList.toggle('selected', i === selected && bar === lastBar)))
      }
      return time
    },
  }
}
