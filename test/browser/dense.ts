import { expect, type Page } from '@playwright/test'

/** The tempo of the dense project, in bars. */
export const perMinute = 12

/** A full project: eight tracks of 24 bars with 32 steps, each on a bus of its own. */
export const dense = (() => {
  const names = ['Felt', 'Ice', 'Tail', 'Veil', 'Inner', 'Air', 'Breath', 'Sub']
  const scale = ['c', 'd', 'e', 'g', 'a']
  const tracks = names.map((name, track) => {
    const bars = Array.from({ length: 24 }, (_, bar) => '[' + Array.from({ length: 32 }, (_, step) =>
      step % 2 ? '_' : scale[(bar + step + track) % 5] + (2 + (track + (step >> 3)) % 5)).join(' ') + ']')
    return `  // ${name}\n  note("<${bars.join(' ')}>").s("${track % 2 ? 'sine' : 'triangle'}")\n    .gain(0.2).pan(0.5).orbit(${track})`
  })
  return `// Dense\nsetcpm(${perMinute})\nstack(\n${tracks.join(',\n\n')}\n)\n`
})()

export async function openDense(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#settings summary').click()
  await page.locator('#import').click()
  await (await chooser).setFiles({ name: 'Dense.strudel', mimeType: 'text/plain', buffer: Buffer.from(dense) })
  await expect(page.locator('.track')).toHaveCount(8)
  return () => expect(errors).toEqual([])
}
