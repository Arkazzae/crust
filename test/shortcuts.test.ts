import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, label, shortcut } from '../src/studio/shortcuts.ts'

type Keys = { ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean, shiftKey?: boolean, graph?: boolean }
const press = (key: string, code: string, { graph = false, ...keys }: Keys = {}) => ({
  key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...keys,
  getModifierState: (name: string) => name === 'AltGraph' && graph,
})
const ctrl = { ctrlKey: true }
const command = { metaKey: true }

test('⌘ on a Mac and Ctrl elsewhere give the same shortcut', () => {
  assert.equal(chord(press('d', 'KeyD', ctrl), false), 'mod+d')
  assert.equal(chord(press('d', 'KeyD', command), true), 'mod+d')
  assert.equal(chord(press('Z', 'KeyZ', { ...ctrl, shiftKey: true }), false), 'mod+shift+z')
  assert.equal(shortcut(press('d', 'KeyD', ctrl), false)?.action, 'duplicate')
})

test('keys of the system are not shortcuts', () => {
  // The Windows key with D shows the desktop, and Control with ⌘ and F is the full screen on a Mac.
  assert.equal(shortcut(press('d', 'KeyD', command), false), undefined)
  assert.equal(shortcut(press('f', 'KeyF', { ...ctrl, ...command }), true), undefined)
  // The browser keeps its reload, its developer tools and its zoom.
  assert.equal(shortcut(press('r', 'KeyR', ctrl), false), undefined)
  assert.equal(shortcut(press('F5', 'F5', ctrl), false), undefined)
  assert.equal(shortcut(press('I', 'KeyI', { ...ctrl, shiftKey: true }), false), undefined)
  assert.equal(shortcut(press('+', 'Equal', { ...ctrl, shiftKey: true }), false), undefined)
  assert.equal(shortcut(press('-', 'Minus', command), true), undefined)
})

test('a letter goes by what it types, and by its place where it types something else', () => {
  // On a French keyboard A types q.
  assert.equal(chord(press('q', 'KeyA', ctrl), false), 'mod+q')
  assert.equal(chord(press('я', 'KeyZ', ctrl), false), 'mod+z')
  assert.equal(chord(press('µ', 'KeyM', { ...command, altKey: true }), true), 'mod+alt+m')
  assert.equal(chord(press('"', 'Digit3', { ...ctrl, altKey: true }), false), 'mod+alt+3')
  // A German Windows keyboard types µ with Ctrl, Alt and M, and reports the two as AltGraph.
  assert.equal(chord(press('µ', 'KeyM', { graph: true }), false), 'mod+alt+m')
  assert.equal(chord(press('R', 'KeyR'), false), 'r')
})

test('a symbol counts however a layout types it', () => {
  assert.equal(shortcut(press('?', 'Slash', { shiftKey: true }), false)?.action, 'help')
  assert.equal(shortcut(press('/', 'Digit7', { shiftKey: true }), false)?.action, 'search')
  assert.equal(shortcut(press('[', 'Digit8', { graph: true }), false)?.action, 'previousPreset')
  assert.equal(shortcut(press(']', 'Digit6', { altKey: true }), true)?.action, 'nextPreset')
  assert.equal(shortcut(press('=', 'Equal'), false)?.action, 'zoomIn')
})

test('F1 to F8 stand for the tracks', () => {
  assert.deepEqual([1, 5, 8].map(at => shortcut(press('F' + at, 'F' + at), false)?.at), [0, 4, 7])
  assert.equal(shortcut(press('F9', 'F9'), false)?.action, 'record')
  assert.equal(shortcut(press('F10', 'F10', { shiftKey: true }), false), undefined)
  assert.equal(shortcut(press('F4', 'F4', { altKey: true }), false), undefined)
})

test('labels read as the keys on that system', () => {
  assert.equal(label('redo', 0, false), 'Ctrl + Shift + Z')
  assert.equal(label('redo', 0, true), '⌘ Shift Z')
  assert.equal(label('mixer', 0, true), '⌘ ⌥ M')
  assert.equal(label('settings', 0, false), 'Ctrl + ,')
  assert.equal(label('zoomIn', 0, false), '+')
  assert.equal(label('mute', 2, false), 'F3')
  assert.equal(label('rewind', 0, false), 'Shift + Space')
  assert.equal(label('rewind', 0, true), 'Shift + Space')
})
