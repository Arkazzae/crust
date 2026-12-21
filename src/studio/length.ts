import { rest } from '../project/grid.ts'
import { maxBars } from '../project/read.ts'
import type { Session } from '../session/session.ts'
import { create, get } from './dom.ts'

// The project's length in bars. Shortening asks first when the bars it removes hold notes.
export function mountLength(session: Session, report: (error: unknown) => void) {
  const select = get<HTMLSelectElement>('bar-count')
  const dialog = get<HTMLDialogElement>('length-dialog')
  let pending = 0

  select.replaceChildren(...Array.from({ length: maxBars }, (_, i) => {
    const option = create('option', '', `${i + 1} ${i ? 'bars' : 'bar'}`)
    option.value = String(i + 1)
    return option
  }))

  function render() {
    select.value = String(session.project.length)
  }

  function apply(count: number) {
    try {
      session.setLength(count)
    } catch (error) {
      report(error)
    }
    render()
  }

  select.onchange = () => {
    const count = Number(select.value)
    const { tracks, length } = session.project
    const lost = tracks.some(track => track.grid?.slice(count).some(bar => bar.steps.some(step => step.note !== rest)))
    if (!lost) return apply(count)
    pending = count
    get('length-title').textContent = count === length - 1 ? `Remove bar ${length}?` : `Remove bars ${count + 1}–${length}?`
    dialog.showModal()
  }
  get('cancel-length').onclick = () => dialog.close()
  get('confirm-length').onclick = () => {
    dialog.close()
    apply(pending)
  }
  dialog.onclose = render

  render()
  return { render }
}
