import { test, expect, type Page } from '@playwright/test'

// Elements whose size the interface scale sets. Each must grow by the same factor, so a length left in px shows up here.
const parts = [
  'header', '#play', '#position', '.lcd', '#settings summary', '#studio-tab',
  '.toolbar', '#undo', '#follow', '.caption', '.track', '.track-name', '.track button:not(.track-name)',
  '#steps .bank b', '#steps .bank small', '.selection h2',
  '#devices', '.insert', '.scope h3', '#preset', '.dials div', '.dials dt',
  'footer', '#devices-toggle',
]

async function open(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.goto('./')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await expect(page.locator('.track')).toHaveCount(5)
}

function measure(page: Page, selectors: string[]) {
  return page.evaluate(selectors => Object.fromEntries(selectors.map(selector => {
    const element = document.querySelector(selector)!
    const box = element.getBoundingClientRect()
    return [selector, { width: box.width, height: box.height, font: parseFloat(getComputedStyle(element).fontSize) }]
  })), selectors)
}

type Key = 'width' | 'height' | 'font'
// These are as wide as their text. Linux rounds glyph advances to whole pixels, so text width
// does not grow exactly with the font, and only their height and font size are compared.
const textWide = new Set(['#settings summary', '.scope h3', '#preset', '.dials dt'])

function expectScaled(small: Awaited<ReturnType<typeof measure>>, large: typeof small, factor: number, keys: Key[] = ['width', 'height', 'font']) {
  for (const [selector, size] of Object.entries(small)) {
    for (const key of keys) {
      if (key === 'width' && textWide.has(selector)) continue
      // Borders and hairlines stay 1px, so allow a pixel or two either way.
      expect.soft(Math.abs(large[selector][key] - size[key] * factor), `${selector} ${key}`)
        .toBeLessThanOrEqual(2 + size[key] * 0.01)
    }
  }
}

test('a larger screen shows the 1440 × 900 layout magnified', async ({ page }) => {
  await open(page, 1440, 900)
  const reference = await measure(page, parts)
  await page.setViewportSize({ width: 2160, height: 1350 })
  expectScaled(reference, await measure(page, parts), 1.5)
  // The smaller ratio wins, so a wide but short window fits its height and the timeline takes the extra width.
  await page.setViewportSize({ width: 2880, height: 1080 })
  expectScaled(reference, await measure(page, parts), 1.2, ['height', 'font'])
  await expect.poll(() => page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]))
    .toEqual([2880, 1080])
})

test('screens up to 1440 × 900 keep the reference size', async ({ page }) => {
  await open(page, 1440, 900)
  for (const [width, height] of [[1440, 900], [1280, 800], [1024, 768], [768, 1024], [1920, 700]]) {
    await page.setViewportSize({ width, height })
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('16px')
  }
})

for (const tempo of ['104', '128.25']) test(`the transport, the volume and the tabs never cover each other at ${tempo} BPM`, async ({ page }) => {
  await open(page, 1440, 900)
  await page.locator('#bpm').fill(tempo)
  await page.keyboard.press('Enter')
  await expect(page.locator('#bpm')).toHaveValue(tempo)
  for (const width of [320, 354, 355, 375, 390, 430, 500, 501, 541, 600, 601, 768, 900, 901, 1024, 1121, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const over = await page.evaluate(() => {
      const names = ['.brand', '.switches', '.lcd', '.output', '.views']
      const boxes = names.map(name => document.querySelector(name)!.getBoundingClientRect())
      const covered = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
      return boxes.flatMap((a, i) => [
        ...a.left < 0 || a.right > innerWidth ? [`${names[i]} leaves the screen`] : [],
        ...boxes.slice(i + 1).flatMap((b, j) => covered(a, b) ? [`${names[i]} covers ${names[i + 1 + j]}`] : []),
      ])
    })
    expect(over, `at ${width}px`).toEqual([])
    // The whole number is on show.
    expect(await page.locator('#bpm').evaluate((input: HTMLInputElement) => input.scrollWidth - input.clientWidth)).toBeLessThanOrEqual(0)
  }
})

test('the footer fits its buttons on tablets and laptops, with labels where they fit', async ({ page }) => {
  await open(page, 1440, 900)
  for (const [width, labels] of [[1024, true], [941, true], [940, false], [834, false]] as const) {
    await page.setViewportSize({ width, height: 900 })
    const footer = await page.evaluate(() => {
      const footer = document.querySelector('footer')!
      return { scroll: footer.scrollWidth, width: footer.clientWidth, page: document.documentElement.scrollWidth }
    })
    expect(footer.scroll, `footer at ${width}px`).toBeLessThanOrEqual(footer.width)
    expect(footer.page, `page at ${width}px`).toBe(width)
    await expect(page.locator('#voice-open span')).toBeVisible({ visible: labels })
  }
})

test('Monaco text follows the interface scale', async ({ page }) => {
  await open(page, 2160, 1350)
  await page.locator('#code-tab').click()
  await expect(page.locator('#editor .view-line').first()).toHaveCSS('font-size', '21px')
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.locator('#editor .view-line').first()).toHaveCSS('font-size', '14px')
})

test.describe('phones', () => {
  // Playwright has no phone mode for Firefox. Its layout there comes from the size alone.
  test.use({ hasTouch: true, isMobile: async ({ browserName }, use) => use(browserName !== 'firefox') })

  test('a wider phone shows the 375px layout magnified and both fit the screen', async ({ page }) => {
    const phone = parts.filter(selector => !['.insert', '.scope h3', '#preset', '.dials div', '.dials dt'].includes(selector))
    await open(page, 375, 812)
    const reference = await measure(page, phone)
    await page.setViewportSize({ width: 430, height: 932 })
    expectScaled(reference, await measure(page, phone), 430 / 375)
    const fits = async () => {
      for (const [width, height] of [[375, 812], [430, 932]]) {
        await page.setViewportSize({ width, height })
        await expect.poll(() => page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]))
          .toEqual([width, height])
      }
    }
    await fits()
    // Each lower panel shares the free height the same way.
    await page.getByRole('button', { name: 'Piano roll', exact: true }).tap()
    await expect(page.locator('#roll')).toBeVisible()
    await fits()
    await page.getByRole('button', { name: 'Mixer', exact: true }).tap()
    await expect(page.locator('#mixer')).toBeVisible()
    await fits()
    await page.getByRole('button', { name: 'Devices', exact: true }).tap()
    await page.getByRole('button', { name: 'Nova', exact: true }).tap()
    await expect(page.locator('#synth')).toBeVisible()
    await fits()
  })

  test('six or more tracks keep mute and solo big enough to touch', async ({ page }) => {
    await open(page, 375, 812)
    for (const count of ['06', '07', '08']) {
      await page.locator('#add-track summary').tap()
      await page.getByRole('button', { name: 'Add Pulse Drum track' }).tap()
      await expect(page.locator('#count')).toHaveText(count)
    }
    for (const button of await page.locator('.track button:not(.track-name)').all()) {
      const box = (await button.boundingBox())!
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(22)
    }
  })

  test('buttons keep a usable size and never overlap', async ({ page }) => {
    await open(page, 375, 812)
    for (const width of [320, 375, 430, 540]) {
      await page.setViewportSize({ width, height: 812 })
      const boxes = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(
        // A track name spans the whole column, so only its height is short.
        'header button, header summary, .toolbar button, .toolbar summary, .toolbar select, .track button:not(.track-name), #keyboard button, footer button',
      )].filter(element => element.checkVisibility()).map(element => {
        const box = element.getBoundingClientRect()
        return { name: element.getAttribute('aria-label') || element.textContent!.trim(), group: element.closest('header, .toolbar, .track, #keyboard, footer')!.className || element.closest('header, .toolbar, .track, #keyboard, footer')!.tagName, x: box.x, y: box.y, width: box.width, height: box.height }
      }))
      for (const box of boxes) {
        expect.soft(Math.min(box.width, box.height), `${box.name} at ${width}px`).toBeGreaterThanOrEqual(22)
        expect.soft(box.x, `${box.name} at ${width}px`).toBeGreaterThanOrEqual(0)
        expect.soft(box.x + box.width, `${box.name} at ${width}px`).toBeLessThanOrEqual(width + 0.5)
      }
      for (const [i, a] of boxes.entries()) {
        for (const b of boxes.slice(i + 1)) {
          if (a.group !== b.group) continue
          const overlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1
            && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1
          expect.soft(overlap, `${a.name} and ${b.name} at ${width}px`).toBe(false)
        }
      }
    }
  })
})
