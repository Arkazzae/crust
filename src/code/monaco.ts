import * as monaco from 'monaco-editor/editor/editor.api.js'
import EditorWorker from './editor.worker.ts?worker'
import type { Diagnostics, Issue } from './editor.worker.ts'
import { scale } from '../studio/scale.ts'
import 'monaco-editor/editor/contrib/linesOperations/browser/linesOperations.js'
import 'monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js'
import 'monaco-editor/editor/contrib/find/browser/findController.js'
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching.js'
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard.js'
import 'monaco-editor/editor/contrib/snippet/browser/snippetController2.js'
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js'
import 'monaco-editor/editor/contrib/hover/browser/hoverContribution.js'
import 'monaco-editor/editor/contrib/comment/browser/comment.js'
import 'monaco-editor/editor/contrib/toggleTabFocusMode/browser/toggleTabFocusMode.js'
import 'monaco-editor/languages/definitions/javascript/register.js'
import { limits, ranges, type Span } from '../project/read.ts'

self.MonacoEnvironment = { getWorker: () => new EditorWorker() }

monaco.editor.defineTheme('crust', {
  base: 'vs-dark', inherit: true,
  rules: [
    { token: 'identifier', foreground: 'f4ce98' },
    { token: 'number', foreground: 'ff9864' },
    { token: 'comment', foreground: 'aaa9b6' },
    { token: 'string', foreground: '8bd6bd' },
    { token: 'delimiter', foreground: 'c1bccf' },
  ],
  colors: {
    'editor.background': '#141518', 'editor.foreground': '#f0efea',
    'editor.lineHighlightBackground': '#24252b', 'editor.lineHighlightBorder': '#24252b',
    'editor.selectionBackground': '#874725', 'editor.inactiveSelectionBackground': '#603f30',
    'editorLineNumber.foreground': '#777982', 'editorLineNumber.activeForeground': '#ff915a',
    'editorCursor.foreground': '#ff955e', 'editorError.foreground': '#ff795f',
    'editorIndentGuide.background1': '#303138', 'editorIndentGuide.activeBackground1': '#505158',
    'editorWidget.background': '#252629', 'focusBorder': '#ff874e',
  },
})

// Use the JavaScript tokenizer with completions limited to the supported Strudel calls.
monaco.languages.registerCompletionItemProvider('javascript', {
  triggerCharacters: ['.'],
  provideCompletionItems(model, position) {
    const word = model.getWordUntilPosition(position)
    const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn)
    const prefix = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1).trimEnd()
    const keys = prefix.endsWith('.') ? ['s', 'velocity', ...Object.keys(ranges)] : ['note', 'stack', 'setcpm']
    return { suggestions: keys.map(key => ({
      label: key, range, kind: monaco.languages.CompletionItemKind.Function,
      insertText: key + '($1)', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
    })) }
  },
})

interface Actions {
  edit(text: string): void
  issue(message: string): void
  cursor(offset: number, label: string): void
  apply(): void
  leaveEditor(): void
  download(): void
}

// The editor text follows the interface scale, like the rest of the page.
function sized(by: number) {
  return { fontSize: Math.round(14 * by * 2) / 2, lineHeight: Math.round(23 * by), padding: { top: Math.round(16 * by), bottom: Math.round(14 * by) } }
}

export function mountEditor(container: HTMLElement, value: string, actions: Actions) {
  let size = scale()
  const editor = monaco.editor.create(container, {
    value, language: 'javascript', theme: 'crust', ariaLabel: 'Strudel code',
    fontFamily: 'IBM Plex Mono, monospace', ...sized(size), tabSize: 2,
    minimap: { enabled: false }, scrollBeyondLastLine: false, wordWrap: 'on', wrappingIndent: 'indent',
    lineNumbersMinChars: 3, automaticLayout: true,
    folding: false, stickyScroll: { enabled: false }, contextmenu: false,
    fixedOverflowWidgets: true, quickSuggestions: { other: false, comments: false, strings: false },
    wordBasedSuggestions: 'off', bracketPairColorization: { enabled: false },
    renderLineHighlight: 'all', overviewRulerBorder: false,
  })
  const model = editor.getModel()!
  // Monaco keeps a UTF-8 BOM outside its editable buffer. Acorn counts it in source offsets.
  let prefix = value.startsWith('\uFEFF') ? 1 : 0
  const offset = () => model.getOffsetAt(editor.getPosition()!) + prefix
  let syncing = false
  let timer: ReturnType<typeof setTimeout>
  let version = 0

  // Background checks are optional. Apply always validates the exact draft again.
  function diagnostics() {
    try {
      const worker = new EditorWorker()
      const client = monaco.editor.createWebWorker<Diagnostics>({ worker })
      worker.addEventListener('error', () => client.dispose(), { once: true })
      return client
    } catch { return undefined }
  }
  const client = diagnostics()
  editor.onDidChangeModelContent(() => {
    if (syncing) return
    const text = model.getValue(undefined, true)
    actions.edit(text)
    const request = ++version
    clearTimeout(timer)
    if (!client) return
    timer = setTimeout(async () => {
      try {
        const proxy = await client.getProxy()
        // One character over the limit is enough to say that a draft is too long.
        const issue = await proxy.check(text.slice(0, limits.source + 1))
        if (issue && request === version) actions.issue(mark(issue, false) + ' · ' + issue.message)
      } catch {
        // A blocked worker leaves explicit validation and playback available.
      }
    }, 280)
  })
  addEventListener('resize', () => {
    if (scale() === size) return
    size = scale()
    editor.updateOptions(sized(size))
  })
  let width = editor.getLayoutInfo().width
  editor.onDidLayoutChange(layout => {
    if (layout.width && width !== layout.width) {
      width = layout.width
      editor.revealPositionInCenter(editor.getPosition()!, monaco.editor.ScrollType.Immediate)
    }
  })
  editor.onDidChangeCursorPosition(({ position }) => {
    if (!syncing) actions.cursor(offset(), `Ln ${position.lineNumber}, Col ${position.column}`)
  })
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, actions.apply)
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, actions.download)
  editor.addCommand(monaco.KeyCode.Escape, actions.leaveEditor,
    'editorTextFocus && !suggestWidgetVisible && !findWidgetVisible && !inSnippetMode')

  function range(span: Span) {
    return monaco.Range.fromPositions(model.getPositionAt(span.start - prefix), model.getPositionAt(span.end - prefix))
  }
  function mark(error?: Issue, focus = true) {
    version++
    clearTimeout(timer)
    const span = error && range(error)
    monaco.editor.setModelMarkers(model, 'crust', error && span ? [{
      ...span, message: error.message, severity: monaco.MarkerSeverity.Error,
    }] : [])
    if (span) {
      if (focus) {
        editor.setPosition(span.getStartPosition())
        editor.revealRangeInCenterIfOutsideViewport(span, monaco.editor.ScrollType.Immediate)
        editor.focus()
      }
      return `Line ${span.startLineNumber}, column ${span.startColumn}`
    }
  }
  return {
    offset, mark,
    sync(source: string, keepView: boolean) {
      // Start a new typing history after Apply without losing the cursor or scroll position.
      const state = keepView ? editor.saveViewState() : null
      syncing = true
      try {
        prefix = source.startsWith('\uFEFF') ? 1 : 0
        editor.setValue(source)
        editor.layout()
        if (state) {
          editor.restoreViewState(state)
          editor.focus()
        }
        mark()
      } finally {
        syncing = false
      }
    },
    reveal(span: Span) {
      const selection = range(span)
      editor.setSelection(selection)
      editor.revealRangeInCenter(selection, monaco.editor.ScrollType.Immediate)
      editor.focus()
    },
  }
}
