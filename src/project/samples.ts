/**
 * Your own samples: audio files that stay in this browser with the project. The source names one in .s() like any
 * sound. Crust registers each file as a one-item bank, as the Strudel REPL does with a folder it imports, so it plays
 * at its recorded pitch on c2. A base note other than c2 is written as .speed(), which plays the same in both.
 */

/** What Crust keeps about a sample besides its bytes. The bytes are stored once per content hash. */
export interface OwnSample {
  /** The name in .s(). */
  name: string
  /** SHA-256 of the file, in hex. */
  hash: string
  /** The file's own name, for the export and the Inspector. */
  file: string
  type: string
  seconds: number
  bytes: number
}

export const sampleLimits = {
  /** One file, before decoding. */
  bytes: 30 * 1024 * 1024,
  /** One sample, decoded. */
  seconds: 90,
  /** Every sample a project keeps, decoded. */
  total: 300,
  count: 32,
}

/** The audio files Crust takes, by extension. The Strudel REPL imports the same ones. */
export const audioExtensions = ['wav', 'mp3', 'flac', 'ogg', 'oga'] as const
export const audioTypes = ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave', 'audio/mpeg', 'audio/mp3', 'audio/flac',
  'audio/x-flac', 'audio/ogg', 'application/ogg']

export const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? ''

/** A MIDI file can carry an audio/ MIME type, so it is told apart first. */
export function isMidiFile(file: { name: string, type: string }) {
  return /\.midi?$/i.test(file.name) || /^audio\/(x-)?midi?$/.test(file.type)
}

export function isAudioFile(file: { name: string, type: string }) {
  if (isMidiFile(file)) return false
  const extension = extensionOf(file.name)
  return (audioExtensions as readonly string[]).includes(extension) || (!extension && audioTypes.includes(file.type))
}

// Sounds the Strudel REPL loads by default, so a file named like one of them would play the REPL's sound there:
// SuperDough's synths and noises, ZZFX, the VCSL, piano, Uzu drum kit and Mridangam banks, and the banks the REPL
// lists itself. Drum machines are named <machine>_<drum>, soundfonts gm_…, wavetables wt_… and ZZFX z_….
const repl = new Set(`
  triangle square sawtooth sine user one sbd supersaw bytebeat pulse bus goabd pink white brown crackle zzfx piano
  casio crow insect wind jazz metal east space numbers num
  bd brk cb cp cr hh ht lt misc mt oh rd rim sd sh tb
  ballwhistle bassdrum1 bassdrum2 bongo conga darbuka framedrum snare_modern snare_hi snare_low snare_rim timpani
  timpani_roll timpani2 tom_mallet tom_stick tom_rim tom2_mallet tom2_stick tom2_rim recorder_alto_stacc
  recorder_alto_vib recorder_alto_sus recorder_bass_stacc recorder_bass_vib recorder_bass_sus recorder_soprano_stacc
  recorder_soprano_sus recorder_tenor_stacc recorder_tenor_vib recorder_tenor_sus ocarina_small_stacc ocarina_small
  ocarina ocarina_vib pipeorgan_loud_pedal pipeorgan_loud pipeorgan_quiet_pedal pipeorgan_quiet organ_4inch
  organ_8inch organ_full trainwhistle harmonica harmonica_soft harmonica_vib super64 super64_acc super64_vib siren
  didgeridoo saxello saxello_stacc saxello_vib sax sax_stacc sax_vib harp folkharp strumstick dantranh
  dantranh_tremolo dantranh_vibrato kawai steinway psaltery_pluck psaltery_spiccato psaltery_bow clavisynth fmpiano
  piano1 wineglass wineglass_slow agogo anvil brakedrum balafon_hard balafon_soft balafon belltree cabasa cajon clap
  clash clash2 clave cowbell fingercymbal flexatone gong gong2 guiro glockenspiel handbells handchimes hihat kalimba
  kalimba2 kalimba3 kalimba4 kalimba5 marimba marktrees oceandrum ratchet shaker_large shaker_small slapstick
  sleighbells slitdrum sus_cymbal sus_cymbal2 tambourine tambourine2 triangles tubularbells tubularbells2 vibraphone
  vibraphone_soft vibraphone_bowed vibraslap woodblock xylophone_hard_pp xylophone_hard_ff xylophone_medium_ff
  xylophone_medium_pp xylophone_soft_pp xylophone_soft_ff
`.trim().split(/\s+/))
const reservedPattern = /^(gm|wt|z|mridangam)_|_(bd|cb|ht|sd|cp|cr|hh|lt|mt|oh|rd|sh|tb|misc|perc|rim|fx)$/

export const namePattern = /^[a-z][a-z0-9_]{1,31}$/

/**
 * Whether a name can be an own sample: well formed, and not a sound the REPL already has. Crust's synths and
 * sampled instruments are among those.
 */
export function isOwnName(name: string) {
  return namePattern.test(name) && !repl.has(name) && !reservedPattern.test(name)
}

/** Why a name cannot be used, or undefined. */
export function nameProblem(name: string, taken: ReadonlySet<string> = new Set()) {
  if (!namePattern.test(name)) return 'Use 2 to 32 lowercase letters, digits or _, starting with a letter.'
  if (repl.has(name) || reservedPattern.test(name)) {
    return `${name} is a sound Crust or the Strudel REPL already has. Choose another name.`
  }
  if (taken.has(name)) return `This project already has a sample called ${name}.`
  return undefined
}

/** A free name from a file name: kick 01.WAV becomes kick_01, and a clash gets _2, _3… */
export function suggestName(file: string, taken: ReadonlySet<string>) {
  let stem = file.replace(/\.[^.]*$/, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 22).replace(/_+$/, '')
  if (!/^[a-z]/.test(stem)) stem = ('sample_' + stem).slice(0, 22).replace(/_+$/, '')
  if (stem.length < 2) stem = 'sample'
  // A default sound's name gets _sample, which no default ends with, or my_ when its start is the clash, or both.
  const base = [stem, stem + '_sample', 'my_' + stem, 'my_' + stem + '_sample'].find(name => !nameProblem(name)) ?? 'my_sample'
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}_${i}`
    if (!taken.has(name)) return name
  }
}

/**
 * What counts against a project's limits: the files its tracks play, each once however many names play it. A file
 * whose tracks were undone or removed does not count, though it stays for redo.
 */
export function keptBy(samples: readonly OwnSample[], played: Iterable<string>, except?: string) {
  const names = new Set(played)
  const files = new Map(samples.filter(item => names.has(item.name) && item.hash !== except).map(item => [item.hash, item.seconds]))
  return { count: files.size, seconds: [...files.values()].reduce((sum, value) => sum + value, 0) }
}

/** SuperDough plays a one-item bank at its recorded pitch on c2. */
export const drumNote = 36

/** The .speed() that makes a recording of this MIDI note play in tune. */
export function speedFor(base: number) {
  return Number(Math.pow(2, (drumNote - base) / 12).toFixed(6))
}

/** The base note a .speed() stands for, when it is a whole number of semitones from c2. */
export function baseOf(speed: number) {
  if (!(speed > 0)) return undefined
  const base = drumNote - 12 * Math.log2(speed)
  const whole = Math.round(base)
  return Math.abs(base - whole) < 0.01 ? whole : undefined
}

/** Base notes the Inspector offers, from c1 to c7. */
export const baseNotes = Array.from({ length: 73 }, (_, i) => 24 + i)
