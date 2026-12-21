import type { Hap } from '@strudel/core'
import { getSuperdoughAudioController } from '@strudel/webaudio'

/**
 * SuperDough lowers only an orbit that has already played, and it clears its orbits on every Stop.
 * Open the target first, so the first beat dips too, even when the trigger plays before its target.
 */
export function openDuckTarget(value: Hap['value']) {
  if (value.duckorbit === undefined) return
  const controller = getSuperdoughAudioController()
  for (const orbit of [value.duckorbit].flat()) controller.getOrbit(orbit)
}
