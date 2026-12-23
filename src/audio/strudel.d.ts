// The pinned Strudel packages ship JavaScript. Describe the subset used here.
declare module '@strudel/core' {
  export interface Hap {
    whole: { begin: number }
    duration: number
    hasOnset(): boolean
    withValue(change: (value: Hap['value']) => object): Hap
    value: { note: string, s: string, cutoff?: number, orbit: number } &
      Partial<Record<import('../project/read.ts').Parameter | 'resonance' | 'hcutoff' | 'velocity', number>>
  }
  export interface State { span: { begin: number, end: number } }
  export type Pattern = {
    query(state: State): Hap[]
    queryArc(start: number, end: number): Hap[]
    early(offset: number): Pattern
    late(offset: number): Pattern
    /** Query each cycle on its own. */
    splitQueries(): Pattern
    s(synth: string | Pattern): Pattern
    velocity(levels: Pattern | number): Pattern
    withValue(change: (value: Hap['value']) => Hap['value']): Pattern
  } & Record<import('../project/read.ts').Parameter, (value: number | Pattern) => Pattern>
  export const Pattern: new (query: (state: State) => Hap[]) => Pattern
  export function note(pattern: Pattern | number): Pattern
  export function stack(...patterns: Pattern[]): Pattern
  export function createClock(getTime: () => number,
    callback: (phase: number, duration: number, tick: number, time: number) => void,
    duration: number, interval: number, overlap: number,
    setInterval: (run: () => void, ms: number) => unknown, clearInterval: (id: unknown) => void,
  ): { start(): void, stop(): void, getPhase(): number }
  export class Cyclist {
    constructor(config: {
      getTime(): number
      interval: number
      latency: number
      onSchedule(event: Hap, time: number, cps: number): void
      onError(error: unknown): void
      setInterval?(run: () => void, ms: number): ReturnType<typeof setInterval>
    })
    /** The clock calls the function it was made with. Only now() reads this one. */
    getTime: () => number
    /** The time of the next notes to schedule, or 0 while stopped. */
    clock: { getPhase(): number }
    now(): number
    start(): Promise<void>
    stop(): void
    setCps(cps: number): void
    setPattern(pattern: Pattern): Promise<void>
  }
}
declare module '@strudel/mini' {
  export function mini(notes: string): import('@strudel/core').Pattern
}
interface BaseAudioContext {
  /** SuperDough adds this. */
  createReverb(duration?: number): import('@strudel/webaudio').Reverb
}
declare module '@strudel/webaudio' {
  export function getAudioContext(): AudioContext
  export function initAudio(options: { maxPolyphony: number }): Promise<void>
  export function setAudioContext(context: BaseAudioContext | null): BaseAudioContext | null
  export function setSuperdoughAudioController(controller: null): null
  export function superdough(value: object, time: number, duration: number, cps: number, cycle: number): Promise<void>
  export function registerSynthSounds(): void
  export type Reverb = ConvolverNode & { duration: number, generate(duration?: number): void }
  export type Orbit = {
    output: GainNode
    summingNode: AudioNode
    reverbNode?: Reverb
    delayNode?: AudioNode & { delayTime: AudioParam, feedback: AudioParam }
  }
  export function getSuperdoughAudioController(): {
    output: { destinationGain: GainNode, connectToDestination(node: AudioNode): void }
    getOrbit(orbit: number): Orbit
    nodes: Record<string, Orbit>
  }
  export function resetGlobalEffects(): void
  export function samples(map: object, base: string): Promise<void>
  export function loadBuffer(url: string, context: BaseAudioContext, sound?: string): Promise<AudioBuffer>
  export function webaudioOutput(event: import('@strudel/core').Hap, time: number, cps: number): Promise<void>
  export function setMaxPolyphony(polyphony: number): void
  export type SoundHandle = { node: AudioNode, nodes?: object, stop?(time: number): void }
  export type Trigger = (time: number, value: Record<string, unknown>, onended: () => void, cps: number) =>
    Promise<SoundHandle | undefined> | SoundHandle | undefined
  export function registerSound(key: string, onTrigger: Trigger, data?: object): void
  export function getSound(name: string): { onTrigger: Trigger, data: { type?: string } } | undefined
}

// Used by a test that checks the Inspector's envelope against SuperDough's own.
declare module 'superdough/helpers.mjs' {
  export function getADSRValues(params: readonly (number | undefined)[], curve?: string, defaults?: number[]): number[]
}
