import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { strToU8, zipSync } from 'fflate'

// Ship source alongside the static site without adding it to the startup download.
// Only these paths are part of the build. Never archive a working directory wholesale.
const archive: Record<string, Uint8Array> = {}
function add(file: string, name = file) {
  archive[name] = readFileSync(file)
}

for (const path of ['index.html', 'package.json', 'package-lock.json', 'tsconfig.json',
  'vite.config.ts', 'playwright.config.ts', 'scripts/source.ts', 'scripts/offline.ts', 'scripts/icons.ts',
  'docs/assets/mark.svg', 'docs/assets/wordmark.svg', 'LICENSE']) add(path)

// The manifest and its icons are copied to the site as they are. The install screenshots stay out.
for (const dir of ['src', 'test', 'public']) {
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(ts|css|strudel|webmanifest|png)$/.test(entry.name) || /screenshots/.test(entry.parentPath)) continue
    const path = entry.parentPath.replaceAll('\\', '/') + '/' + entry.name
    add(path)
  }
}

const engines = ['@strudel/core', '@strudel/pattern', '@strudel/mini', '@strudel/draw',
  '@strudel/webaudio', 'superdough']
for (const name of engines) {
  const dir = 'node_modules/' + name
  for (const file of readdirSync(dir)) {
    if (/\.(m?js|pegjs|json)$/.test(file)) add(dir + '/' + file, 'upstream/' + name + '/' + file)
  }
}

// The MP3 encoder is LGPL-3.0. Ship the exact module the build bundles beside its license.
for (const file of ['package.json', 'README.md', 'dist/lamejs.js']) {
  add('node_modules/@breezystack/lamejs/' + file, 'upstream/@breezystack/lamejs/' + file)
}
for (const file of ['LGPL-3.0.txt', 'GPL-3.0.txt']) add('docs/licenses/' + file, 'upstream/@breezystack/lamejs/' + file)

for (const name of [...engines, '@phosphor-icons/core', '@fontsource-variable/archivo',
  '@fontsource/ibm-plex-mono', 'acorn', 'fraction.js', 'nanostores', '@breezystack/lamejs', 'fflate']) {
  add('node_modules/' + name + '/LICENSE', 'upstream/' + name + '/LICENSE')
}
for (const file of ['monaco-editor/LICENSE', 'monaco-editor/ThirdPartyNotices.txt', '@vscode/diff/LICENSE',
  'dompurify/LICENSE', 'dompurify/LICENSE-MPL', 'marked/LICENSE.md', '@types/trusted-types/LICENSE']) {
  add('node_modules/' + file, 'upstream/' + file)
}
archive['README.md'] = strToU8(`# Crust Studio

Use Node.js 24 or newer. Run npm ci, npm test and npm run build in this
directory. Serve dist/ over HTTP with npm run preview or run npm run dev.

Crust © 2026 Arkazzae. Original files use the MIT license in LICENSE.
The combined build with Strudel and SuperDough is provided under
AGPL-3.0-or-later, without warranty. See upstream/@strudel/core/LICENSE.
The pinned engine sources and runtime license notices are in upstream/.
https://codeberg.org/uzu/strudel

Code uses Microsoft Monaco Editor (MIT), installed by npm ci with the other
pinned dependencies. Its notices are in upstream/monaco-editor/.

MP3 export loads LAME through @breezystack/lamejs (LGPL-3.0) in a separate
worker. Its module and license are in upstream/@breezystack/lamejs/. Stem
export zips files with fflate (MIT).

Glass Prelude adapts bars 1–8 of J. S. Bach's Prelude in C major, BWV 846,
from the public-domain Bach-Gesellschaft edition, volume XIV, edited by
Franz Kroll in 1866. https://imslp.org/wiki/Special:ReverseLookup/2206
`)
writeFileSync('dist/crust-source.zip', zipSync(archive))
