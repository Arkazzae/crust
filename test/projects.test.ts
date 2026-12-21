import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { monitorMix, score } from '../src/audio/score.ts'
import { createSession } from '../src/session/session.ts'
import { blankProject, readFile } from '../src/storage/files.ts'
import { library, type State } from '../src/storage/library.ts'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')

test('a project can start silent and gain a title without rewriting the imported text', async () => {
  const empty = blankProject('Untitled')
  assert.deepEqual(score(empty).tracks[0].events, [])
  const text = '\uFEFF' + empty.slice(empty.indexOf('setcpm')).replaceAll('\n', '\r\n')
  const session = createSession(demo)
  session.open(score(await readFile(new File([text], 'empty.strudel'))), undefined, 'empty')
  assert.equal(session.project.title, 'empty')
  assert.equal(session.draft, text)
  session.rename('Ólafur $&')
  const named = text.replace('setcpm', () => '// Ólafur $&\r\nsetcpm')
  assert.equal(session.project.source, named)
  session.rename('Updated')
  assert.equal(session.project.source, named.replace('Ólafur $&', 'Updated'))
  assert.throws(() => session.rename('a\nb'))
  session.undo()
  session.undo()
  assert.equal(session.project.title, 'empty')
  session.setDraft('')
  assert.throws(() => session.rename('Overwrite'))
  assert.equal(session.snapshot().draft, '')
  await assert.rejects(readFile(new File([new Uint8Array([255])], 'binary')), /UTF-8/)
  await assert.rejects(readFile(new File(['x'.repeat(1_000_001)], 'large')), /1 MB/)
})

test('track and clip IDs, selection and local mix follow a move, rename, undo and reopen', () => {
  const session = createSession(demo)
  session.setCue(1 + 3 / 16)
  const before = session.snapshot()
  const mix = monitorMix(session.project)
  mix.channels[2].muted = true
  const parts = demo.split(',\n\n  // ')
  const keys = parts.splice(2, 1)[0].replace('Glass Keys', 'Renamed')
  const moved = keys.replace(/(<)(\[[^\]]+\]) (\[[^\]]+\])/, '$1$3 $2')
  parts.splice(1, 0, moved)
  session.setDraft(parts.join(',\n\n  // '))
  session.applyDraft()
  const after = session.snapshot()
  assert.equal(session.selected, 1)
  assert.equal(session.cue, 3 / 16)
  assert.equal(after.track, before.track)
  assert.equal(after.clip, before.clip)
  assert.equal(after.ids[1].clips[1], before.ids[2].clips[0])
  mix.update(session.project)
  assert.equal(mix.channels[1].muted, true)
  assert.equal(mix.channels[2].muted, false)
  session.undo()
  assert.deepEqual(session.snapshot(), before)
  session.redo()
  assert.deepEqual(session.snapshot(), after)
  session.open(score(after.source, undefined, after.ids), after)
  assert.deepEqual(session.snapshot(), after)
  assert.equal(session.canUndo, false)
  session.open(score(after.source))
  assert.notEqual(session.snapshot().track, before.track)
})

test('mockup speed and vibrato controls survive import and speed changes invalidate cached onsets', () => {
  const keys = score(demo).tracks[2]
  const source = demo.slice(keys.start, keys.end)
  const session = createSession(source)
  session.setDraft(source + '.vib(2).vibmod(0.3).fast(2)')
  session.applyDraft()
  assert.equal(session.project.tracks[0].events.length, 256)
  session.setDraft(source + '.slow(2)')
  session.applyDraft()
  assert.equal(session.project.tracks[0].events.length, 64)
  assert.throws(() => score('note("[c4,e4,g4,b4,d5]*8").s("sine").fast(4).slow(0.25)'), /4096 pitched notes/)
  assert.throws(() => score(source + '.vib(100)'), /between 0 and 16/)
})

test('local writes are serialized, acknowledge only the latest commit and survive a failed write in memory', async () => {
  const states: State[] = []
  const writes: string[] = []
  let resume!: () => void
  const gate = new Promise<void>(resolve => { resume = resolve })
  const store = library(state => states.push(state), async (project, workspace) => {
    assert.equal(workspace.active, project.id)
    writes.push(project.title)
    if (project.title === 'first') await gate
    if (project.title === 'third') throw new Error('Quota')
  })
  const session = createSession(blankProject('test'))
  const save = (title: string, id = 'a') => store.save({
    ...session.snapshot(), id, title, code: false, device: 'Prism', modified: 1,
  })
  const one = save('first')
  const two = save('second')
  await Promise.resolve()
  assert.deepEqual(writes, ['first'])
  assert.deepEqual(states, ['Saving…', 'Saving…'])
  resume()
  await Promise.all([one, two])
  assert.deepEqual(writes, ['first', 'second'])
  assert.deepEqual(states, ['Saving…', 'Saving…', 'Saved locally'])
  session.setDraft('')
  await Promise.all([save('third'), save('fourth', 'b')])
  assert.equal(states.at(-1), 'Session only')
  assert.equal(store.projects.get('a')?.draft, '')
  assert.equal(store.projects.get('b')?.title, 'fourth')
  assert.equal(writes.at(-1), 'third')
})
