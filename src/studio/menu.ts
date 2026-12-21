import { create, icon } from './dom.ts'

export interface MenuItem {
  label: string
  run(): void
  disabled?: boolean
  /** Marks an item that switches something on or off, such as Mute. */
  checked?: boolean
  /** Marks an item that removes something. */
  danger?: boolean
  /** A key that does the same, shown at the end of the item. */
  keys?: string
}
/** A line between groups of items. Leave out an item with false. */
export type MenuEntry = MenuItem | 'line' | false

const menu = create('div', 'menu context')
menu.role = 'menu'
menu.tabIndex = -1
menu.hidden = true
let trigger: HTMLElement | undefined
let entries: HTMLButtonElement[] = []

const enabled = () => entries.filter(item => !item.disabled)

function move(to: HTMLButtonElement | undefined) {
  to?.focus({ preventScroll: true })
}

export function closeMenu(restore = true) {
  if (menu.hidden) return false
  menu.hidden = true
  menu.replaceChildren()
  entries = []
  const from = trigger
  trigger = undefined
  if (restore && from?.isConnected) from.focus({ preventScroll: true })
  return true
}

export const menuOpen = () => !menu.hidden

/**
 * Opens a menu at a point on the screen and keeps it inside the window.
 * From the keyboard, the first item takes focus. Focus goes back to the trigger when the menu closes.
 */
export function openMenu(items: MenuEntry[], at: { x: number, y: number }, options: { label: string, from: HTMLElement, keyboard: boolean }) {
  closeMenu(false)
  if (!menu.isConnected) document.body.append(menu)
  trigger = options.from
  menu.ariaLabel = options.label
  let line = false
  for (const item of items) {
    if (!item) continue
    if (item === 'line') {
      line = menu.childElementCount > 0
      continue
    }
    if (line) menu.append(create('hr'))
    line = false
    const button = create('button')
    button.role = item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'
    if (item.checked !== undefined) button.ariaChecked = String(item.checked)
    button.tabIndex = -1
    button.disabled = !!item.disabled
    button.classList.toggle('danger', !!item.danger)
    if (item.checked !== undefined) button.append(icon('check'))
    button.append(create('span', '', item.label))
    if (item.keys) button.append(create('kbd', '', item.keys))
    button.onclick = () => {
      closeMenu()
      item.run()
    }
    entries.push(button)
    menu.append(button)
  }
  if (!entries.length) return
  menu.hidden = false
  // A menu that would cross the right edge opens to the left of the pointer, and one that would cross the bottom moves up.
  const margin = 4
  const { width, height } = menu.getBoundingClientRect()
  const x = at.x + width > innerWidth - margin ? Math.max(margin, at.x - width) : at.x
  const y = Math.max(margin, Math.min(at.y, innerHeight - margin - height))
  menu.style.left = x + 'px'
  menu.style.top = y + 'px'
  if (options.keyboard) move(enabled()[0])
  else menu.focus({ preventScroll: true })
}

menu.addEventListener('keydown', event => {
  const items = enabled()
  const at = items.indexOf(document.activeElement as HTMLButtonElement)
  if (event.metaKey || event.ctrlKey) {
    // A shortcut such as undo closes the menu and still works.
    closeMenu()
    return
  }
  if (event.key === 'ArrowDown') move(items[(at + 1) % items.length])
  else if (event.key === 'ArrowUp') move(items[(at <= 0 ? items.length : at) - 1])
  else if (event.key === 'Home') move(items[0])
  else if (event.key === 'End') move(items.at(-1))
  else if (event.key === 'Enter' || event.key === ' ') items[at]?.click()
  else if (event.key === 'Escape' || event.key === 'Tab') closeMenu()
  else if (event.key.length === 1) {
    // A letter moves to the next item that starts with it.
    const letter = event.key.toLowerCase()
    const order = [...items.slice(at + 1), ...items.slice(0, at + 1)]
    move(order.find(item => item.textContent!.toLowerCase().startsWith(letter)))
  }
  // Keys meant for the menu never reach the Studio's shortcuts, such as Space for play.
  event.preventDefault()
  event.stopPropagation()
})
menu.addEventListener('pointermove', event => {
  const item = (event.target as HTMLElement).closest('button')
  if (item && !item.disabled && document.activeElement !== item) move(item)
})
menu.addEventListener('contextmenu', event => event.preventDefault())
document.addEventListener('pointerdown', event => {
  if (!menu.contains(event.target as Node)) closeMenu(false)
}, true)
document.addEventListener('scroll', event => {
  if (!menu.contains(event.target as Node)) closeMenu(false)
}, true)
addEventListener('resize', () => closeMenu(false))
addEventListener('blur', () => closeMenu(false))
