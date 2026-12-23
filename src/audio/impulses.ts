// Sizes the project does not use, such as those a dial passes through on its way.
const spare = 4

/**
 * What makes the sound of a reverb of each size, kept from one playback to the next. SuperDough makes it anew whenever
 * a reverb opens, in the background, and until it is there the reverb is silent.
 */
export function createImpulses<T>(make: (size: number) => Promise<T>) {
  const made = new Map<number, Promise<T>>()
  let used = new Set<number>()

  function find(size: number) {
    const impulse = made.get(size) ?? make(size)
    // The size asked for last moves to the end.
    made.delete(size)
    made.set(size, impulse)
    for (const other of [...made.keys()].filter(key => !used.has(key)).slice(0, -spare)) made.delete(other)
    return impulse
  }

  return {
    find,
    /** Make the sizes a project uses ahead of its notes, one at a time, and keep them. */
    async keep(sizes: readonly number[]) {
      const next = used = new Set(sizes)
      for (const size of next) {
        await find(size)
        if (used !== next) return
      }
    },
    clear() { made.clear() },
  }
}
