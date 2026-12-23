import { defineConfig, type Plugin } from 'vite'

// The page needs both fonts at once, and without this the browser finds them only after the stylesheet has loaded.
const fonts = (): Plugin => ({
  name: 'preload-fonts',
  transformIndexHtml: {
    order: 'post',
    handler: (_, { bundle }) => Object.keys(bundle ?? {}).filter(file => file.endsWith('.woff2')).map(file => ({
      tag: 'link', injectTo: 'head',
      attrs: { rel: 'preload', href: './' + file, as: 'font', type: 'font/woff2', crossorigin: true },
    })),
  },
})

export default defineConfig({
  base: './',
  plugins: [fonts()],
  // Discover the worker on a cold dev start so opening Code never reloads Studio.
  optimizeDeps: { include: ['monaco-editor/editor/editor.worker.js'] },
  build: { target: 'es2022' },
})
