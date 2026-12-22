import { execFileSync, spawn } from 'node:child_process'
import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test'

const url = 'http://127.0.0.1:4184/'
/** Press keys the way a person does, so the browser gets them first and decides what the page may see. */
const press = (keys: string) => execFileSync('xdotool', ['key', keys])

async function open(directory: string, args: string[]): Promise<{ context: BrowserContext, page: Page }> {
  const context = await chromium.launchPersistentContext(directory, {
    headless: false, viewport: null, serviceWorkers: 'block', args: ['--mute-audio', ...args],
  })
  const page = context.pages()[0] ?? await context.newPage()
  if (!page.url().startsWith(url)) await page.goto(url)
  await expect(page.locator('#play')).toBeEnabled()
  await page.bringToFront()
  await page.locator('.track-name').first().click()
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true)
  return { context, page }
}

test('an installed app keeps Ctrl W, Ctrl N and Ctrl T from the browser', async ({}, info) => {
  const { context, page } = await open(info.outputPath('profile'), ['--app=' + url])
  press('ctrl+w')
  await expect(page.locator('#live-hint-text')).toHaveText('Crust stays open. To close it, use the window’s own button.')
  press('ctrl+n')
  await expect(page.locator('#title')).toHaveText('Untitled')
  press('ctrl+t')
  await expect(page.getByRole('dialog')).toHaveAttribute('id', 'voice-dialog')
  press('ctrl+w')
  await page.waitForTimeout(500)
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(context.pages()).toHaveLength(1)
  await context.close()
})

test('an ordinary tab asks before Ctrl W closes it, and not before a reload', async ({}, info) => {
  const { context, page } = await open(info.outputPath('profile'), [])
  const asked: string[] = []
  page.on('dialog', dialog => {
    asked.push(dialog.type())
    return dialog.dismiss()
  })
  press('ctrl+w')
  await expect.poll(() => asked).toEqual(['beforeunload'])
  await expect(page.locator('#play')).toBeEnabled()

  await page.evaluate(() => { document.body.dataset.before = 'yes' })
  press('ctrl+r')
  await expect(page.locator('body[data-before]')).toHaveCount(0)
  await expect(page.locator('#play')).toBeEnabled()
  expect(asked).toHaveLength(1)
  await context.close()
})

/**
 * Chromium on its own, asked only to run expressions in the page. Its warnings about a test browser are off, because
 * their bars stay on the full screen and take a part of it from the page.
 */
async function bare(directory: string) {
  const port = 9333
  const browser = spawn(chromium.executablePath(), [
    '--remote-debugging-port=' + port, '--user-data-dir=' + directory, '--no-sandbox', '--no-first-run', '--mute-audio',
    '--password-store=basic', '--no-default-browser-check', '--test-type', '--disable-infobars', url,
  ], { stdio: 'ignore' })
  let address = ''
  await expect.poll(async () => {
    const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then(reply => reply.json(), () => []) as
      { type: string, url: string, webSocketDebuggerUrl: string }[]
    address = pages.find(item => item.type === 'page' && item.url.startsWith(url))?.webSocketDebuggerUrl ?? ''
    return address
  }, { timeout: 15_000 }).not.toBe('')
  const socket = new WebSocket(address)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  let last = 0
  /** The value of an expression, or 'closed' once the page is gone. */
  const evaluate = (expression: string) => new Promise<unknown>(resolve => {
    const id = ++last
    if (socket.readyState !== WebSocket.OPEN) return resolve('closed')
    socket.addEventListener('close', () => resolve('closed'), { once: true })
    socket.addEventListener('message', function reply(event) {
      const message = JSON.parse(String(event.data))
      if (message.id !== id) return
      socket.removeEventListener('message', reply)
      resolve(message.result?.result?.value)
    })
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, userGesture: true, returnByValue: true } }))
  })
  return { evaluate, close: () => { browser.kill() } }
}

test('the full screen keeps Ctrl W and Escape for Crust', async ({}, info) => {
  const { evaluate, close } = await bare(info.outputPath('profile'))
  try {
    await expect.poll(() => evaluate(`!document.getElementById('play').disabled`)).toBe(true)
    await evaluate(`document.getElementById('fullscreen-option').click()`)
    // The page is told before the window has grown. What is left over tells a small window from a bar of the browser.
    await expect.configure({ soft: true }).poll(() => evaluate(`({
      full: !!document.fullscreenElement, beside: screen.width - outerWidth, above: screen.height - outerHeight, bars: outerHeight - innerHeight,
    })`)).toEqual({ full: true, beside: 0, above: 0, bars: 0 })
    press('ctrl+w')
    await expect.poll(() => evaluate(`document.getElementById('live-hint-text').textContent`))
      .toBe('Crust stays open. To close it, use the window’s own button.')
    const open = `document.getElementById('settings-dialog').open`
    press('ctrl+comma')
    await expect.poll(() => evaluate(open)).toBe(true)
    press('Escape')
    await expect.poll(() => evaluate(open)).toBe(false)
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(await evaluate('!!document.fullscreenElement')).toBe(true)
  } finally {
    close()
  }
})
