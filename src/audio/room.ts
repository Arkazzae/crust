import { getSuperdoughAudioController, type Orbit, type Reverb } from '@strudel/webaudio'

const patience = 5000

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
type Sends = { orbit?: number, delay?: number, delaytime?: number, delayfeedback?: number, room?: number }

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
