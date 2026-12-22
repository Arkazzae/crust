import captureUrl from './capture.worklet.ts?worker&url'
import { agreedDelay, clickDelays, cutTake, mono, type Chunk } from '../live/voice.ts'

/**
 * The microphone or an audio interface, for audio takes. The input is never played back, and what it hears stays
 * in this browser.
 */

/** Whether this browser can record: microphone access and audio worklets, which need a secure page. */
export function canRecord() {
  return isSecureContext && !!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode === 'function'
}

/** The raw input. The processing that suits calls would cancel the clicks a measurement listens for and ride the level. */
export function openInput(device?: string) {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      ...device ? { deviceId: { exact: device } } : {},
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  })
}

/**
 * An open input as a source that never rests. Safari resumes a source that nothing listened to with a longer delay, so
 * between a measurement and the take it stays connected to the speakers, through a gain of zero.
 */
export function inputSource(context: AudioContext, stream: MediaStream) {
  const source = new MediaStreamAudioSourceNode(context, { mediaStream: stream })
  source.connect(new GainNode(context, { gain: 0 })).connect(context.destination)
  return source
}

export function closeInput(stream: MediaStream | undefined) {
  for (const track of stream?.getTracks() ?? []) track.stop()
}

/** The inputs this browser offers. Their names show once the page may use one of them. */
export async function listInputs() {
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.filter(device => device.kind === 'audioinput' && device.deviceId)
    .map((device, i) => ({ id: device.deviceId, label: device.label || `Input ${i + 1}` }))
}

export function inputProblem(error: unknown) {
  const name = (error as { name?: unknown } | undefined)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'This browser does not let Crust use the microphone. Allow it in the site settings, then try again.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone or audio input was found. Connect one, then try again.'
  if (name === 'NotReadableError' || name === 'AbortError') {
    return 'The input is busy or unavailable. Close other apps that use it, then try again.'
  }
  return 'The input could not open. Try again, or choose another one.'
}

/** Seconds from a note leaving the mix to its sound coming back from the input, as far as the browser reports them. */
export function reportedLatency(context: AudioContext, stream: MediaStream) {
  const settings = stream.getAudioTracks()[0]?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined
  return (context.outputLatency || 0) + (context.baseLatency || 0) + (settings?.latency || 0)
}

const loaded = new WeakMap<BaseAudioContext, Promise<void>>()

/**
 * Copy what the input hears from now until stop, each block tagged with its frame on the audio clock. The meter, a
 * measurement and a take share one source, so the latency measured is the one the take has.
 */
export async function capture(source: MediaStreamAudioSourceNode) {
  const context = source.context as AudioContext
  // An export swaps the context, so the processor loads into each one that records.
  let loading = loaded.get(context)
  if (!loading) {
    loading = context.audioWorklet.addModule(captureUrl)
    loaded.set(context, loading)
    loading.catch(() => loaded.delete(context))
  }
  await loading
  const node = new AudioWorkletNode(context, 'crust-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
  // The processor writes nothing to its output. It runs because the output leads to the speakers, through a
  // gain of zero, and it reaches neither the mix nor the meters.
  const silent = new GainNode(context, { gain: 0 })
  source.connect(node)
  node.connect(silent).connect(context.destination)
  const chunks: Chunk[] = []
  let end = 0
  let done = false
  const waiting = new Set<() => void>()
  node.port.onmessage = ({ data }: MessageEvent<Chunk | 'done'>) => {
    if (data === 'done') done = true
    else {
      chunks.push(data)
      end = data.frame + (data.channels[0]?.length ?? 0)
    }
    for (const wake of [...waiting]) wake()
  }
  let stopped = false

  return {
    chunks,
    sampleRate: context.sampleRate,
    /** Wait until the capture holds every frame before this one, or it stopped, or the time is up. */
    until(frame: number, seconds: number) {
      return new Promise<void>(resolve => {
        const check = () => {
          if (end < frame && !done) return
          clearTimeout(timer)
          waiting.delete(check)
          resolve()
        }
        const timer = setTimeout(() => {
          waiting.delete(check)
          resolve()
        }, seconds * 1000)
        waiting.add(check)
        check()
      })
    },
    /** Send what is held now, and stop. */
    stop() {
      if (stopped) return
      stopped = true
      node.port.postMessage('stop')
      // The input may have let go of every node already, when its dialog closed or another input was chosen.
      try {
        source.disconnect(node)
      } catch {
        // Nothing was connected.
      }
      node.disconnect()
      silent.disconnect()
    },
  }
}

export type Capture = Awaited<ReturnType<typeof capture>>

/**
 * Play clicks through the mix and listen for them, which measures the whole way from the mix through the speakers
 * and back in through the input. Seconds, or undefined when the clicks were not heard clearly.
 */
export async function measureLatency(source: MediaStreamAudioSourceNode, click: (time: number) => void) {
  const recording = await capture(source)
  const context = source.context
  try {
    const rate = context.sampleRate
    const window = 0.5
    const start = context.currentTime + 0.4
    const times = Array.from({ length: 6 }, (_, i) => start + i * 0.6)
    for (const time of times) click(time)
    const first = Math.round((start - 0.35) * rate)
    const last = Math.round((times.at(-1)! + window) * rate)
    await recording.until(last, times.at(-1)! - context.currentTime + window + 2)
    const signal = mono(cutTake(recording.chunks, first, last - first, rate, 0))
    return agreedDelay(clickDelays(signal, times.map(time => Math.round(time * rate) - first), Math.round(window * rate)), rate)
  } finally {
    recording.stop()
  }
}
