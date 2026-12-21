import { format, control } from '../devices/controls.ts'
import { devices, presetOf, userPresets, type Device, type Preset } from '../devices/devices.ts'
import { checkName, deletePreset, importPresets, presetFile, savePreset } from '../devices/presets.ts'
import type { Parameter } from '../project/read.ts'
import { readFile, save } from '../storage/files.ts'
import { button, create, get } from './dom.ts'

export interface PresetActions {
  /** Saved presets changed, so menus and the Browser should show them. */
  changed(): void
  /** False when this browser cannot store them, so they last until the tab closes. */
  persistent: boolean
}

function describe(values: Preset) {
  const calls = Object.entries(values).flatMap(([key, value]) => key === 'sound' ? []
    : [`.${key}(${format(control(key as Parameter), value as number)})`])
  return (values.sound ? `.s("${values.sound}")` : '') + calls.join('')
}

// Presets someone saves belong to this browser. They can be exported and imported as a small JSON file.
export function mountPresets(actions: PresetActions) {
  const saveDialog = get<HTMLDialogElement>('preset-dialog')
  const form = get<HTMLFormElement>('preset-form')
  const name = get<HTMLInputElement>('preset-name')
  const error = get('preset-error')
  const manage = get<HTMLDialogElement>('presets-dialog')
  const list = get('preset-list')
  const status = get('presets-status')
  const file = get<HTMLInputElement>('preset-file')
  let pending: { device: Device, values: Preset } | undefined
  if (!actions.persistent) {
    get('preset-note').hidden = false
    get('presets-hint').textContent = 'This browser cannot store presets here, so they last until you close this tab. Export them to keep a copy.'
  }

  function showError(message = '') {
    error.textContent = message
    error.hidden = !message
  }

  function open(device: Device, values: Preset) {
    pending = { device, values }
    get('preset-title').textContent = `Save ${device.name} preset`
    get('preset-values').textContent = describe(values)
    name.value = ''
    showError()
    saveDialog.showModal()
  }

  name.oninput = () => showError()
  form.onsubmit = event => {
    event.preventDefault()
    if (!pending) return
    try {
      const chosen = checkName(pending.device, name.value)
      // A menu shows the first preset that matches, so a copy under a new name would never appear.
      const same = presetOf(pending.device, pending.values, pending.values.sound)
      if (same && same !== chosen) throw new RangeError(`These values are already the preset ${same}.`)
      savePreset(pending.device, chosen, pending.values)
      saveDialog.close()
      actions.changed()
    } catch (problem) {
      showError(problem instanceof Error ? problem.message : 'Could not save the preset.')
    }
  }
  get('cancel-preset').onclick = () => saveDialog.close()

  function render() {
    const entries = userPresets()
    list.replaceChildren()
    if (!entries.length) {
      list.append(create('p', 'nothing', 'No saved presets yet. Use + next to a device’s preset menu to save one.'))
    }
    for (const device of devices) {
      const own = entries.filter(entry => entry.device === device.id)
      if (!own.length) continue
      list.append(create('h3', '', device.name))
      for (const entry of own) {
        const row = create('div', 'row')
        row.title = describe(entry.values)
        const remove = button('Delete', `Delete ${device.name} preset ${entry.name}`, () => {
          deletePreset(entry.device, entry.name)
          status.textContent = `Deleted ${entry.name}.`
          actions.changed()
          render()
        })
        row.append(create('span', '', entry.name), remove)
        list.append(row)
      }
    }
    get<HTMLButtonElement>('export-presets').disabled = !entries.length
  }

  get('export-presets').onclick = () => {
    save('Crust presets.json', new Blob([presetFile()], { type: 'application/json' }))
    status.textContent = 'Exported.'
  }
  get('import-presets').onclick = () => file.click()
  file.onchange = async () => {
    const chosen = file.files?.[0]
    file.value = ''
    if (!chosen) return
    try {
      const count = importPresets(JSON.parse(await readFile(chosen)))
      status.textContent = `Imported ${count} ${count === 1 ? 'preset' : 'presets'}.`
      actions.changed()
    } catch (problem) {
      status.textContent = problem instanceof SyntaxError ? 'Choose a Crust presets file.'
        : problem instanceof Error ? problem.message : 'Could not import the presets.'
    }
    render()
  }

  return {
    open,
    manage() {
      status.textContent = ''
      render()
      manage.showModal()
    },
  }
}
