/** What one shortcut needs. */
interface Shortcut {
  /** Every way to press it. The first one is the one shown. */
  keys: readonly string[]
  /** It works in Code as well as in Studio. */
  anywhere?: true
  /** A text field has no use for these keys, so they work while one has focus. */
  text?: true
  /** Holding the keys goes on doing it. */
  repeat?: true
}

// The keys follow Ableton Live wherever Crust has the same action. Mod is ⌘ on a Mac and Ctrl elsewhere.
const table = {
  play: { keys: ['space'], anywhere: true },
  rewind: { keys: ['shift+space'], anywhere: true },
  start: { keys: ['home'], anywhere: true },
  record: { keys: ['f9', 'r'] },
  metronome: { keys: ['o'], anywhere: true },
  loop: { keys: ['mod+l'] },

  undo: { keys: ['mod+z'], repeat: true },
  redo: { keys: ['mod+shift+z', 'mod+y'], repeat: true },
  cut: { keys: ['mod+x'] },
  copy: { keys: ['mod+c'] },
  paste: { keys: ['mod+v'] },
  duplicate: { keys: ['mod+d'] },
  zoomIn: { keys: ['+', '='], repeat: true },
  zoomOut: { keys: ['-'], repeat: true },

  /** One key for each of the eight tracks. */
  mute: { keys: ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8'] },
  solo: { keys: ['s'] },
  instrument: { keys: ['mod+shift+t'], text: true },
  voice: { keys: ['mod+t'], text: true },
  computerKeys: { keys: ['m'] },
  previousPreset: { keys: ['['], repeat: true },
  nextPreset: { keys: [']'], repeat: true },

  browser: { keys: ['mod+alt+b'] },
  roll: { keys: ['mod+alt+3'] },
  devices: { keys: ['mod+alt+4'] },
  mixer: { keys: ['mod+alt+m'] },
  search: { keys: ['mod+f', '/'], text: true },

  newProject: { keys: ['mod+n'], anywhere: true, text: true },
  open: { keys: ['mod+o'], anywhere: true, text: true },
  save: { keys: ['mod+s'], anywhere: true, text: true },
  audio: { keys: ['mod+shift+r'], anywhere: true, text: true },
  settings: { keys: ['mod+,'], anywhere: true, text: true },
  help: { keys: ['?'], anywhere: true },
} satisfies Record<string, Shortcut>

export type Action = keyof typeof table

export const mac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '')

type Press = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'getModifierState'>

const symbols = '[]/?+=-'

/** A key press written the way the table writes it, such as mod+shift+z, or nothing for keys that belong to the system. */
export function chord(event: Press, onMac = mac) {
  const { key, code, ctrlKey, metaKey } = event
  // The Windows key and Control with ⌘ are the system's own.
  if (metaKey && (ctrlKey || !onMac)) return ''
  // Many layouts type these with Shift or Alt, so only the symbol counts.
  if (!ctrlKey && !metaKey && key.length === 1 && symbols.includes(key)) return key
  // Windows reports Ctrl and Alt as AltGraph where the two of them type a character, such as µ.
  const graph = !onMac && event.getModifierState('AltGraph')
  const mod = ctrlKey || metaKey || graph
  const alt = event.altKey || graph
  // A letter goes by what it types. With Alt, or on a layout without Latin letters, it goes by its place.
  const place = /^(?:Key|Digit)(.)$/.exec(code)?.[1]
  const name = code === 'Space' ? 'space' : place && (alt || !/^[a-z0-9]$/i.test(key)) ? place : key
  return [mod && 'mod', event.shiftKey && 'shift', alt && 'alt', name.toLowerCase()].filter(Boolean).join('+')
}

const byChord = new Map(Object.entries(table).flatMap(([action, { keys }]) =>
  keys.map((name, at) => [name, { action: action as Action, at }] as const)))

/** What a key press asks for, and which of its action's keys it was. */
export function shortcut(event: Press, onMac = mac): { action: Action, at: number } & Omit<Shortcut, 'keys'> | undefined {
  const found = byChord.get(chord(event, onMac))
  return found && { ...table[found.action], ...found }
}

const names: Record<string, string> = { shift: 'Shift', space: 'Space', home: 'Home' }

/** The keys of an action as text for a menu, a title or the list of shortcuts. */
export function label(action: Action, at = 0, onMac = mac) {
  const name = table[action].keys[at]
  const parts = name.length === 1 ? [name] : name.split('+')
  return parts.map(part => part === 'mod' ? (onMac ? '⌘' : 'Ctrl') : part === 'alt' ? (onMac ? '⌥' : 'Alt')
    : names[part] ?? part.toUpperCase()).join(onMac && parts[0] === 'mod' ? ' ' : ' + ')
}
