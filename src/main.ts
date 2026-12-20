import source from './project/glass-prelude.strudel?raw'
import { bars } from './project/read.ts'
import { monitorMix, score } from './audio/score.ts'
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
  const project = score(source)
  const mix = monitorMix(project)
  const audio = createOutput(project.cps, mix.pattern, report)
  const transport = createTransport(audio.engine, report, invalidate)
  const devices = mountDevices()
  const timeline = mountTimeline(project, mix, transport.seek, audio.refresh, devices.select, invalidate)
  const elapsed = get<HTMLInputElement>('elapsed')
  const play = get<HTMLButtonElement>('play')
  const position = get('position')
  const meter = document.querySelectorAll<HTMLElement>('.meter i')
  const level = get<HTMLInputElement>('volume')
  let muted = false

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
    if (info.open || event.altKey || event.metaKey || event.ctrlKey) return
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
  document.addEventListener('visibilitychange', syncFrame)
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
