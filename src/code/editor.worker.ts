import { initialize } from 'monaco-editor/editor/editor.worker.js'
import { readProject, SourceError } from '../project/read.ts'

export type Issue = Pick<SourceError, 'message' | 'start' | 'end'>

function check(text: string): Issue | undefined {
  try {
    readProject(text)
  } catch (error) {
    if (error instanceof SourceError) {
      return { message: error.message, start: error.start, end: error.end }
    }
  }
}

export type Diagnostics = { check(text: string): Promise<Issue | undefined> }
initialize(() => ({ check }))
