import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join, relative, sep } from 'node:path'

// Write the service worker after the build: node scripts/offline.ts [build directory]
// It keeps every file of the build for offline use, except the source archive and the install screenshots.
// The version is a hash of those files and the worker, so any change installs a new version.
const dir = process.argv[2] ?? 'dist'
const online = /^(crust-source\.zip|sw\.js|screenshots\/)/
const files = readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && !entry.name.startsWith('.'))
  .map(entry => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
  .filter(file => !online.test(file))
  .sort()
if (!files.includes('index.html') || !files.includes('manifest.webmanifest')) throw new Error(`${dir} is not a complete Crust build`)

const body = stripTypeScriptTypes(readFileSync('src/pwa/worker.ts', 'utf8'))
const hash = createHash('sha256').update(body)
for (const file of files) hash.update(file).update(readFileSync(join(dir, file)))
const version = hash.digest('hex').slice(0, 16)

writeFileSync(join(dir, 'sw.js'), `const crustFiles = ${JSON.stringify(files)}\nconst crustVersion = '${version}'\n${body}`)
console.log(`sw.js keeps ${files.length} files offline as version ${version}.`)
