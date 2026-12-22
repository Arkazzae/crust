import { get } from './dom.ts'
import { shortcut } from './shortcuts.ts'

const pages = ['playback', 'recording', 'midi', 'sounds', 'display', 'shortcuts'] as const
export type SettingsPage = typeof pages[number]

/** The settings window. It shows one page at a time and opens on the last one, unless a button asks for its own. */
export function mountSettings(opening: () => void) {
  const dialog = get<HTMLDialogElement>('settings-dialog')
  const body = get('settings-pages')
  const tab = (page: SettingsPage) => get(page + '-tab')
  let current: SettingsPage = 'playback'

  function show(page: SettingsPage) {
    current = page
    for (const item of pages) {
      tab(item).setAttribute('aria-selected', String(item === page))
      tab(item).tabIndex = item === page ? 0 : -1
      get(item + '-page').hidden = item !== page
    }
    body.scrollTop = 0
    if (dialog.open) tab(page).focus()
  }

  for (const [i, page] of pages.entries()) {
    tab(page).onclick = () => show(page)
    tab(page).onkeydown = event => {
      const last = pages.length - 1
      const to = {
        ArrowDown: i === last ? 0 : i + 1, ArrowRight: i === last ? 0 : i + 1,
        ArrowUp: i === 0 ? last : i - 1, ArrowLeft: i === 0 ? last : i - 1, Home: 0, End: last,
      }[event.key]
      if (to === undefined || event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      show(pages[to])
    }
  }
  // The keys that open the window close it again, and never reach the browser's own settings. A field in it can keep the
  // focus for a moment after it closed, and then these keys are to open it.
  dialog.addEventListener('keydown', event => {
    if (!dialog.open || shortcut(event)?.action !== 'settings') return
    event.preventDefault()
    if (!event.repeat) dialog.close()
  })
  show(current)

  return {
    open(page = current) {
      opening()
      show(page)
      dialog.showModal()
      tab(page).focus()
    },
    close: () => dialog.close(),
  }
}
