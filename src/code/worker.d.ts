// The ESM worker entry in Monaco 0.58 ships without declarations.
declare module 'monaco-editor/editor/editor.worker.js' {
  export function initialize(create: () => object): void
}
