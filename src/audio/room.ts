import { getAudioContext, getSuperdoughAudioController, type Orbit, type Reverb } from '@strudel/webaudio'
import { roomRest } from '../project/orbits.ts'
import { createImpulses } from './impulses.ts'

const patience = 5000
// Reverbs prepared ahead. A long one holds a few megabytes. A project that uses more makes the rest as their notes play.
const most = 16

/**
 * SuperDough makes the sound of a reverb in the background, and until it is there the reverb is silent or keeps its
 * last size. Playback barely notices. A render runs far ahead of it and could finish without any reverb, so it waits
 * after each note. Two notes can ask one bus for different sizes, and the longer one would take longer to make and
 * replace the size asked for last. SuperDough lets the tail ring for half as long again as the size it was given.
 */
export async function reverbsReady() {
  const { nodes } = getSuperdoughAudioController()
  const pending = () => Object.values(nodes).some(({ reverbNode: node }) =>
    node && Math.abs((node.buffer?.duration ?? 0) - node.duration * 1.5) > 0.001)
  const limit = performance.now() + patience
  while (pending()) {
    if (performance.now() > limit) throw new Error('The reverb could not be prepared. Try the export again.')
    await new Promise(resolve => setTimeout(resolve, 1))
  }
}

/** What a note asks of its bus, which every track on it shares. */
type Sends = { orbit?: number, delay?: number, delaytime?: number, delayfeedback?: number, room?: number, roomsize?: number }

/**
 * Echo and reverb for a render that schedules every note before it starts. SuperDough expects to be a moment ahead of
 * the sound: it swaps the one reverb of a bus as soon as a note asks for another size, and it skips an echo time that
 * the bus still has. The last size would play from the first bar, and a return to an earlier echo would be lost. Here
 * each size has a reverb of its own, and the bus feeds the one the latest note asked for from the time of that note.
 */
export function busesAhead(context: BaseAudioContext, cps: number) {
  const controller = getSuperdoughAudioController()
  const echoes = new Map<number, string>()
  let now = 0

  function reverb(bus: Orbit) {
    type Space = { gate: GainNode, node: Reverb }
    const spaces = new Map<number, Space>()
    let current: Space | undefined
    const input = new GainNode(context)
    return Object.assign(Object.defineProperty(input, 'buffer', { get: () => current?.node.buffer ?? null }), {
      duration: 0,
      generate(this: { duration: number }, size = 2) {
        this.duration = size
        const last = current
        current = spaces.get(size)
        if (!current) {
          current = { gate: new GainNode(context, { gain: 0 }), node: context.createReverb(size) }
          input.connect(current.gate).connect(current.node).connect(bus.summingNode)
          spaces.set(size, current)
        }
        last?.gate.gain.setValueAtTime(0, now)
        current.gate.gain.setValueAtTime(1, now)
      },
    }) as unknown as Reverb
  }

  return {
    /** Prepare a note's bus, before SuperDough plays the note at this time. */
    before({ orbit = 1, room = 0 }: Sends, time: number) {
      now = time
      const bus = controller.getOrbit(orbit)
      if (!(room > 0) || bus.reverbNode) return
      bus.reverbNode = reverb(bus)
      bus.reverbNode.generate()
    },
    /** Give the bus the note's echo from this time on. */
    after({ orbit = 1, delay = 0, delaytime = 3 / 16 / cps, delayfeedback = 0.5 }: Sends, time: number) {
      const { delayNode } = controller.getOrbit(orbit)
      const echo = delaytime + ':' + delayfeedback
      if (!delayNode || !(delay > 0 && delaytime > 0 && delayfeedback > 0) || echoes.get(orbit) === echo) return
      echoes.set(orbit, echo)
      delayNode.delayTime.setValueAtTime(delaytime, time)
      delayNode.feedback.setValueAtTime(Math.min(delayfeedback, 0.98), time)
    },
  }
}

type Room = { node: Reverb, size: number, own: boolean, buses: Set<Bus>, left: number }
type Bus = { input: AudioNode, output: AudioNode, own: boolean, room?: Room }

/**
 * Which reverb each bus feeds while playing. SuperDough gives every orbit a reverb of its own, and a reverb costs as much
 * as dozens of voices. It adds up what goes in, so buses that ask for the same size sound the same through one. A bus
 * that Pump lowers keeps its own, because its dips lower its reverb too.
 */
export function createRooms(make: (size: number, bus?: Bus) => Reverb, later: (run: () => void, seconds: number) => void) {
  const rooms = new Set<Room>()

  function open(size: number, bus: Bus) {
    const room: Room = { node: make(size, bus.own ? bus : undefined), size, own: bus.own, buses: new Set(), left: 0 }
    rooms.add(room)
    return room
  }

  function leave(room: Room, bus: Bus) {
    bus.input.disconnect(room.node)
    if (room.buses.size) return
    // What it holds rings out. SuperDough's tail is half as long again as the size. A bus can come back before that.
    const left = ++room.left
    later(() => {
      if (!room.buses.size && room.left === left && rooms.delete(room)) room.node.disconnect()
    }, room.size * 1.5)
  }

  return {
    /** Send a bus to a reverb of this size. */
    route(bus: Bus, size: number) {
      const last = bus.room
      if (last?.size === size && last.own === bus.own) return
      last?.buses.delete(bus)
      let next = bus.own ? undefined : [...rooms].find(room => room.size === size && !room.own)
      if (!next && last?.own === bus.own && !last.buses.size) {
        // Nothing else feeds it, so it changes its size in place, as SuperDough's does.
        last.node.generate(size)
        last.size = size
        next = last
      }
      next ??= open(size, bus)
      next.buses.add(bus)
      bus.room = next
      if (next === last) return
      if (last) leave(last, bus)
      bus.input.connect(next.node)
    },
    clear() {
      for (const room of rooms) room.node.disconnect()
      rooms.clear()
    },
  }
}

let rate = 0
// SuperDough makes the sound and hands it to a reverb. This one only passes it on. It belongs to a context of its own,
// because an export can take SuperDough's meanwhile.
const impulses = createImpulses(size => new Promise<AudioBuffer>(resolve => {
  Object.defineProperty(new OfflineAudioContext(1, 1, rate).createReverb(size), 'buffer', { set: resolve })
}))
// Reverbs that wait for the next playback. Taking an impulse holds up the page, for 50 ms at a size of 8, and a note
// that waits for the page that long comes too late to sound.
let spares: Reverb[] = []
let preparing = 0

function createReverb(size: number) {
  const node = Object.assign(new ConvolverNode(getAudioContext()), {
    duration: 0,
    generate(next = roomRest) {
      node.duration = next
      // The note that asks for it is scheduled first.
      void impulses.find(next).then(buffer => setTimeout(() => {
        // A longer reverb takes longer to make, so an earlier size can arrive after the last one.
        if (node.duration === next && node.buffer !== buffer) node.buffer = buffer
      }))
    },
  }) as Reverb
  node.generate(size)
  return node
}

/**
 * Prepare the reverbs a project uses while the live context is open, one for each size given, so its first notes have
 * theirs at once. While it plays, only their sound is prepared, for the next time.
 */
export async function prepareRooms(sizes: readonly number[], playing: boolean) {
  const token = ++preparing
  const { sampleRate } = getAudioContext()
  // The rate can change with the sound card.
  if (sampleRate !== rate) impulses.clear()
  rate = sampleRate
  const missing = sizes.slice(0, most)
  await impulses.keep(missing)
  if (playing || token !== preparing) return
  spares = spares.filter(({ duration }) => {
    const at = missing.indexOf(duration)
    if (at >= 0) missing.splice(at, 1)
    return at >= 0
  })
  for (const size of missing) {
    const node = createReverb(size)
    node.buffer = await impulses.find(size)
    if (token !== preparing) return
    spares.push(node)
    // The page goes on between one and the next.
    await new Promise(resolve => setTimeout(resolve))
    if (token !== preparing) return
  }
}

const rooms = createRooms((size, bus) => {
  const spare = spares.findIndex(({ duration }) => duration === size)
  const node = spare < 0 ? createReverb(size) : spares.splice(spare, 1)[0]
  if (bus) node.connect(bus.output)
  else getSuperdoughAudioController().output.connectToDestination(node)
  return node
}, (run, seconds) => setTimeout(run, seconds * 1000))
const buses = new WeakMap<Orbit, { bus: Bus, reverb: Reverb }>()
// A note can still be on its way when playback stops. It must not open a reverb after that.
let generation = 0

/** Give a note's bus its place among the reverbs before SuperDough plays the note, which then sees it as the bus's own. */
export function openRoom(value: Sends & { crustOwnRoom?: boolean }) {
  if (!(Number(value.room) > 0)) return
  const orbit = getSuperdoughAudioController().getOrbit(value.orbit ?? 1)
  const own = !!value.crustOwnRoom
  const known = buses.get(orbit)
  if (known) {
    if (known.bus.own === own) return
    known.bus.own = own
    known.reverb.generate(known.reverb.duration)
    return
  }
  const at = generation
  const input = new GainNode(getAudioContext())
  const bus: Bus = { input, output: orbit.summingNode, own }
  // SuperDough reads the size from here and calls generate when a note asks for another one.
  const reverb = Object.assign(input, {
    duration: 0,
    generate(size = roomRest) {
      reverb.duration = size
      if (at === generation) rooms.route(bus, size)
    },
  }) as unknown as Reverb
  buses.set(orbit, { bus, reverb })
  orbit.reverbNode = reverb
  reverb.generate(value.roomsize)
}

/** SuperDough forgets its orbits when playback stops, and their reverbs go with them. */
export function closeRooms() {
  generation++
  preparing++
  rooms.clear()
}

/** Reverbs belong to the context they were made in, so those that wait go when it closes. */
export function dropRooms() {
  closeRooms()
  spares = []
}
