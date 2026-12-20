import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  // Discover the worker on a cold dev start so opening Code never reloads Studio.
  optimizeDeps: { include: ['monaco-editor/editor/editor.worker.js'] },
  build: { target: 'es2022' },
})
