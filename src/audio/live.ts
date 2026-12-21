import { getAudioContext, getSound, registerSound, setMaxPolyphony, superdough } from '@strudel/webaudio'
import { openDuckTarget } from './duck.ts'

/** Voices SuperDough plays at once in the arrangement. Live notes add to this rather than take from it. */
export const polyphony = 48
// SuperDough schedules a voice's whole envelope when it starts, for a length it knows in advance. A key held live has
// no length yet, so a live note starts the track's own sound with a long hold, behind a gain of its own, and its
// release fades that gain over the track's release. Everything after the voice, from filters to the orbit's effects
// and the master, is SuperDough's, as in playback.
const hold = 30
// Time to find the sound and build its nodes, as the scheduler's own lead does.
const lead = 0.02
// The name has a hyphen, so no own sample can take it.
const key = 'crust-live'

type Voice = { oneShot: boolean, gate?: GainNode, stop?(time: number): void, fading?: number }
const voices = new Map<number, Voice>()
let next = 1
let registered = false
// SuperDough frees a voice's slot only once its full length is over, which for a held note is the long hold. Until
// then each one raises the limit, so a held note never makes room by cutting a note of the arrangement.
let reserved = 0

// An export takes SuperDough's context, and with it every voice. Timers from before it change nothing.
let generation = 0

function reserve(seconds: number) {
  reserved++
  setMaxPolyphony(polyphony + reserved)
  const at = generation
  setTimeout(() => {
    if (at !== generation) return
    reserved--
    setMaxPolyphony(polyphony + reserved)
  }, (seconds + 1) * 1000)
}

/** Forget every live voice and its reserved slot, before an export closes the context they play in. */
export function forgetVoices() {
  voices.clear()
  reserved = 0
  generation++
}

function register() {
  if (registered) return
  registered = true
  registerSound(key, async (time, value, onended, cps) => {
    const id = value.liveId as number
    const voice = voices.get(id)
    const sound = getSound(String(value.liveSound))
    if (!voice || !sound) {
      voices.delete(id)
      return undefined
    }
    const { liveSound, liveId, ...rest } = value
    const inner = { ...rest, s: liveSound }
    const handle = await sound.onTrigger(time, inner, () => {
      voices.delete(id)
      onended()
    }, cps)
    if (!handle) {
      voices.delete(id)
      return undefined
    }
    const gate = new GainNode(getAudioContext())
    handle.node.connect(gate)
    voice.gate = gate
    voice.stop = handle.stop
    // A key released, or a panic, before the sound was ready.
    if (voice.fading !== undefined) fade(voice, voice.fading)
    return { node: gate, nodes: handle.nodes, stop: handle.stop }
  }, { type: 'synth', prebake: false })
}

function fade(voice: Voice, seconds: number) {
  voice.fading = seconds
  const { gate, stop } = voice
  if (!gate) return
  const now = getAudioContext().currentTime
  gate.gain.cancelScheduledValues(now)
  gate.gain.setValueAtTime(gate.gain.value, now)
  gate.gain.linearRampToValueAtTime(0, now + seconds)
  stop?.(now + seconds + 0.05)
}

/**
 * Start a note with a track's sound and calls, as one Strudel value. Returns an ID for its release and the time on the
 * audio clock it starts. A one-shot, such as a drum or a sample without a release, plays as a step of the arrangement
 * would and ignores its release.
 */
export function noteOn(value: Record<string, unknown>, cps: number, oneShot: boolean) {
  register()
  const id = next++
  voices.set(id, { oneShot })
  const length = oneShot ? 1 / (16 * cps) : hold
  if (!oneShot) reserve(length + Number(value.release ?? 0))
  else setMaxPolyphony(polyphony + reserved)
  openDuckTarget(value as Parameters<typeof openDuckTarget>[0])
  const time = getAudioContext().currentTime + lead
  superdough({ ...value, s: key, liveSound: value.s, liveId: id }, time, length, cps, 0)
    .catch(() => voices.delete(id))
  return { id, time }
}

/** Release a held note over its track's release, in seconds. */
export function noteOff(id: number, release: number) {
  const voice = voices.get(id)
  if (!voice || voice.oneShot || voice.fading !== undefined) return
  fade(voice, Math.max(0.01, release))
}

/** Fade every live note at once, one-shots too, for All notes off or when the page hides. */
export function allNotesOff() {
  for (const voice of voices.values()) if (voice.fading === undefined || voice.fading > 0.05) fade(voice, 0.05)
}

/** The audio clock live notes run on. */
export const audioTime = () => getAudioContext().currentTime

/** Whether a live note still sounds, so the meters keep moving while the transport is stopped. */
export function sounding() {
  return voices.size > 0
}
