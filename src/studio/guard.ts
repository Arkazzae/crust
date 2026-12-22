import { chord, mac } from './shortcuts.ts'

const modifiers = ['Control', 'Meta', 'Shift', 'Alt']
const closes = ['mod+w', 'mod+shift+w']
// Alt and an arrow moves clips here, and in a browser it leaves the page. A Mac browser uses ⌘ for that.
const leaves = ['alt+arrowleft', 'alt+arrowright', ...mac ? ['mod+arrowleft', 'mod+arrowright', 'mod+[', 'mod+]'] : []]
/** How long after a key press the page can still be closing because of it, as it does for a reload. */
const recent = 500

/**
 * Keeps a slip of the hand from closing Crust. An installed app and the full screen hand Ctrl W to the page, so there it
 * does nothing. An ordinary tab closes without telling the page which key did it, so the browser asks first.
 */
export function mountGuard(actions: {
  /** Whether closing now would lose something, such as a take that is recording. */
  busy(): boolean
  say(text: string): void
}) {
  /** Ctrl or ⌘ is down. */
  let held = false
  /** When the page last saw another key together with it. */
  let seen = -Infinity
  const holding = (event: KeyboardEvent | PointerEvent) => event.ctrlKey || event.metaKey

  addEventListener('keydown', event => {
    held = holding(event)
    if (closes.includes(chord(event))) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) actions.say('Crust stays open. To close it, use the window’s own button.')
    } else if (held && !modifiers.includes(event.key)) seen = performance.now()
  }, true)
  addEventListener('keyup', event => { held = holding(event) }, true)
  // A key let go in another window is never reported here.
  addEventListener('pointermove', event => { held &&= holding(event) }, { capture: true, passive: true })
  addEventListener('blur', () => { held = false })

  addEventListener('keydown', event => {
    if (event.defaultPrevented || !leaves.includes(chord(event))) return
    const target = event.target
    if (target instanceof Element && target.closest('input:not([type=range]), textarea, select, #editor')) return
    event.preventDefault()
  })

  addEventListener('beforeunload', event => {
    // The page sees Ctrl R and F5, and never the keys that close a tab. So Ctrl held down alone means one of those.
    const closing = held && performance.now() - seen > recent
    if (!closing && !actions.busy()) return
    event.preventDefault()
    // Older Safari only looks at this.
    event.returnValue = true
  })
}
