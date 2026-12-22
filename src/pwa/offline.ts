import { create, get, icon } from '../studio/dom.ts'

type Prompt = Event & { prompt(): Promise<unknown> }

// Updates are checked again when a long session comes back to the tab, at most once an hour.
const recheck = 60 * 60 * 1000

// The gear menu offers to install Crust where the browser can, and hides the item once it is installed.
function mountInstall() {
  const item = create('button')
  item.id = 'install'
  item.hidden = true
  item.append(icon('app'), 'Install Crust…')
  get('open-settings').after(item)
  let offer: Prompt | undefined
  addEventListener('beforeinstallprompt', event => {
    event.preventDefault()
    offer = event as Prompt
    item.hidden = false
  })
  addEventListener('appinstalled', () => {
    offer = undefined
    item.hidden = true
  })
  item.onclick = () => {
    get<HTMLDetailsElement>('settings').open = false
    const prompt = offer
    offer = undefined
    item.hidden = true
    void prompt?.prompt().catch(() => {})
  }
}

// A bar under the header, like the sampled instruments note, so it covers no control.
function mountNote() {
  const note = create('div')
  note.id = 'update-note'
  note.role = 'status'
  note.hidden = true
  const text = create('span')
  const action = create('button', '', 'Reload')
  const later = create('button', 'later', 'Later')
  later.onclick = () => { note.hidden = true }
  note.append(text, action, later)
  document.querySelector('body > header')!.after(note)
  return (message: string, reload: () => void) => {
    text.textContent = message
    action.onclick = reload
    note.hidden = false
  }
}

// The built site works offline once the service worker has kept its files.
// A new version installs in the background and waits until the person chooses to reload.
export function mountOffline() {
  mountInstall()
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const workers = navigator.serviceWorker
  const show = mountNote()
  let controlled = !!workers.controller
  let reloading = false

  workers.addEventListener('controllerchange', () => {
    if (reloading) return location.reload()
    // The first version takes this page without a reload. A later one came from another tab.
    if (controlled) show('Crust was updated in another tab.', () => location.reload())
    controlled = true
  })

  workers.register('./sw.js').then(registration => {
    const offer = (next: ServiceWorker) => show('A new version of Crust is ready.', () => {
      reloading = true
      next.postMessage('update')
    })
    if (registration.waiting && workers.controller) offer(registration.waiting)
    registration.addEventListener('updatefound', () => {
      const next = registration.installing
      next?.addEventListener('statechange', () => {
        if (next.state === 'installed' && workers.controller) offer(next)
      })
    })
    let checked = Date.now()
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || Date.now() - checked < recheck) return
      checked = Date.now()
      void registration.update().catch(() => {})
    })
  }).catch(() => {
    // Without a service worker, for example in a private window that blocks it, Crust stays an ordinary page.
  })
}
