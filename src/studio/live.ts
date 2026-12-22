import { note as notePattern } from '@strudel/core'
import { allNotesOff, audioTimeOf, forgetVoices, noteOff, noteOn, sounding } from '../audio/live.ts'
import { atRest, type Voice } from '../audio/score.ts'
import { control } from '../devices/controls.ts'
import { deviceOf, isOn, sectionOn } from '../devices/devices.ts'
import { connectMidi, hasMidi, midiProblem, type Connection, type Input } from '../live/access.ts'
import {
  allOff, homeOctave, homeVelocity, inRange, isNoteKey, keyNote, keyVelocities, learnable, octaves, sustainPedal,
  type Message,
} from '../live/input.ts'
import { addLink, linkValue, readLinks, type Link } from '../live/links.ts'
import { noteName } from '../project/grid.ts'
import { playedEnvelope } from '../project/instruments.ts'
import { orbitOf, sizing } from '../project/orbits.ts'
import type { Parameter } from '../project/read.ts'
import { isOwnName } from '../project/samples.ts'
import { isHit, sampleOf } from '../project/sounds.ts'
import type { Session } from '../session/session.ts'
import { create, get, keyTarget } from './dom.ts'
import { onLearn, type LearnTarget } from './learn.ts'

/**
 * A note someone played live. The time is on the audio clock: the moment of the sound heard when the key went down or
 * came up, so a recording places the note where the player meant it.
 */
export type Played = { kind: 'on' | 'off', note: number, velocity: number, time: number, track: string }

export interface LivePreferences {
  /** The computer keys play notes. */
  keyboard: boolean
  /** A MIDI program change chooses a preset of the device on show. */
  programs: boolean
  /** Connect again on the next visit, if the browser still allows it without asking. */
  midi: boolean
  /** The MIDI input to play from. Without one, every input plays. */
  midiInput?: Input
}

export interface LiveActions {
  audio: { unlock(): Promise<void>, readonly live: boolean }
  playable(track: Voice): boolean
  /** Apply the preset at this place in the shown device's list, and say what happened. */
  program(number: number): string | undefined
  prefs: LivePreferences
  savePrefs(): void
  /** The project's links changed, so it saves. */
  linksChanged(): void
  /** A live note started, so the meters move while the transport is stopped. */
  sounding(): void
  report(error: unknown): void
}

type Held = { id: number, release: number, note: number, velocity: number, track: string, channel: number, sustained: boolean }
type Gesture = { link: Link, edit: ReturnType<Session['beginControl']>, value: number, timer?: ReturnType<typeof setTimeout> }

// Sustain held down past this, and a linked knob at rest this long, end a gesture.
const settle = 350

/** Play the selected track from MIDI devices or the computer keys, and link device controls to dials and faders. */
export function mountLive(session: Session, actions: LiveActions) {
  const { prefs } = actions
  const dialog = get<HTMLDialogElement>('live-dialog')
  const open = get<HTMLButtonElement>('live-open')
  const connect = get<HTMLButtonElement>('midi-connect')
  const state = get('midi-state')
  const inputs = get('midi-inputs')
  const inputField = get('midi-input-field')
  const inputChoice = get<HTMLSelectElement>('midi-input')
  const programs = get<HTMLInputElement>('midi-programs')
  const keyboard = get<HTMLInputElement>('computer-keys')
  const keysState = get('keys-state')
  const linkList = get('midi-links')
  const hint = get('live-hint')
  const hintText = get('live-hint-text')
  const hintCancel = get<HTMLButtonElement>('live-hint-cancel')
  const hintAction = get<HTMLButtonElement>('live-hint-action')

  let connection: Connection | undefined
  let connecting = false
  let problem = ''
  let links: Link[] = []
  let learning: (LearnTarget & { track: string, label: string }) | undefined
  let shift = 0
  let velocity: number = homeVelocity
  let hintTimer: ReturnType<typeof setTimeout> | undefined
  let warned = false
  let quiet = false
  let frame = 0
  const held = new Map<string, Held>()
  const pedal = new Set<number>()
  const gestures = new Map<string, Gesture>()
  const listeners = new Set<(played: Played) => void>()

  const trackLabel = (track: { name: string }, name: string) => name.startsWith(track.name) ? name : `${track.name}, ${name}`

  function say(text: string, sticky = false) {
    clearTimeout(hintTimer)
    hintText.textContent = text
    hintCancel.hidden = !sticky
    hintCancel.textContent = 'Cancel'
    hintAction.hidden = true
    hint.hidden = false
    if (!sticky) hintTimer = setTimeout(() => { hint.hidden = true }, 3200)
  }

  /** A message that stays until its button runs or it is dismissed. */
  function offer(text: string, label: string, run: () => void) {
    say(text, true)
    hintCancel.textContent = 'Dismiss'
    hintAction.textContent = label
    hintAction.hidden = false
    hintAction.onclick = () => {
      hint.hidden = true
      run()
    }
  }

  // A value as Strudel builds it for one note of the track, with the calls a dial may be previewing.
  function liveValue(index: number, note: number, level: number) {
    const track = session.project.tracks[index]
    let pattern = notePattern(note).velocity(level).s(session.soundOf(index))
    for (const key of Object.keys(track.controls) as Parameter[]) {
      if (key === 'fast' || key === 'slow') continue
      const value = session.controlAt(index, key)
      if (value !== undefined) pattern = pattern[key](value)
    }
    const value = { ...pattern.queryArc(0, 1)[0].value }
    return (sizing(session.audibleTracks, orbitOf(track)).length ? value : atRest(value)) as Record<string, unknown>
  }

  const sampled = (synth: string) => !!sampleOf(synth) || isOwnName(synth)
  const releaseOf = (index: number, synth: string) =>
    playedEnvelope((['attack', 'decay', 'sustain', 'release'] as const).map(key => session.controlAt(index, key)), sampled(synth))[3]
  // A drum, or a sample with no release, plays to its end as a step of the arrangement does.
  const oneShot = (index: number, synth: string) =>
    synth === 'sbd' || (sampled(synth) && session.controlAt(index, 'release') === undefined)

  async function ready() {
    if (actions.audio.live) return true
    // A MIDI message is no gesture, so the browser may keep audio off until the page is clicked once. After a click
    // audio is only slow to start, and the note waits for it as long as its key is down.
    const unlocked = actions.audio.unlock().catch(() => {})
    const timeout = new Promise(resolve => setTimeout(resolve, 600))
    await (navigator.userActivation?.hasBeenActive ? unlocked : Promise.race([unlocked, timeout]))
    if (actions.audio.live) return true
    say('Click anywhere in Crust once, so the browser lets it play sound.')
    return false
  }

  async function press(key: string, note: number, level: number, channel: number, stamp: number) {
    if (!inRange(note)) return
    const index = session.selected
    const track = session.project.tracks[index]
    if (!track) return
    if (!actions.playable(track)) {
      say(`${track.name} has no sound in this browser yet. Load its sound to play it live.`)
      return
    }
    lift(key)
    held.set(key, { id: -1, release: 0, note, velocity: level, track: track.id, channel, sustained: false })
    if (!await ready()) return held.delete(key)
    const entry = held.get(key)
    // Released while audio started, or replaced by a newer press of the same key.
    if (!entry || entry.id !== -1) return
    const now = session.project.tracks.findIndex(item => item.id === entry.track)
    if (now < 0) return held.delete(key)
    const synth = session.project.tracks[now].synth
    const started = noteOn(liveValue(now, entry.note, entry.velocity / 127), session.project.cps, oneShot(now, synth))
    entry.id = started.id
    entry.release = releaseOf(now, synth)
    emit({ kind: 'on', note: entry.note, velocity: entry.velocity, time: audioTimeOf(stamp), track: entry.track })
    actions.sounding()
  }

  function lift(key: string, stamp = performance.now()) {
    const entry = held.get(key)
    if (!entry) return
    held.delete(key)
    if (entry.id < 0) return
    noteOff(entry.id, entry.release)
    emit({ kind: 'off', note: entry.note, velocity: entry.velocity, time: audioTimeOf(stamp), track: entry.track })
  }

  function release(key: string, channel: number, stamp: number) {
    const entry = held.get(key)
    if (!entry) return
    if (pedal.has(channel)) entry.sustained = true
    else lift(key, stamp)
  }

  // A note heard while it is placed or clicked in the piano roll. It is short, one at a time, and no part of a take.
  let heard: { id: number, release: number, timer: ReturnType<typeof setTimeout> } | undefined
  let asked = 0
  function hush() {
    if (!heard) return
    clearTimeout(heard.timer)
    noteOff(heard.id, heard.release)
    heard = undefined
  }
  async function hear(note: number, level: number) {
    const index = session.selected
    const track = session.project.tracks[index]
    if (!track || !inRange(note) || !actions.playable(track)) return
    const turn = ++asked
    if (!actions.audio.live) await actions.audio.unlock().catch(() => {})
    // Another note was asked for, or the track changed, while audio started.
    if (turn !== asked || !actions.audio.live || session.project.tracks[index]?.id !== track.id) return
    hush()
    const { id } = noteOn(liveValue(index, note, level), session.project.cps, oneShot(index, track.synth))
    heard = { id, release: releaseOf(index, track.synth), timer: setTimeout(hush, 260) }
    actions.sounding()
  }

  function silence() {
    hush()
    for (const key of [...held.keys()]) lift(key)
    pedal.clear()
    allNotesOff()
  }

  function emit(played: Played) {
    for (const listener of listeners) listener(played)
  }

  // Linked controls move one call. Messages arrive faster than frames, so each frame moves it once, and a pause
  // writes the revision.
  function canMove(track: Voice, key: Parameter) {
    const device = deviceOf(key)
    if (!device) return true
    if (device.id !== 'nova') return isOn(device, track.controls)
    const part = device.sections?.find(item => item.controls.some(c => c.key === key))
    return !part || sectionOn(part, track.controls)
  }

  function finish(gesture: Gesture) {
    clearTimeout(gesture.timer)
    const id = gesture.link.track + ':' + gesture.link.key
    if (gestures.get(id) !== gesture) return
    gestures.delete(id)
    try {
      gesture.edit.move(gesture.value)
      gesture.edit.finish()
    } catch (error) {
      actions.report(error)
    }
  }

  function moveLinked(link: Link, position: number) {
    const index = session.project.tracks.findIndex(track => track.id === link.track)
    const track = session.project.tracks[index]
    if (!track || !canMove(track, link.key)) return
    const id = link.track + ':' + link.key
    let gesture = gestures.get(id)
    if (!gesture) {
      // A session previews one control at a time, so another knob's gesture ends before this one starts.
      for (const other of [...gestures.values()]) finish(other)
      try {
        gesture = { link, edit: session.beginControl(index, link.key, link.fallback), value: 0 }
      } catch (error) {
        if (!warned) actions.report(error)
        warned = true
        return
      }
      warned = false
      gestures.set(id, gesture)
    }
    gesture.value = linkValue(link.key, position)
    clearTimeout(gesture.timer)
    const current = gesture
    gesture.timer = setTimeout(() => finish(current), settle)
    frame ||= requestAnimationFrame(() => {
      frame = 0
      for (const item of gestures.values()) {
        try {
          item.edit.move(item.value)
        } catch (error) {
          actions.report(error)
        }
      }
    })
  }

  function linkName(link: Link) {
    const device = deviceOf(link.key)
    const label = control(link.key).label
    return device && !label.startsWith(device.name) ? `${device.name} ${label}` : label
  }

  function learn(message: Extract<Message, { kind: 'cc' }>) {
    if (!learning || !learnable(message.control)) return false
    const link: Link = {
      channel: message.channel, control: message.control, track: learning.track, key: learning.key,
      fallback: learning.fallback,
    }
    links = addLink(links, link)
    say(`Linked controller ${message.control} on channel ${message.channel} to ${learning.label}.`)
    learning = undefined
    actions.linksChanged()
    renderLinks()
    return true
  }

  // Knobs and program changes edit the project only where an edit shows: in Studio, with no dialog over it.
  // Code keeps its own text, so a change behind it would be lost to the next Apply.
  function editable() {
    if (!get('studio').hidden && !document.querySelector('dialog[open]')) return true
    if (!quiet) say('Linked controls and program changes rest while Code or a dialog is open.')
    quiet = true
    return false
  }

  function receive(message: Message, stamp: number) {
    const key = 'm' + message.channel + ':' + ('note' in message ? message.note : '')
    if (message.kind === 'on') void press(key, message.note, message.velocity, message.channel, stamp)
    else if (message.kind === 'off') release(key, message.channel, stamp)
    else if (message.kind === 'program') {
      if (!prefs.programs || !editable()) return
      quiet = false
      const text = actions.program(message.program)
      if (text) say(text)
    } else if (message.control === sustainPedal) {
      if (message.value >= 64) pedal.add(message.channel)
      else {
        pedal.delete(message.channel)
        for (const [key, entry] of [...held]) if (entry.sustained && entry.channel === message.channel) lift(key, stamp)
      }
    } else if (allOff.includes(message.control)) silence()
    else if (!learn(message)) {
      const linked = links.filter(link => link.channel === message.channel && link.control === message.control)
      if (!linked.length || !editable()) return
      quiet = false
      for (const link of linked) moveLinked(link, message.value)
    }
  }

  onLearn(target => {
    const track = session.project.tracks[target.index]
    if (!track) return
    const label = trackLabel(track, target.name)
    if (!connection) return say(`Connect a MIDI device under Live, in the footer, to link ${label} to a knob.`)
    learning = { ...target, track: track.id, label }
    say(`Move a knob or fader on your MIDI device to link it to ${label}.`, true)
  })

  function cancelLearning() {
    if (!learning) return false
    learning = undefined
    hint.hidden = true
    return true
  }
  hintCancel.onclick = () => {
    if (!cancelLearning()) hint.hidden = true
  }

  async function start(asked: boolean) {
    if (connection || connecting || !hasMidi()) return
    connecting = true
    problem = ''
    render()
    try {
      connection = await connectMidi(receive, render, chosen())
      prefs.midi = true
    } catch (error) {
      problem = asked ? midiProblem(error) : ''
      prefs.midi = false
    } finally {
      connecting = false
      actions.savePrefs()
      render()
    }
  }

  function stop() {
    connection?.close()
    connection = undefined
    for (const [key, entry] of [...held]) if (entry.channel > 0) lift(key)
    pedal.clear()
    cancelLearning()
    prefs.midi = false
    actions.savePrefs()
    render()
  }

  // The input chosen in this browser, if any. Without one, every input plays.
  function chosen(): Input | undefined {
    const input = prefs.midiInput
    return typeof input?.id === 'string' && typeof input.name === 'string' ? { id: input.id, name: input.name } : undefined
  }

  inputChoice.onchange = () => {
    const picked = connection?.inputs().find(input => input.id === inputChoice.value)
    prefs.midiInput = picked
    actions.savePrefs()
    // Notes held on an input Crust stops hearing would never end.
    for (const [key, entry] of [...held]) if (entry.channel > 0) lift(key)
    pedal.clear()
    connection?.choose(picked)
    render()
  }

  connect.onclick = () => {
    // The click lets audio start, so the first note sounds.
    void actions.audio.unlock().catch(() => {})
    if (connection) stop()
    else void start(true)
  }
  programs.onchange = () => {
    prefs.programs = programs.checked
    actions.savePrefs()
  }
  keyboard.onchange = () => {
    prefs.keyboard = keyboard.checked
    if (keyboard.checked) {
      void actions.audio.unlock().catch(() => {})
    } else {
      for (const key of [...held.keys()]) if (key.startsWith('k')) lift(key)
    }
    actions.savePrefs()
    render()
  }
  /** Switch the computer keys and say which note they start from, since the dialog that shows it is closed. */
  function toggleKeys() {
    keyboard.click()
    say(keyboard.checked ? 'The computer keys play notes. ' + keysText() : 'The computer keys no longer play notes.')
  }
  open.onclick = () => {
    render()
    dialog.showModal()
  }

  function octave() {
    const track = session.project.tracks[session.selected]
    const home = homeOctave(!!track && isHit(track.synth, track.controls))
    return Math.min(octaves.max, Math.max(octaves.min, home + shift))
  }
  const keysText = () => `A plays ${noteName((octave() + 1) * 12)} at velocity ${keyVelocities[velocity]}.`

  function typing(target: EventTarget | null) {
    if (!(target instanceof HTMLElement)) return false
    return target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
      || (target instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'button'].includes(target.type))
      || !!target.closest('#editor, .menu')
  }

  // The computer keys play only while Studio is on show and nothing takes text.
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && learning) {
      event.preventDefault()
      event.stopPropagation()
      cancelLearning()
      return
    }
    if (!prefs.keyboard || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
    if (document.querySelector('dialog[open]') || get('studio').hidden || typing(keyTarget(event))) return
    const code = event.code
    const note = keyNote(code, octave())
    if (isNoteKey(code)) {
      event.preventDefault()
      if (!event.repeat && note !== undefined) void press('k' + code, note, keyVelocities[velocity], 0, event.timeStamp)
      return
    }
    const steps: Record<string, () => void> = {
      KeyZ: () => { shift = Math.max(octaves.min - octave() + shift, shift - 1) },
      KeyX: () => { shift = Math.min(octaves.max - octave() + shift, shift + 1) },
      KeyC: () => { velocity = Math.max(0, velocity - 1) },
      KeyV: () => { velocity = Math.min(keyVelocities.length - 1, velocity + 1) },
    }
    if (!steps[code]) return
    event.preventDefault()
    if (event.repeat) return
    steps[code]()
    say(keysText())
    render()
  }, true)
  document.addEventListener('keyup', event => {
    if (isNoteKey(event.code)) lift('k' + event.code, event.timeStamp)
  })
  // A key let go in another window never reports it, so its note ends now.
  window.addEventListener('blur', () => {
    for (const key of [...held.keys()]) if (key.startsWith('k')) lift(key)
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) silence()
  })

  function renderLinks() {
    linkList.replaceChildren(...links.map(link => {
      const track = session.project.tracks.find(item => item.id === link.track)
      const item = create('li')
      const text = create('span', '', `Controller ${link.control}, channel ${link.channel}: `
        + (track ? trackLabel(track, linkName(link)) : `${linkName(link)} of a removed track`))
      const forget = create('button', '', 'Forget')
      forget.ariaLabel = `Forget the link to ${track ? trackLabel(track, linkName(link)) : linkName(link)}`
      forget.onclick = () => {
        links = links.filter(other => other !== link)
        actions.linksChanged()
        renderLinks()
        connect.focus()
      }
      item.append(text, forget)
      return item
    }))
    get('links-empty').hidden = links.length > 0
  }

  function render() {
    const supported = hasMidi()
    const found = connection?.inputs() ?? []
    const names = connection?.heard().map(input => input.name) ?? []
    const choice = chosen()
    const missing = connection && choice && !names.length
    connect.hidden = !supported
    connect.disabled = connecting
    connect.textContent = connection ? 'Disconnect' : 'Connect MIDI devices'
    programs.checked = prefs.programs
    programs.disabled = !supported
    keyboard.checked = prefs.keyboard
    state.textContent = !supported
      ? 'This browser has no Web MIDI, so a MIDI device cannot play here. Safari is one of them. Use Chrome, Edge or Firefox for MIDI, or play from the computer keys.'
      : connecting ? 'Waiting for the browser to allow MIDI…'
      : problem || (!connection ? 'Not connected. Crust asks the browser first and only listens: it sends your devices nothing.'
      : missing ? `${choice.name} is not connected. Plug it in, or choose another input.`
      : names.length ? 'Listening to every channel of:' : 'Connected. Plug in a MIDI device and it appears here.')
    inputs.replaceChildren(...names.map(name => create('li', '', name)))
    inputs.hidden = !names.length
    // A choice only matters with more than one input, or with a chosen one that is gone.
    inputField.hidden = !connection || (found.length < 2 && !choice)
    const options = [{ id: '', name: 'Every input' }, ...found]
    if (missing) options.push({ id: choice.id, name: `${choice.name} (not connected)` })
    inputChoice.replaceChildren(...options.map(input => {
      const option = create('option', '', input.name)
      option.value = input.id
      return option
    }))
    inputChoice.value = choice ? (connection?.heard()[0]?.id ?? choice.id) : ''
    const track = session.project.tracks[session.selected]
    get('live-track').textContent = track
      ? `Notes play ${track.name}, the selected track, with its sound and devices. Playing writes nothing to the project.`
      : 'Select a track to play it.'
    keysState.textContent = keysText()
    keysState.hidden = !prefs.keyboard
    const armed = prefs.keyboard || names.length > 0
    open.classList.toggle('armed', armed)
    const parts = [prefs.keyboard && 'computer keys on', names.length && `MIDI from ${names.join(', ')}`].filter(Boolean)
    open.title = parts.length ? `Play live: ${parts.join(', ')}` : 'Play live'
    renderLinks()
  }

  // Connect again without asking, when this browser already allowed it on an earlier visit.
  async function resume() {
    if (!prefs.midi || !hasMidi()) return
    try {
      const status = await navigator.permissions.query({ name: 'midi' as PermissionName })
      if (status.state === 'granted') await start(false)
    } catch {
      // Without the Permissions API, connecting could open a prompt nobody asked for. Wait for the button.
    }
  }

  render()
  void resume()

  return {
    /** The links of the project that just opened. */
    open(saved: unknown) {
      for (const gesture of [...gestures.values()]) finish(gesture)
      links = readLinks(saved)
      cancelLearning()
      render()
    },
    get links() { return links },
    render,
    /** Release every live note. */
    silence,
    hear,
    /** Before an export takes the audio context: end every note and gesture, and forget the voices. */
    release() {
      for (const gesture of [...gestures.values()]) finish(gesture)
      silence()
      forgetVoices()
    },
    /** Show a short message where the live hints appear. */
    say,
    offer,
    toggleKeys,
    /** Whether anything can play: the computer keys, or a MIDI input that is plugged in. */
    get armed() { return prefs.keyboard || (connection?.heard().length ?? 0) > 0 },
    /** Hear about each note played, for recording. Returns a function that stops listening. */
    listen(listener: (played: Played) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    sounding,
  }
}
