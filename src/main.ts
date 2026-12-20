import source from './project/glass-prelude.strudel?raw'
import { bars } from './project/read.ts'
import { monitorMix } from './audio/score.ts'
import { createSession } from './session/session.ts'
import { createOutput } from './audio/output.ts'
import { createTransport } from './audio/transport.ts'
import { mountTimeline, timeLabel } from './studio/timeline.ts'
import { mountDevices } from './studio/devices.ts'
import { get, initIcons, pressed } from './studio/dom.ts'

function report(error: unknown) {
  console.error(error)
  const alert = get('error')
  alert.textContent = 'Playback failed. Check your audio output and press Play to retry.'
  alert.hidden = false
}

function openStudio() {
  let frame = 0
  const session = createSession(source, syncEdit)
  const project = session.project
  const mix = monitorMix(project)
  const audio = createOutput(project.cps, () => mix.pattern(session.audibleTracks), report)
  const transport = createTransport(audio.engine, report, invalidate)
  const devices = mountDevices(session)
  const timeline = mountTimeline(project, mix, transport.seek, audio.refresh, devices.select, invalidate)
  const elapsed = get<HTMLInputElement>('elapsed')
  const play = get<HTMLButtonElement>('play')
  const position = get('position')
  const meter = document.querySelectorAll<HTMLElement>('.meter i')
  const level = get<HTMLInputElement>('volume')
  const undo = get<HTMLButtonElement>('undo')
  const redo = get<HTMLButtonElement>('redo')
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
  undo.title = 'Undo (' + shortcut + ' Z)'
  redo.title = 'Redo (' + shortcut + ' Shift Z)'
  get('history-keys').textContent = shortcut + ' Z / ' + shortcut + ' Shift Z'
  get('export-keys').textContent = shortcut + ' S'
  get('export').querySelector('kbd')!.textContent = shortcut + ' S'
  let muted = false

  function syncEdit() {
    audio.refresh()
    devices.refresh()
    undo.disabled = !session.canUndo
    redo.disabled = !session.canRedo
  }

  function history(forward: boolean) {
    devices.cancel()
    const index = forward ? session.redo() : session.undo()
    if (index !== undefined) timeline.select(index, true)
  }
  undo.onclick = () => history(false)
  redo.onclick = () => history(true)

  get('title').textContent = project.title
  get('bpm').textContent = String(project.bpm)
  get('length').textContent = `${bars} bars · ${timeLabel(bars, project.bpm, true)}`
  if (import.meta.env.PROD) {
    const link = get<HTMLAnchorElement>('source')
    link.href = './crust-source.zip'
    link.textContent = 'Download source and licenses'
    link.download = 'crust-source.zip'
  }

  // A paused transport only needs a frame for user input, such as a seek preview.
  function invalidate() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(render)
  }
  function render(now: number) {
    frame = 0
    const playing = transport.state === 'playing'
    const at = timeline.render(transport.position())
    const label = timeLabel(at, project.bpm, elapsed.checked)
    if (position.textContent !== label) position.textContent = label
    const action = transport.state === 'idle' ? 'Play' : 'Pause'
    if (play.ariaLabel !== action) {
      play.ariaLabel = action
      play.title = action + ' (Space)'
    }
    meter.forEach((bar, i) => {
      bar.style.transform = `scaleX(${playing ? audio.level(i) : 0})`
    })
    if (playing) {
      devices.render(now, at)
      invalidate()
    }
  }

  const toggle = () => {
    get('error').hidden = true
    void transport.toggle()
  }
  play.onclick = toggle
  play.disabled = false
  const stop = get<HTMLButtonElement>('stop')
  stop.disabled = false
  stop.onclick = () => transport.stop()
  get('loop').onclick = () => {
    transport.setLoop(!transport.loop)
    pressed(get('loop'), transport.loop)
  }
  get('previous').onclick = () => transport.seek((Math.floor(transport.position()) + bars - 1) % bars)
  get('next').onclick = () => transport.seek((Math.floor(transport.position()) + 1) % bars)
  function labelPosition() {
    const title = elapsed.checked ? 'Show bar position' : 'Show elapsed time'
    position.title = title
    position.ariaLabel = title
    invalidate()
  }
  elapsed.onchange = labelPosition
  position.onclick = () => elapsed.click()
  function volume() {
    audio.setVolume(muted ? 0 : level.valueAsNumber / 100)
    pressed(get('mute'), muted)
    get('mute').title = muted ? 'Unmute master' : 'Mute master'
    level.ariaValueText = level.value + '%'
  }
  level.oninput = () => { muted = false; volume() }
  get('mute').onclick = () => { muted = !muted; volume() }
  volume()

  const settings = get<HTMLDetailsElement>('settings')
  function closeMenu() {
    settings.open = false
    settings.querySelector('summary')!.focus()
  }
  function exportProject() {
    const { source, title } = session.project
    const file = new Blob([source], { type: 'text/plain;charset=utf-8' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(file)
    link.download = title.replace(/[^\w -]/g, '_') + '.strudel'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 2000)
    if (settings.open) closeMenu()
  }
  get('export').onclick = exportProject
  get('reset-mix').onclick = () => {
    level.value = '72'
    muted = false
    volume()
    timeline.reset()
    closeMenu()
  }
  for (const section of ['devices', 'keys']) {
    const option = get<HTMLInputElement>(section + '-option')
    const button = get(section + '-toggle')
    option.onchange = () => {
      if (section === 'devices' && !option.checked) devices.cancel()
      get(button.getAttribute('aria-controls')!).hidden = !option.checked
      pressed(button, option.checked)
    }
    button.onclick = () => option.click()
  }

  const info = get<HTMLDialogElement>('info')
  function dialog(help: boolean) {
    if (settings.open) closeMenu()
    get('about-content').hidden = help
    get('shortcut-list').hidden = !help
    get('info-title').textContent = help ? 'Keyboard shortcuts' : 'About Crust'
    info.showModal()
  }
  get('about').onclick = get('credits').onclick = () => dialog(false)
  get('shortcuts').onclick = get('help').onclick = () => dialog(true)
  document.addEventListener('pointerdown', event => {
    if (!settings.contains(event.target as Node)) settings.open = false
  })
  document.addEventListener('keydown', event => {
    if (info.open || event.altKey || event.isComposing) return
    const typing = event.target instanceof HTMLInputElement && event.target.type === 'number'
    if (event.metaKey || event.ctrlKey) {
      const key = event.key.toLowerCase()
      if (key === 's' && !event.shiftKey) {
        event.preventDefault()
        if (typing) (event.target as HTMLInputElement).blur()
        if (!event.repeat) exportProject()
      } else if (!typing && (key === 'z' || key === 'y')) {
        event.preventDefault()
        history(key === 'y' || event.shiftKey)
      }
      return
    }
    if (typing) return
    if (settings.open) {
      if (event.key === 'Escape') closeMenu()
      return
    }
    if (event.code === 'Space') {
      event.preventDefault()
      if (!event.repeat) event.shiftKey ? transport.stop() : toggle()
    }
    if (event.key === 'Home' && !(event.target instanceof HTMLInputElement)) {
      event.preventDefault()
      transport.seek(0)
    }
  })
  function syncFrame() {
    cancelAnimationFrame(frame)
    frame = 0
    invalidate()
  }
  window.addEventListener('blur', devices.cancel)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) devices.cancel()
    syncFrame()
  })
  window.addEventListener('pagehide', () => { transport.stop(); cancelAnimationFrame(frame) })
  window.addEventListener('pageshow', syncFrame)
  syncFrame()
}

initIcons()
try {
  openStudio()
} catch (error) {
  console.error(error)
  get('error').textContent = 'Could not open Glass Prelude. Reload the page to try again.'
  get('error').hidden = false
}
