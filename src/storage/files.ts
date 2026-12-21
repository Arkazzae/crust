import { resolution } from '../project/grid.ts'
import { defaultBars, SourceError } from '../project/read.ts'

export function blankProject(title: string) {
  const rest = '[' + Array(resolution).fill('~').join(' ') + ']'
  const notes = '<' + Array(defaultBars).fill(rest).join(' ') + '>'
  return `// ${title}
setcpm(26)

stack(
  // Glass Keys
  note("${notes}").s("triangle").lpf(3400).lpq(2.2).hpf(90)
)
`
}

export function safeName(title: string) {
  return title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || 'Untitled'
}

export function save(name: string, file: Blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 2000)
}

export function download(title: string, value: string | File, draft = false) {
  const file = typeof value === 'string' ? new Blob([value], { type: 'text/plain;charset=utf-8' }) : value
  save(safeName(title) + (draft ? '.draft.strudel' : '.strudel'), file)
}

export async function readFile(file: File) {
  if (file.size > 1_000_000) throw new Error('Choose a UTF-8 file up to 1 MB and 240,000 characters.')
  const bytes = await file.arrayBuffer()
  try {
    // Preserve the BOM and line endings for byte-identical applied exports.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new Error('Choose a UTF-8 text file.')
  }
}

export function describe(error: unknown, source?: string) {
  if (source !== undefined && error instanceof SourceError) {
    const lines = source.slice(0, error.start).split(/\r\n?|\n/)
    return `Line ${lines.length}, column ${lines.at(-1)!.length + 1} · ${error.message}`
  }
  return error instanceof Error ? error.message : 'Could not read the file.'
}
