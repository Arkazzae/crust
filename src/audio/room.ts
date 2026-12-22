import { getSuperdoughAudioController } from '@strudel/webaudio'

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
