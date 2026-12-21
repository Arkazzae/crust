import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

// Compare a build with the site that serves it. Every file must arrive byte for byte with a type the
// browser accepts: the asset paths, the Monaco and MP3 workers, the service worker, the manifest and the source archive included.
const [dir, site] = process.argv.slice(2)
if (!dir || !site) throw new Error('Usage: node scripts/check-site.ts <build directory> <site URL>')
const root = new URL(site.endsWith('/') ? site : site + '/')
const types: Record<string, RegExp> = {
  html: /^text\/html/, js: /javascript/, css: /^text\/css/, webmanifest: /^application\/(manifest\+)?json/, png: /^image\/png/,
}
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

const files = readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
  .sort()
if (!['index.html', 'crust-source.zip', 'sw.js', 'manifest.webmanifest'].every(file => files.includes(file))) {
  throw new Error(`${dir} is not a complete Crust build`)
}
// The site root serves index.html too.
const checks = [['', 'index.html'], ...files.map(file => [file, file])]
// A query keeps a cached copy of the previous deploy out of the comparison.
const token = Date.now().toString(36)

async function check([path, file]: string[]) {
  const url = new URL(path, root)
  url.searchParams.set('check', token)
  const response = await fetch(url)
  if (!response.ok) return `${url.pathname} answered ${response.status}`
  const type = response.headers.get('content-type') ?? ''
  const expected = types[file.split('.').pop()!]
  if (expected && !expected.test(type)) return `${url.pathname} arrived as ${type || 'no type'}`
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (hash(bytes) !== hash(readFileSync(join(dir, file)))) return `${url.pathname} differs from ${file}`
}

// A new deploy can take a minute to reach every edge.
let problems: string[] = []
for (let attempt = 1; attempt <= 6; attempt++) {
  problems = (await Promise.all(checks.map(check))).filter(problem => problem !== undefined)
  if (!problems.length) break
  if (attempt < 6) await new Promise(resolve => setTimeout(resolve, 20_000))
}
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`${root.href} serves all ${files.length} files of ${dir} unchanged.`)
