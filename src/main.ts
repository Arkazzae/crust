import source from './project/glass-prelude.strudel?raw'
import { monitorMix, type Voice } from './audio/score.ts'
import { openLibrary } from './storage/library.ts'
import { mountProjects, reportStorage } from './storage/projects.ts'
import { download } from './storage/files.ts'
import { createSession, type Change } from './session/session.ts'
import { createOutput } from './audio/output.ts'
import { flatMaster } from './audio/master.ts'
import { roomSizes } from './project/orbits.ts'
import { createTransport } from './audio/transport.ts'
import { loopLabel, mountTimeline, timeLabel, type Loop } from './studio/timeline.ts'
import { mountDevices } from './studio/devices.ts'
import { mountDrop } from './studio/drop.ts'
import { mountSamples } from './studio/samples.ts'
import { setOwnSounds } from './studio/sound-menu.ts'
import { isOwnName } from './project/samples.ts'
import { mountMixer } from './studio/mixer.ts'
import { mountSounds } from './studio/sounds.ts'
import { mountInspector } from './studio/inspector.ts'
import { mountTrackMenu } from './studio/tracks.ts'
import { mountBrowser } from './studio/browser.ts'
import { mountExport } from './studio/export.ts'
import { mountFreeze } from './studio/freeze.ts'
import { mountLength } from './studio/length.ts'
import { mountLoad } from './studio/load.ts'
import { mountPresets } from './studio/presets.ts'
import { loadPresets, persistPresets } from './devices/presets.ts'
import { mountCode } from './code/view.ts'
import { mountDirect } from './studio/direct.ts'
import { mountOffline } from './pwa/offline.ts'
import { mountLive } from './studio/live.ts'
import { mountVoice } from './studio/voice.ts'
import { mountTempo } from './studio/tempo.ts'
import { mountRecorder } from './studio/record.ts'
import { sounding } from './audio/live.ts'
import { create, get, initIcons, keyTarget, pressed } from './studio/dom.ts'
import { mountGuard } from './studio/guard.ts'
import { mountSettings } from './studio/settings.ts'
import { label as keysOf, mac, shortcut, type Action } from './studio/shortcuts.ts'

let notice: ReturnType<typeof setTimeout> | undefined

function report(error: unknown) {
  console.error(error)
  clearTimeout(notice)
  const alert = get('error')
  alert.textContent = 'Playback failed. Check your audio output and press Play to retry.'
  alert.hidden = false
}

// An edit Studio cannot express leaves the project as it was and says why.
function warn(error: unknown) {
  console.error(error)
  const alert = get('error')
  alert.textContent = error instanceof Error ? error.message : 'Studio could not make that change.'
  alert.hidden = false
  clearTimeout(notice)
  notice = setTimeout(() => { alert.hidden = true }, 5000)
}

async function openStudio() {
  const library = await openLibrary(reportStorage)
  const prefs = library.preferences
  let projects: ReturnType<typeof mountProjects> | undefined
  let frame = 0
  let cue = 0
  const session = createSession(source, syncEdit)
  const mix = monitorMix(session.project)
  // Own samples stay in this browser with the project. A missing file leaves its track silent until it is loaded.
  const samples = mountSamples(session, library.blobs, {
    report: warn,
    changed() {
      ownSounds()
      inspector.render()
      projects?.save(true)
    },
    loaded() {
      ownSounds()
      freezer.sync()
      audio.refresh()
      sounds?.sync()
      inspector.render()
    },
    closeMenu: () => closeMenu(),
  })
  function ownSounds() {
    setOwnSounds([...samples.list().map(item => item.name), ...session.project.tracks.map(track => track.synth).filter(isOwnName)])
  }
  // Sampled instruments load once this browser allows them, and Play asks first when it does not.
  let sounds: ReturnType<typeof mountSounds> | undefined
  const audio = createOutput(session.project.cps,
    cycle => mix.pattern(cycle === undefined ? session.audibleTracks : recorder.heard(cycle), sounds?.playable, freezer.recordingOf),
    report, () => sounds?.prepare() ?? Promise.resolve(), load => monitor.update(load))
  const monitor = mountLoad(session, index => timeline.select(index))
  const transport = createTransport(audio.engine, report, invalidate, () => session.project.length)
  // The master belongs to the project in this browser and stays out of undo.
  let master = flatMaster
  // Every sound of these tracks is ready, after asking for what has to load first.
  async function ready(tracks: readonly Voice[]) {
    const files = [...new Set(tracks.map(track => track.synth).filter(name => isOwnName(name) && !samples.ready(name)))]
    if (files.length) throw new Error(`This browser has no file for ${files.join(', ')}. Load it in the Inspector, or give its track another sound.`)
    return sounds?.ensure(tracks) ?? true
  }
  // A frozen track plays from a recording until it changes.
  const freezer = mountFreeze(session, {
    rate: () => audio.rate,
    sounds: ready,
    sample: name => samples.list().find(item => item.name === name),
    changed() {
      audio.refresh()
      frosted()
    },
    progress: frosted,
    say: text => live.say(text),
    report: warn,
  })
  function frosted() {
    timeline.paintFrost()
    inspector.renderFreeze()
  }
  const exporter = mountExport(session, {
    release() {
      voice.release()
      transport.stop()
      live.release()
      return audio.detach()
    },
    master: () => master,
    sounds: ready,
  })
  // The Browser lists presets for the device shown in the rack.
  let deviceShown = () => {}
  const devices = mountDevices(session, 'Prism', {
    pick() {
      saveView()
      deviceShown()
    },
    code: range => code.edit(range),
    report: warn,
    savePreset: (item, values) => presets.open(item, values),
    sounds: () => void sounds?.ensure(),
    choose: bar => timeline.choose(bar),
    hold: () => timeline.hold(),
  })
  // The timeline reports mute and solo before the mixer below exists.
  let mixer: ReturnType<typeof mountMixer> | undefined
  let barShown = () => {}
  const loop: Loop = {
    get range() { return transport.range },
    get on() { return transport.loop },
    set(range) {
      transport.setRange(range)
      labelLoop()
      // Choosing bars plays them next. A take that is running gets there on its own.
      const chosen = transport.range
      const at = transport.position()
      if (chosen && !recorder.active && (at < chosen.from || at >= chosen.to)) seek(chosen.from)
    },
  }
  const timeline = mountTimeline(session, mix, {
    seek, loop, invalidate, refresh: audio.refresh, selectDevice: devices.select, report: warn,
    playing: () => transport.state === 'playing',
    code: range => code.edit(range),
    mixed: () => mixer?.render(),
    shown: () => barShown(),
    settle: () => recorder.finish(),
    hear: (pitch, level) => live.hear(pitch, level),
    remove: () => inspector.remove(),
    frost: id => freezer.stateOf(id),
  })
  mixer = mountMixer(session, mix, {
    select: index => timeline.select(index),
    changed: () => timeline.updateMix(),
    report: warn,
    master: () => master,
    setMaster(next, save) {
      master = next
      audio.setMaster(next)
      if (save) saveView()
    },
  })
  const length = mountLength(session, warn)
  const inspector = mountInspector(session, {
    code(range) {
      // A drawer would cover the Studio again on the way back from Code.
      closeDrawer(false)
      code.edit(range)
    },
    report: warn,
    sounds: () => void sounds?.ensure(),
    midi: index => projects?.chooseMidi(index),
    samples,
    freezer,
    notes: { at: timeline.notesAt, settle: timeline.settle },
  })
  // The Inspector's bar tools follow the bar on the keys.
  // A device can sound different from one bar to the next.
  barShown = () => {
    devices.refresh()
    mixer?.render()
    browser.render()
    inspector.render()
  }
  const added = (name: string) => { get('arrange-status').textContent = `Added ${name}` }
  const trackMenu = mountTrackMenu(session, { report: warn, added, sounds: () => void sounds?.ensure() })
  const browser = mountBrowser(session, {
    rack: devices,
    select: index => timeline.select(index),
    showDevices() {
      if (!prefs.devices) get('devices-option').click()
    },
    added,
    sounds: () => void sounds?.ensure(),
    done: () => closeDrawer(),
    report: warn,
  })
  deviceShown = () => browser.render()
  sounds = mountSounds(session, {
    allowed: () => prefs.network,
    allow(on) {
      prefs.network = on
      saveView()
    },
    loaded: () => audio.refresh(),
    report: warn,
    own: samples,
  })
  loadPresets(library.presets)
  persistPresets(list => {
    library.savePresets?.(list).catch(() => warn(new Error('Saved presets stay until you close this tab. Export them to keep them.')))
  })
  const presets = mountPresets({
    persistent: !!library.savePresets,
    changed() {
      devices.refresh()
      browser.render()
    },
  })
  // Notes played live go to the selected track, through its devices and the master, as playback does.
  const live = mountLive(session, {
    audio,
    playable: track => sounds?.playable(track) ?? true,
    program: number => devices.program(number),
    prefs,
    savePrefs: saveView,
    open: () => preferences.open('midi'),
    linksChanged: saveView,
    sounding: invalidate,
    report: warn,
  })
  // An audio take records the input from the cue's bar, after a count-in, onto a new track that plays it.
  const voice = mountVoice(session, {
    transport, audio, samples, prefs,
    savePrefs: saveView,
    say: live.say,
    offer: live.offer,
    report: warn,
    studio: () => !get('studio').hidden,
    cue(at) {
      cue = at
      session.setCue(at)
      transport.stop(at)
    },
    before: () => recorder.finish(),
  })
  get('voice-open').onclick = () => voice.open()
  // Settings of this browser, and the ones the project does not hold.
  const preferences = mountSettings(() => {
    live.render()
    get('mix-state').textContent = ''
  })
  get('open-voice').onclick = () => {
    preferences.close()
    voice.open()
  }
  // A take records the selected track from the cue and writes once, as one undo step, when playback stops.
  const recorder = mountRecorder(session, {
    transport, audio, live, prefs, voice,
    savePrefs: saveView,
    say: live.say,
    report: warn,
    studio: () => !get('studio').hidden,
    show(track) {
      timeline.showTake(track)
      inspector.render()
    },
  })
  const elapsed = get<HTMLInputElement>('elapsed')
  const play = get<HTMLButtonElement>('play')
  const position = get('position')
  const meter = document.querySelectorAll<HTMLElement>('.meter i')
  const level = get<HTMLInputElement>('volume')
  const undo = get<HTMLButtonElement>('undo')
  const redo = get<HTMLButtonElement>('redo')
  // Titles, the gear menu and the list of shortcuts name the keys that work here.
  for (const [id, action] of Object.entries({
    undo: 'undo', redo: 'redo', 'copy-bar': 'copy', stop: 'rewind', metronome: 'metronome', 'zoom-in': 'zoomIn', 'zoom-out': 'zoomOut',
    'devices-toggle': 'devices', 'roll-toggle': 'roll', 'mixer-toggle': 'mixer', 'browser-toggle': 'browser', shortcuts: 'help',
  } satisfies Record<string, Action>)) {
    const button = get(id)
    button.title = `${button.title || button.ariaLabel} (${keysOf(action)})`
  }
  for (const [id, action] of Object.entries({
    new: 'newProject', open: 'open', export: 'save', 'export-audio': 'audio', 'open-settings': 'settings',
  } satisfies Record<string, Action>)) {
    const keys = create('kbd', '', keysOf(action))
    keys.setAttribute('aria-hidden', 'true')
    get(id).append(keys)
  }
  for (const item of get('shortcut-list').querySelectorAll<HTMLElement>('[data-keys]')) {
    item.textContent = item.dataset.keys!.split(' ').map(action => keysOf(action as Action)).join(' / ')
  }
  const command = mac ? '⌘' : 'Ctrl'
  get('apply-keys').textContent = command + ' ↵'
  get('apply-shortcut').textContent = command + (mac ? ' Enter' : ' + Enter')
  for (const item of document.querySelectorAll('.close-keys')) item.textContent = command + (mac ? ' W' : ' + W')
  let muted = false
  const code = mountCode(session, {
    enter() {
      recorder.finish()
      devices.cancel()
      timeline.cancel()
      return devices.parameter
    },
    leave() { timeline.select(session.selected) },
    view: saveView,
    download: exportProject,
  })

  function saveView() {
    projects?.save()
  }

  function seek(at: number) {
    recorder.finish()
    cue = at
    session.setCue(at)
    transport.seek(at)
  }

  function rewind() {
    recorder.finish()
    transport.stop()
    cue = transport.position()
    session.setCue(cue)
  }

  function rebuild(device?: string) {
    labelProject()
    mix.update(session.project)
    audio.setTempo(session.project.cps)
    audio.setRooms(roomSizes(session.project.tracks))
    freezer.sync()
    transport.fit()
    labelLoop()
    devices.resetSelection(device)
    timeline.rebuild()
    mixer?.rebuild()
    inspector.rebuild()
    trackMenu.render()
    browser.render()
    sounds?.sync()
  }

  function syncEdit(change: Change) {
    sounds?.sync()
    ownSounds()
    if (change === 'view') {
      mixer?.render()
      inspector.render()
      browser.render()
      return saveView()
    }
    if (change === 'code') {
      if (cue !== session.cue && transport.state === 'idle') transport.seek(session.cue)
      cue = session.cue
      rebuild()
    } else if (change !== 'draft') {
      audio.refresh()
      // A dial that turns passes through many values, and a frozen track plays them live. Only the last one is kept.
      if (change !== 'preview') {
        audio.setRooms(roomSizes(session.project.tracks))
        freezer.sync()
      }
      devices.refresh()
      timeline.paintMix()
      mixer?.render()
      inspector.render()
      browser.render()
      if (change === 'notes' || change === 'control' || change === 'tempo') timeline.refresh()
      if (change === 'tempo') {
        labelProject()
        audio.setTempo(session.project.cps)
        code.refresh()
      }
    }
    undo.disabled = !session.canUndo
    redo.disabled = !session.canRedo
    if (change !== 'preview') projects?.save(true)
  }

  function history(forward: boolean) {
    devices.cancel()
    timeline.cancel()
    const restored = forward ? session.redo() : session.undo()
    if (restored) timeline.restored(restored.index, restored.kind, restored.control)
    browser.render()
  }
  undo.onclick = () => history(false)
  redo.onclick = () => history(true)

  const tempo = mountTempo(session, {
    audition: bpm => audio.setTempo(bpm / 240),
    blocked: () => recorder.active ? 'Stop recording before you change the tempo.' : undefined,
    report: warn,
  })
  function labelProject() {
    const { title, bpm, length: bars } = session.project
    document.title = title + ' · Crust Studio'
    get('title').textContent = title
    tempo.render()
    get('length').textContent = timeLabel(bars, bpm, true)
    length.render()
  }
  labelProject()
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
    const at = code.open ? transport.position() : timeline.render(transport.position())
    recorder.render()
    const beat = recorder.beat
    const label = beat ? `Count ${beat}` : timeLabel(at, session.project.bpm, elapsed.checked)
    if (position.textContent !== label) position.textContent = label
    const action = transport.state === 'idle' ? 'Play' : 'Pause'
    if (play.ariaLabel !== action) {
      play.ariaLabel = action
      play.title = action + ' (Space)'
    }
    // Live notes move the meters while the transport is stopped.
    const heard = playing || sounding()
    meter.forEach((bar, i) => {
      bar.style.transform = `scaleX(${heard ? audio.level(i) : 0})`
    })
    mixer?.meter(channel => heard ? audio.level(channel) : 0)
    if (!code.open) devices.render(now, playing ? at : undefined)
    if (heard) invalidate()
  }

  const toggle = (stamp?: number) => {
    get('error').hidden = true
    // Pausing a take writes it first.
    if (recorder.active) void recorder.toggle(stamp)
    else void transport.toggle()
  }
  play.onclick = event => toggle(event.timeStamp)
  play.disabled = false
  const stop = get<HTMLButtonElement>('stop')
  stop.disabled = false
  stop.onclick = rewind
  function labelLoop() {
    pressed(get('loop'), transport.loop)
    get('loop').title = loopLabel(transport.range)
  }
  get('loop').onclick = () => {
    transport.setLoop(!transport.loop)
    labelLoop()
    invalidate()
  }
  // The metronome belongs to this browser, so it stays as it was when another project opens.
  const metronome = get('metronome')
  const metronomeOption = get<HTMLInputElement>('metronome-option')
  function setMetronome(on: boolean) {
    prefs.metronome = on
    audio.setMetronome(on)
    pressed(metronome, on)
    metronomeOption.checked = on
  }
  setMetronome(prefs.metronome)
  metronome.onclick = metronomeOption.onchange = () => {
    setMetronome(!prefs.metronome)
    saveView()
  }
  const step = (delta: number) => {
    const bars = session.project.length
    seek((Math.floor(transport.position()) + bars + delta) % bars)
  }
  get('previous').onclick = () => step(-1)
  get('next').onclick = () => step(1)
  function labelPosition() {
    const title = elapsed.checked ? 'Show bar position' : 'Show elapsed time'
    position.title = title
    position.ariaLabel = title
    invalidate()
  }
  elapsed.checked = prefs.elapsed
  labelPosition()
  elapsed.onchange = () => {
    prefs.elapsed = elapsed.checked
    labelPosition()
    saveView()
  }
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
  // Only a project with samples of its own has something to add to the .strudel file.
  settings.ontoggle = () => { get('export-zip').hidden = !samples.list().length }
  function closeMenu() {
    if (!settings.open) return
    settings.open = false
    settings.querySelector('summary')!.focus()
  }
  function exportProject(draft = false) {
    const { source, title } = session.project
    download(title, draft ? session.draft : source, draft)
    closeMenu()
  }
  get('export').onclick = () => exportProject()
  get('open-settings').onclick = () => {
    closeMenu()
    preferences.open()
  }
  get('manage-presets').onclick = () => {
    preferences.close()
    presets.manage()
  }
  get('export-audio').onclick = () => {
    settings.open = false
    // The file holds the notes on show, so a take of notes is written first.
    if (!voice.active) recorder.finish()
    exporter.open()
  }
  get('reset-mix').onclick = () => {
    level.value = '72'
    muted = false
    volume()
    timeline.reset()
    get('mix-state').textContent = 'Every track plays again.'
  }
  // Devices, the piano roll and the mixer share the lower panel. The step keys sit above any of them.
  const lower = ['devices', 'roll', 'mixer'] as const
  const sections = [...lower, 'keys'] as const
  const displays = sections.map(section => {
    const option = get<HTMLInputElement>(section + '-option')
    const button = get(section + '-toggle')
    option.checked = prefs[section]
    const display = () => {
      if (section === 'devices' && !option.checked) devices.cancel()
      if (section === 'mixer' && !option.checked) mixer?.cancel()
      if (section === 'keys' && !option.checked) timeline.cancel()
      get(button.getAttribute('aria-controls')!).hidden = !option.checked
      pressed(button, option.checked)
      if (section === 'roll' && option.checked) timeline.openRoll()
      if (section === 'mixer' && option.checked) mixer?.render()
    }
    option.onchange = () => {
      if (option.checked && section !== 'keys') {
        for (const other of lower) {
          if (other === section || !prefs[other]) continue
          prefs[other] = get<HTMLInputElement>(other + '-option').checked = false
          displays[sections.indexOf(other)]()
        }
      }
      prefs[section] = option.checked
      display()
      saveView()
    }
    button.onclick = () => option.click()
    return display
  })
  // Older preferences could leave two lower panels on. Keep the first.
  const shown = lower.filter(section => prefs[section])
  for (const section of shown.slice(1)) prefs[section] = get<HTMLInputElement>(section + '-option').checked = false
  displays.forEach(display => display())

  // Side panels sit beside the timeline on wide screens and open over it on narrow ones.
  // Both fit side by side only on the widest screens.
  const sides = ['inspector', 'browser'] as const
  const narrow = matchMedia('(max-width: 1179px)')
  const single = matchMedia('(max-width: 1439px)')
  const scrim = get('scrim')
  function showSide(side: (typeof sides)[number], open: boolean, focus = false) {
    if (open && single.matches) sides.forEach(other => other !== side && prefs[other] && showSide(other, false))
    prefs[side] = open
    get(side).hidden = !open
    pressed(get(side + '-toggle'), open)
    scrim.hidden = !narrow.matches || !sides.some(item => prefs[item])
    placeDrawers()
    if (side === 'inspector' && open) inspector.render()
    if (side === 'inspector' && !open) inspector.cancel()
    if (side === 'browser' && open) browser.render()
    if (focus) get(open ? side + '-close' : side + '-toggle').focus()
    saveView()
  }
  for (const side of sides) {
    get(side + '-toggle').onclick = () => showSide(side, !prefs[side], narrow.matches)
    get(side + '-close').onclick = () => showSide(side, false, true)
    // A drawer never opens by itself over the page on a small screen.
    showSide(side, prefs[side] && !narrow.matches)
  }
  function closeDrawer(focus = true) {
    const open = sides.find(side => prefs[side])
    if (!narrow.matches || !open || get('studio').hidden) return false
    showSide(open, false, focus)
    return true
  }
  scrim.onclick = () => closeDrawer()
  narrow.addEventListener('change', () => {
    scrim.hidden = !narrow.matches || !sides.some(item => prefs[item])
    placeDrawers()
  })
  single.addEventListener('change', () => {
    if (single.matches && prefs.inspector && prefs.browser) showSide('browser', false)
  })
  // A drawer fills the space between the header and the footer that are on screen, so the transport stays in reach.
  const [top, bottom] = ['header', 'footer'].map(name => document.querySelector<HTMLElement>('body > ' + name)!)
  function placeDrawers() {
    if (scrim.hidden) return
    document.body.style.setProperty('--drawer-top', Math.max(0, top.getBoundingClientRect().bottom) + 'px')
    document.body.style.setProperty('--drawer-bottom', Math.max(0, innerHeight - bottom.getBoundingClientRect().top) + 'px')
  }
  addEventListener('scroll', placeDrawers, { passive: true })
  addEventListener('resize', placeDrawers)

  mountDrop({
    trackAt(element) {
      const id = (element as HTMLElement).dataset.trackId
      const index = session.project.tracks.findIndex(track => track.id === id)
      const track = session.project.tracks[index]
      return track && { index, name: track.name, grid: !!track.grid }
    },
    drop: (files, target) => projects?.drop(files, target),
  })
  projects = mountProjects(session, library, source, {
    closeMenu,
    view: () => ({ device: devices.name, code: code.open, master, links: live.links }),
    activate(device, open, saved, links) {
      recorder.cancel()
      live.open(links)
      master = saved
      audio.setMaster(saved)
      cue = session.cue
      transport.stop(cue)
      transport.setRange(undefined)
      get('error').hidden = true
      rebuild(device)
      undo.disabled = redo.disabled = true
      code.reset(open)
    },
    refreshCode: code.refresh,
    openDraft: () => code.reset(true, 'Imported draft'),
    samples,
  })
  // Files no saved project names are let go. One stored in the last day stays, in case another tab is saving it.
  const kept = new Set([...library.projects.values()].flatMap(record =>
    Array.isArray(record.samples) ? record.samples.map(item => String(item?.hash)) : []))
  library.blobs?.sweep(kept).catch(() => {})

  const info = get<HTMLDialogElement>('info')
  get('about').onclick = get('credits').onclick = () => info.showModal()
  get('shortcuts').onclick = () => preferences.open('shortcuts')
  document.addEventListener('pointerdown', event => {
    if (!settings.contains(event.target as Node)) settings.open = false
  })
  // What each shortcut does. The table in shortcuts.ts holds the keys.
  const click = (id: string) => () => get(id).click()
  const run: Record<Action, (at: number, stamp: number) => void> = {
    play: (_, stamp) => toggle(stamp),
    rewind,
    start: () => seek(0),
    record: (_, stamp) => void recorder.toggle(stamp),
    metronome: click('metronome'),
    loop: timeline.loopBar,
    undo: () => history(false),
    redo: () => history(true),
    cut: timeline.cut,
    copy: timeline.copy,
    paste: timeline.paste,
    duplicate: timeline.duplicate,
    zoomIn: click('zoom-in'),
    zoomOut: click('zoom-out'),
    mute(at) {
      if (session.project.tracks[at]) timeline.channel(at, 'muted')
      else live.say(`This project has no track ${at + 1}.`)
    },
    solo: () => timeline.channel(session.selected, 'solo'),
    instrument() {
      const menu = get<HTMLDetailsElement>('add-track')
      menu.open = true
      menu.querySelector<HTMLElement>('button:enabled')?.focus()
    },
    voice: () => voice.open(),
    computerKeys: live.toggleKeys,
    previousPreset: () => devices.step(-1),
    nextPreset: () => devices.step(1),
    browser: click('browser-toggle'),
    roll: click('roll-toggle'),
    devices: click('devices-toggle'),
    mixer: click('mixer-toggle'),
    search() {
      showSide('browser', true)
      browser.focusSearch()
    },
    newProject: click('new'),
    open: click('open'),
    save: () => exportProject(),
    audio: click('export-audio'),
    settings() {
      closeMenu()
      preferences.open()
    },
    help: () => preferences.open('shortcuts'),
  }

  document.addEventListener('keydown', event => {
    if (document.querySelector('dialog[open]') || event.isComposing || event.defaultPrevented) return
    const target = keyTarget(event)
    if (target instanceof Node && get('editor').contains(target)) return
    const typing = target instanceof HTMLInputElement && ['number', 'text', 'search'].includes(target.type)
    const command = event.metaKey || event.ctrlKey
    if (event.key === 'Escape' && !command && !event.altKey) {
      // Escape in an empty search field closes its drawer.
      if (typing) {
        if (!(target as HTMLInputElement).value) closeDrawer()
      } else if (settings.open) closeMenu()
      else if (monitor.close()) event.preventDefault()
      else if (!closeDrawer() && !timeline.escapeRoll() && recorder.waiting) {
        // Escape stops a take before anything is recorded.
        event.preventDefault()
        void recorder.toggle(event.timeStamp)
      }
      return
    }
    const found = shortcut(event)
    if (!found || (!found.anywhere && (code.open || get('studio').hidden))) return
    const { action } = found
    // A text field keeps the keys that type or edit, and on a Mac also those with Control, which move its caret.
    if (typing && !(found.text && command && !(mac && event.ctrlKey))) return
    if (!command) {
      if (settings.open) return
      const presets = action === 'previousPreset' || action === 'nextPreset'
      if (presets && get('devices').hidden) return
      // A focused menu keeps the other keys for choosing an option.
      if (target instanceof HTMLSelectElement && !presets) return
      if (action === 'start' && target instanceof HTMLInputElement) return
      if ((action === 'play' || action === 'rewind') && target instanceof HTMLElement && target.closest('.views, #code')) return
    }
    event.preventDefault()
    if (event.repeat && !found.repeat) return
    if (typing) (target as HTMLInputElement).blur()
    run[action](found.at, event.timeStamp)
  })
  // On the full screen Chrome and Edge hand over the keys a page asks for, also those that close or open tabs. Escape is
  // one of them, so it closes menus as before, and holding it down leaves the full screen.
  const wide = get<HTMLInputElement>('fullscreen-option')
  get('fullscreen-field').hidden = !document.fullscreenEnabled
  wide.onchange = () => {
    if (!wide.checked) return void document.exitFullscreen()
    const { keyboard } = navigator as Navigator & { keyboard?: { lock?(keys: string[]): Promise<void> } }
    document.documentElement.requestFullscreen({ navigationUI: 'hide' })
      .then(() => keyboard?.lock?.(['Escape', 'KeyW', 'KeyN', 'KeyT'])).catch(() => { wide.checked = !!document.fullscreenElement })
  }
  document.addEventListener('fullscreenchange', () => { wide.checked = !!document.fullscreenElement })
  mountGuard({
    say: live.say,
    busy: () => recorder.active || exporter.running
      // Without storage in this browser, closing the tab is the end of the project.
      || (get('save-state').dataset.state === 'temporary' && (session.canUndo || session.dirty)),
  })
  mountDirect({
    session, mix, prefs, save: saveView, timeline, inspector, freezer, seek, loop,
    playing: () => transport.state === 'playing',
    code: range => code.edit(range),
  })
  function syncFrame() {
    cancelAnimationFrame(frame)
    frame = 0
    invalidate()
  }
  // A gesture never outlives the window's focus.
  function cancelGestures() {
    devices.cancel()
    timeline.cancel()
    inspector.cancel()
    mixer?.cancel()
  }
  window.addEventListener('blur', cancelGestures)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelGestures()
    syncFrame()
  })
  window.addEventListener('pagehide', () => {
    recorder.finish()
    transport.stop()
    live.silence()
    cancelAnimationFrame(frame)
  })
  window.addEventListener('pageshow', syncFrame)
  syncFrame()
  // Once the Studio is drawn, audio loads too, so the first Play does not wait for it.
  const idle = window.requestIdleCallback ?? setTimeout
  audio.setRooms(roomSizes(session.project.tracks))
  idle(() => void audio.warm())
}

initIcons()
// The service worker registers after the Studio opens, so keeping files offline never delays the first play.
void openStudio().then(mountOffline).catch(error => {
  console.error(error)
  get('error').textContent = 'Could not open Studio. Reload the page to try again.'
  get('error').hidden = false
})
