import { stack } from '@strudel/core'
import { renderPattern } from '../audio/render.ts'
import { describeMaster, isFlat, type Master } from '../audio/master.ts'
import { stemPattern, type Score, type Voice } from '../audio/score.ts'
import { encodeFlac } from '../export/flac.ts'
import { encodeMidi } from '../export/midi.ts'
import { encodeMp3 } from '../export/mp3.ts'
import { midiTracks } from '../export/notes.ts'
import { canEncodeOpus, encodeOpus, opusRate } from '../export/opus.ts'
import { encodeWav, normalize, peak, type Audio, type Depth } from '../export/wav.ts'
import type { Session } from '../session/session.ts'
import { orbitOf } from '../project/orbits.ts'
import { sampleOf } from '../project/sounds.ts'
import { safeName, save } from '../storage/files.ts'
import { create, get } from './dom.ts'

export type Format = 'wav' | 'flac' | 'mp3' | 'opus' | 'midi'
export type Content = 'mix' | 'stems' | 'track'

export interface ExportActions {
  /** Stop playback and close the live audio context before rendering. */
  release(): Promise<void>
  /** The master set in the mixer. */
  master(): Master
  /** Load the sampled instruments of these tracks, asking first if needed. False when they are not ready. */
  sounds(tracks: readonly Voice[]): Promise<boolean>
}

const qualities: Record<Format, [string, string][]> = {
  wav: [['24', '24-bit'], ['16', '16-bit'], ['32', '32-bit float']],
  flac: [['24', '24-bit'], ['16', '16-bit']],
  mp3: [['320', '320 kbps'], ['256', '256 kbps'], ['192', '192 kbps'], ['128', '128 kbps']],
  opus: [['192', '192 kbps'], ['160', '160 kbps'], ['128', '128 kbps'], ['96', '96 kbps']],
  midi: [],
}
const extensions: Record<Format, string> = { wav: 'wav', flac: 'flac', mp3: 'mp3', opus: 'opus', midi: 'mid' }
// Firefox on Linux looks inside an Ogg file and would save it as .ogx, unless it is plain data.
const types: Record<Format, string> = {
  wav: 'audio/wav', flac: 'audio/flac', mp3: 'audio/mpeg', opus: 'application/octet-stream', midi: 'audio/midi',
}

async function encode(format: Format, audio: Audio, quality: number) {
  if (format === 'wav') return encodeWav(audio, quality as Depth)
  if (format === 'flac') return encodeFlac(audio, quality as 16 | 24)
  if (format === 'mp3') return encodeMp3(audio, quality)
  return encodeOpus(audio, quality * 1000)
}

function seconds(value: number) {
  const minutes = Math.floor(value / 60)
  return `${minutes}:${String(Math.round(value % 60)).padStart(2, '0')}`
}

// Export renders the applied source: every track, without monitor mute, solo or level.
export function mountExport(session: Session, actions: ExportActions) {
  const dialog = get<HTMLDialogElement>('export-dialog')
  const form = get<HTMLFormElement>('export-form')
  const format = get<HTMLSelectElement>('export-format')
  const quality = get<HTMLSelectElement>('export-quality')
  const rate = get<HTMLSelectElement>('export-rate')
  const content = get<HTMLSelectElement>('export-content')
  const loops = get<HTMLInputElement>('export-loops')
  const tail = get<HTMLInputElement>('export-tail')
  const normal = get<HTMLInputElement>('export-normalize')
  const mastered = get<HTMLInputElement>('export-master')
  const summary = get('export-summary')
  const progress = get<HTMLProgressElement>('export-progress')
  const status = get('export-status')
  const start = get<HTMLButtonElement>('start-export')
  const fields = get<HTMLFieldSetElement>('export-fields')
  const opus = format.querySelector<HTMLOptionElement>('option[value=opus]')!
  let running: AbortController | undefined

  void canEncodeOpus().then(ok => {
    opus.disabled = !ok
    if (!ok) opus.textContent = 'Ogg Opus (not supported in this browser)'
  })

  const audioOnly = () => [...form.querySelectorAll<HTMLElement>('[data-audio]')]

  // An export renders at most 128 bars, so a longer project offers fewer loops.
  const mostLoops = () => Math.max(1, Math.floor(128 / session.project.length))
  const loopCount = () => Math.max(1, Math.min(mostLoops(), Math.round(Number(loops.value)) || 1))

  function update() {
    const kind = format.value as Format
    const choices = qualities[kind]
    if ([...quality.options].map(o => o.value).join() !== choices.map(c => c[0]).join()) {
      quality.replaceChildren(...choices.map(([value, label]) => {
        const option = create('option', '', label)
        option.value = value
        return option
      }))
    }
    const midi = kind === 'midi'
    for (const item of audioOnly()) item.hidden = midi
    if (kind === 'opus') rate.value = String(opusRate)
    rate.disabled = kind === 'opus'
    const track = session.project.tracks[session.selected]
    const option = (value: Content) => content.querySelector<HTMLOptionElement>(`option[value=${value}]`)!
    option('mix').textContent = midi ? 'All tracks' : 'Full mix'
    option('track').textContent = `Selected track${track ? ` (${track.name})` : ''}`
    option('stems').hidden = midi
    if (midi && content.value === 'stems') content.value = 'mix'
    normal.disabled = content.value === 'stems'
    // Stems skip the master, so they add up to the mix as Strudel plays it.
    const master = actions.master()
    mastered.disabled = content.value === 'stems'
    get('export-master-state').textContent = describeMaster(master)
    get('export-master-note').textContent = content.value === 'stems' ? 'Stems skip the master.'
      : !mastered.checked || isFlat(master) ? 'The file sounds exactly as Strudel plays the source.'
        : 'The master from the mixer shapes the file. The .strudel source does not carry it.'
    loops.max = String(mostLoops())
    const count = loopCount()
    const bars = count * session.project.length
    const length = bars / session.project.cps + (midi ? 0 : Number(tail.value) || 0)
    summary.textContent = `${bars} bars at ${session.project.bpm} BPM · ${seconds(length)}`
  }

  form.oninput = update
  form.onchange = update

  function finish(message = '') {
    running = undefined
    progress.hidden = true
    start.disabled = false
    fields.disabled = false
    status.textContent = message
  }

  async function run() {
    const project: Score = session.project
    const kind = format.value as Format
    const scope = content.value as Content
    const cycles = loopCount() * project.length
    const tracks = scope === 'track' ? [project.tracks[session.selected]] : project.tracks
    const title = safeName(project.title)
    if (kind === 'midi') {
      const name = scope === 'track' ? `${title} - ${tracks[0].name}` : title
      const data = encodeMidi(project.title, project.bpm, midiTracks({ tracks }, cycles))
      save(name + '.mid', new Blob([data], { type: types.midi }))
      return 'Exported MIDI.'
    }
    // A selected-track export also plays the tracks that duck it, silently, so their sounds must load too.
    const orbit = orbitOf(tracks[0])
    const heard = scope !== 'track' ? project.tracks
      : project.tracks.filter(track => track === tracks[0] || track.controls.duckorbit?.value === orbit)
    if (heard.some(track => sampleOf(track.synth))) status.textContent = 'Loading sampled instruments…'
    if (!await actions.sounds(heard)) throw new Error('Load the sampled instruments to export them, or give their tracks a synth.')
    status.textContent = ''
    const level = Number(quality.value)
    const jobs = scope === 'mix'
      ? [{ name: title, pattern: stack(...tracks.map(track => track.pattern)) }]
      : tracks.map((track, i) => ({
        name: scope === 'track' ? `${title} - ${track.name}` : `${String(i + 1).padStart(2, '0')} ${safeName(track.name)}`,
        pattern: stemPattern(project.tracks, project.tracks.indexOf(track)),
      }))
    const signal = running!.signal
    await actions.release()
    const files: { name: string, data: Uint8Array<ArrayBuffer> }[] = []
    let clipped = false
    for (const [index, job] of jobs.entries()) {
      status.textContent = jobs.length > 1 ? `Rendering ${job.name}…` : 'Rendering…'
      let audio = await renderPattern(job.pattern, {
        cps: project.cps, cycles, tail: Math.max(0, Math.min(10, Number(tail.value) || 0)),
        sampleRate: Number(rate.value), signal,
        master: mastered.checked && scope !== 'stems' ? actions.master() : undefined,
        progress: done => { progress.value = (index + done * 0.8) / jobs.length },
      })
      signal.throwIfAborted()
      if (normal.checked && scope !== 'stems') audio = normalize(audio)
      else if (peak(audio) > 1 && !(kind === 'wav' && level === 32)) clipped = true
      status.textContent = 'Encoding…'
      files.push({ name: `${job.name}.${extensions[kind]}`, data: await encode(kind, audio, level) })
      progress.value = (index + 1) / jobs.length
    }
    signal.throwIfAborted()
    if (scope === 'stems') {
      const { zipSync } = await import('fflate')
      // Audio barely compresses, so store the files as they are.
      const zip = zipSync(Object.fromEntries(files.map(file => [file.name, [file.data, { level: 0 }]])))
      save(`${title} stems.zip`, new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }))
    } else {
      save(files[0].name, new Blob([files[0].data], { type: types[kind] }))
    }
    const done = scope === 'stems' ? `Exported ${files.length} stems.` : 'Exported.'
    return clipped ? `${done} Peaks went above 0 dBFS and were clipped. Turn on Normalize or use 32-bit float WAV.` : done
  }

  form.onsubmit = event => {
    event.preventDefault()
    if (running) return
    running = new AbortController()
    start.disabled = true
    fields.disabled = true
    progress.hidden = false
    progress.value = 0
    run().then(message => finish(message), error => {
      if (running?.signal.aborted) return finish('Export cancelled.')
      console.error(error)
      finish(error instanceof Error ? error.message : 'Could not export.')
    })
  }

  function cancel() {
    running?.abort()
  }

  get('cancel-export').onclick = () => {
    if (running) cancel()
    else dialog.close()
  }
  dialog.addEventListener('cancel', event => {
    if (!running) return
    event.preventDefault()
    cancel()
  })

  function open() {
    status.textContent = ''
    update()
    dialog.showModal()
  }

  return { open, get running() { return !!running } }
}
