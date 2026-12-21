import { getAudioContext, superdough } from '@strudel/webaudio'
import { audioTimeOf } from '../audio/live.ts'
import {
  canRecord, capture, closeInput, inputProblem, listInputs, measureLatency, openInput, reportedLatency, type Capture,
} from '../audio/mic.ts'
import type { Clicks } from '../audio/output.ts'
import type { Transport } from '../audio/transport.ts'
import { encodeWav } from '../export/wav.ts'
import { cutTake, loudest, takeDepth, takeRoom } from '../live/voice.ts'
import type { Session } from '../session/session.ts'
import { safeName, save } from '../storage/files.ts'
import { create, get } from './dom.ts'
import type { Samples } from './samples.ts'

export interface VoicePreferences {
  /** Bars an audio take records. */
  voiceBars: number
  /** Milliseconds from the mix through the speakers and back in through the input. Null takes what the browser reports. */
  voiceLatency: number | null
  /** The input that latency belongs to. Another input takes what the browser reports until it is measured or set. */
  voiceLatencyInput: string
  /** The input chosen last, if this browser still has it. */
  voiceInput: string
  /** A click on every beat of an audio take, not only in the count-in. */
  voiceClick: boolean
}

export interface VoiceActions {
  transport: Transport
  audio: { unlock(): Promise<void>, setClicks(clicks: Clicks): void, timeAt(cycle: number): number | undefined }
  samples: Pick<Samples, 'addTake' | 'room'>
  prefs: VoicePreferences
  savePrefs(): void
  say(text: string): void
  /** A message that stays, with a button that acts on it. */
  offer(text: string, label: string, run: () => void): void
  report(error: unknown): void
  studio(): boolean
  /** Stop playback and put the cue on a bar. */
  cue(at: number): void
  /** A take of notes ends before an audio take is set up. */
  before(): void
}

type Take = {
  /** The project the take belongs to, counted up each time another one opens. */
  project: number
  title: string
  from: number
  bars: number
  cps: number
  length: number
  /** Seconds the input lags the mix, by the measurement or the slider. */
  latency: number
  input: Input
  recording: Capture
  /** When the take's first bar plays on the audio clock, once playback has scheduled a note. */
  start?: number
}

// The input and the one source the meter, a measurement and a take all listen to.
type Input = { stream: MediaStream, source: MediaStreamAudioSourceNode }

function release(input: Input | undefined) {
  if (!input) return
  input.source.disconnect()
  closeInput(input.stream)
}

const maxLatency = 400
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/**
 * Audio takes from the microphone or an interface. After a bar of clicks the take records a set number of bars at
 * the project's tempo. It is cut by the audio clock, moved back by the input's latency, and becomes a sample on a new
 * track that plays it from the bar where it started. Nothing is played back or sent anywhere.
 */
export function mountVoice(session: Session, actions: VoiceActions) {
  const { transport, audio, prefs } = actions
  const dialog = get<HTMLDialogElement>('voice-dialog')
  const form = get<HTMLFormElement>('voice-form')
  const summary = get('voice-summary')
  const select = get<HTMLSelectElement>('voice-input')
  const level = get('voice-level').querySelector('i')!
  const barsInput = get<HTMLInputElement>('voice-bars')
  const latencyInput = get<HTMLInputElement>('voice-latency')
  const latencyValue = get('voice-latency-value')
  const measureButton = get<HTMLButtonElement>('voice-measure')
  const click = get<HTMLInputElement>('voice-click')
  const status = get('voice-state')
  const retry = get<HTMLButtonElement>('voice-retry')
  const downloadButton = get<HTMLButtonElement>('voice-download')
  const recordButton = get<HTMLButtonElement>('voice-record')

  let take: Take | undefined
  let closing: Promise<void> | undefined
  let project = 0
  // Frames do not run in a hidden tab, and a take still has to end with playback there.
  let watch: ReturnType<typeof setInterval> | undefined
  // The input while the dialog is open. A take keeps it open until it is cut.
  let input: Input | undefined
  let unlocking: Promise<void> | undefined
  let from = 0
  let estimate = 0
  let measuring = false
  let request = 0
  let meter: { analyser: AnalyserNode, source: AudioNode, frame: number } | undefined
  let last: { blob: Blob, name: string } | undefined

  function state(text: string, failed = false) {
    status.textContent = text
    retry.hidden = !failed
  }

  function problem() {
    if (!actions.studio()) return 'Switch to Studio to record.'
    if (session.dirty) return 'Apply or revert the Code draft to record.'
    if (session.project.tracks.length >= 8) return 'A project holds up to eight tracks. Remove one to record a take.'
    return undefined
  }

  function room() {
    const settings = input?.stream.getAudioTracks()[0]?.getSettings()
    return takeRoom({
      from, length: session.project.length, cps: session.project.cps, sampleRate: getAudioContext().sampleRate,
      channels: settings?.channelCount ?? 2, kept: actions.samples.room(),
    })
  }

  const device = () => input?.stream.getAudioTracks()[0]?.getSettings().deviceId ?? ''
  const own = () => prefs.voiceLatency !== null && prefs.voiceLatencyInput === device() ? prefs.voiceLatency : undefined
  const latency = () => Math.max(0, Math.min(maxLatency, Math.round(own() ?? estimate * 1000)))

  function setLatency(value: number) {
    prefs.voiceLatency = Math.max(0, Math.min(maxLatency, Math.round(value)))
    prefs.voiceLatencyInput = device()
    actions.savePrefs()
  }

  function paint() {
    if (!dialog.open) return
    const refused = problem()
    const fits = room()
    const bars = Math.max(1, Math.min(fits.bars || 1, Math.round(prefs.voiceBars) || 1))
    summary.textContent = `From bar ${from + 1}, after a bar of clicks, into a new track.`
    barsInput.max = String(Math.max(1, fits.bars))
    if (document.activeElement !== barsInput) barsInput.value = String(bars)
    latencyInput.value = String(latency())
    latencyValue.textContent = `${latency()} ms` + (own() === undefined ? ', reported by the browser' : '')
    click.checked = prefs.voiceClick
    measureButton.disabled = !input || measuring
    select.disabled = measuring
    recordButton.textContent = `Record ${plural(bars, 'bar')}`
    const blocked = refused ?? fits.problem ?? (closing ? 'The last take is still being saved.' : undefined)
    recordButton.disabled = !input || measuring || !!blocked
    if (blocked && input && !measuring) state(blocked)
    downloadButton.hidden = !last
  }

  function listen() {
    stopMeter()
    if (!input) return
    const { source } = input
    const analyser = new AnalyserNode(source.context, { fftSize: 1024 })
    source.connect(analyser)
    const data = new Float32Array(analyser.fftSize)
    const current = { analyser, source, frame: 0 }
    const tick = () => {
      analyser.getFloatTimeDomainData(data)
      let peak = 0
      for (const value of data) peak = Math.max(peak, Math.abs(value))
      level.style.transform = `scaleX(${Math.max(0, Math.min(1, 1 + Math.log10(peak || 1e-9) / 3))})`
      level.classList.toggle('clip', peak >= 0.99)
      current.frame = requestAnimationFrame(tick)
    }
    current.frame = requestAnimationFrame(tick)
    meter = current
  }

  function stopMeter() {
    if (!meter) return
    cancelAnimationFrame(meter.frame)
    meter.source.disconnect(meter.analyser)
    meter = undefined
    level.style.transform = 'scaleX(0)'
  }

  async function fill(chosen: string | undefined) {
    const inputs = await listInputs()
    const options = inputs.map(item => Object.assign(create('option', '', item.label), { value: item.id }))
    if (!options.length) options.push(Object.assign(create('option', '', 'Default input'), { value: '' }))
    select.replaceChildren(...options)
    select.value = inputs.some(item => item.id === chosen) ? chosen! : options[0].value
  }

  /** Open an input: the one asked for, the last one chosen, or the browser's default when that one is gone. */
  async function connect(device = prefs.voiceInput) {
    const current = ++request
    stopMeter()
    release(input)
    input = undefined
    state('Waiting for the microphone…')
    paint()
    try {
      let next: MediaStream
      try {
        next = await openInput(device || undefined)
      } catch (error) {
        const name = (error as { name?: unknown }).name
        if (!device || (name !== 'OverconstrainedError' && name !== 'NotFoundError')) throw error
        next = await openInput()
      }
      await unlocking
      if (current !== request || !dialog.open) return closeInput(next)
      input = { stream: next, source: new MediaStreamAudioSourceNode(getAudioContext(), { mediaStream: next }) }
      const id = next.getAudioTracks()[0]?.getSettings().deviceId
      estimate = reportedLatency(getAudioContext(), next)
      await fill(id)
      if (current !== request) return
      listen()
      state('Crust does not play the input back. Wear headphones to hear the project while you record.')
    } catch (error) {
      if (current === request) state(inputProblem(error), true)
    }
    paint()
  }

  function open() {
    actions.before()
    if (take || closing) return actions.say('Wait for the take to be saved, then record another.')
    from = Math.max(0, Math.min(session.project.length - 1, Math.floor(transport.position() + 1e-9)))
    if (!canRecord()) {
      select.replaceChildren(Object.assign(create('option', '', 'No input'), { value: '' }))
      dialog.showModal()
      state('Recording audio needs a browser that can use the microphone, on a secure page.')
      return paint()
    }
    // Opening comes from a click, which lets the audio start, so the meter moves at once.
    unlocking = audio.unlock().catch(actions.report)
    dialog.showModal()
    void connect()
  }

  dialog.onclose = () => {
    request++
    stopMeter()
    release(input)
    input = undefined
    measuring = false
  }

  // Clicks for a measurement take the same way as the music, through the master and the monitor.
  function clickAt(time: number) {
    void superdough({ s: 'sine', note: 95, gain: 1, attack: 0.001, decay: 0.04, sustain: 0, release: 0.01, orbit: 15 },
      time, 0.05, session.project.cps, 0).catch(() => {})
  }

  async function measure() {
    if (!input || measuring) return
    // The music would drown the clicks.
    if (transport.state !== 'idle') transport.stop(transport.position())
    const current = input
    measuring = true
    state('Listening for the clicks…')
    paint()
    try {
      await audio.unlock()
      const delay = await measureLatency(current.source, clickAt)
      if (!dialog.open || input !== current) return
      if (delay === undefined || delay * 1000 > maxLatency) {
        state('Crust did not hear the clicks clearly. Play them through speakers, turn the volume up and try again.')
      } else {
        setLatency(delay * 1000)
        state(`Measured ${latency()} ms. Now wear headphones to record.`)
      }
    } catch (error) {
      state(error instanceof Error ? error.message : 'The measurement failed. Try again.')
    } finally {
      measuring = false
      paint()
    }
  }

  async function record() {
    const refused = problem() ?? (input ? undefined : 'Choose an input first.')
    if (refused) return state(refused)
    const fits = room()
    if (fits.bars < 1) return state(fits.problem ?? 'There is no room for a take.')
    const bars = Math.max(1, Math.min(fits.bars, Math.round(prefs.voiceBars) || 1))
    const kept = input!
    const seconds = latency() / 1000
    // The take keeps the input open after the dialog closes.
    input = undefined
    dialog.close()
    let recording: Capture
    try {
      await audio.unlock()
      recording = await capture(kept.source)
    } catch (error) {
      release(kept)
      return actions.report(error)
    }
    actions.cue(from)
    const current: Take = {
      project, title: session.project.title, from, bars, cps: session.project.cps, length: session.project.length,
      latency: seconds, input: kept, recording,
    }
    take = current
    clearInterval(watch)
    watch = setInterval(render, 250)
    audio.setClicks(prefs.voiceClick ? 'all' : 'count')
    if (await transport.record(from + bars) || take !== current) return
    take = undefined
    clearInterval(watch)
    audio.setClicks('off')
    recording.stop()
    release(kept)
  }

  function download() {
    if (last) save(last.name, last.blob)
  }

  function keepFile(blob: Blob, title: string, text: string) {
    last = { blob, name: `${safeName(title)} take.wav` }
    actions.offer(text, 'Download take', download)
  }

  async function close(current: Take, stamp: number | undefined, reason: string | undefined, hurry: boolean) {
    const { recording, start, cps } = current
    try {
      const stopped = stamp === undefined ? Infinity : audioTimeOf(stamp)
      const seconds = start === undefined ? 0 : Math.min(current.bars / cps, stopped - start)
      if (start === undefined || seconds < 0.05) return actions.say('Recording stopped during the count-in, so nothing changed.')
      const rate = recording.sampleRate
      const first = Math.round((start + current.latency) * rate)
      const length = Math.round(seconds * rate)
      // Before an export takes the audio, the take keeps what has arrived.
      if (hurry) recording.stop()
      await recording.until(first + length, hurry ? 0.5 : current.latency + 2)
      const cut = cutTake(recording.chunks, first, length, rate)
      if (loudest(cut) < 1e-4) return actions.say('The take is silent, so nothing changed. Check the input under Record audio.')
      const blob = new Blob([encodeWav(cut, takeDepth)], { type: 'audio/wav' })
      const changed = reason ?? (current.project !== project ? 'another project opened'
        : session.project.cps !== cps ? 'the tempo changed while recording'
        : session.project.length !== current.length ? 'the project length changed while recording' : undefined)
      if (changed) return keepFile(blob, current.title, `The take was not added, because ${changed}.`)
      try {
        const name = await actions.samples.addTake(blob, length / rate, current.from)
        const bars = Math.round(seconds * cps * 10) / 10
        actions.say(`Recorded ${plural(bars, 'bar')} on ${name}, from bar ${current.from + 1}.`)
      } catch (error) {
        keepFile(blob, current.title, `The take was not added. ${error instanceof Error ? error.message : ''}`.trim())
      }
    } finally {
      recording.stop()
      release(current.input)
    }
  }

  /**
   * End the take and keep it, cut where it was stopped. Without a time it ran to its end. A reason keeps the file
   * out of the project and offers it as a download instead.
   */
  function finish(stamp?: number, reason?: string, hurry = false) {
    const current = take
    if (!current) return
    take = undefined
    clearInterval(watch)
    audio.setClicks('off')
    transport.unlimit()
    closing = close(current, stamp, reason, hurry).catch(actions.report).finally(() => {
      closing = undefined
      paint()
    })
  }

  /** Stop a take from the Rec button or a key: playback stops and the cue goes back to where the take began. */
  function stop(stamp?: number) {
    const current = take
    if (!current) return
    finish(stamp ?? performance.now())
    actions.cue(current.from)
  }

  /** Called on every frame of playback: ties the take to the audio clock, and ends it with playback. */
  function render() {
    if (!take) return
    take.start ??= audio.timeAt(take.from)
    if (transport.state !== 'idle') return
    const { from: bar } = take
    finish()
    actions.cue(bar)
  }

  form.onsubmit = event => {
    event.preventDefault()
    void record()
  }
  get('cancel-voice').onclick = () => dialog.close()
  select.onchange = () => {
    prefs.voiceInput = select.value
    actions.savePrefs()
    void connect(select.value)
  }
  retry.onclick = () => void connect()
  barsInput.onchange = () => {
    const value = Math.round(Number(barsInput.value))
    if (Number.isFinite(value) && value >= 1) prefs.voiceBars = value
    actions.savePrefs()
    paint()
  }
  latencyInput.oninput = () => {
    setLatency(Number(latencyInput.value))
    paint()
  }
  measureButton.onclick = () => void measure()
  click.onchange = () => {
    prefs.voiceClick = click.checked
    actions.savePrefs()
  }
  downloadButton.onclick = download
  navigator.mediaDevices?.addEventListener('devicechange', () => {
    if (dialog.open && input) void fill(input.stream.getAudioTracks()[0]?.getSettings().deviceId)
  })

  return {
    open, render, finish, stop,
    /** Another project opened: a take, also one still being saved, stays out of it and is offered as a download. */
    cancel() {
      project++
      finish(performance.now(), 'another project opened')
    },
    /** Before an export takes the audio context: keep the take with what has arrived. */
    release: () => finish(performance.now(), undefined, true),
    get active() { return !!take },
  }
}

export type Voice = ReturnType<typeof mountVoice>
