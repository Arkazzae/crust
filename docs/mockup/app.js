import * as music from './music.js'
import {modules,instruments,updateTrack,compile,edit} from './music.js'
import {draw,sign,knob,bindDial} from './visual.js'

const $=sel=>document.querySelector(sel), all=sel=>Array.from(document.querySelectorAll(sel))
const icon=k=>`<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" class="ico">${SVG_DATA[k]||SVG_DATA['waveform']}</svg>`
const esc=value=>String(value).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]))
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v)), fmt=x=>String(x).padStart(2,'0')
const each=(sel,fn)=>all(sel).forEach(fn)
each('[data-i]',el=>{el.innerHTML=icon(el.dataset.i);if(el.title)el.setAttribute('aria-label',el.title)})
const storageKey='crust-arrange-local-v3'
let source
try{source=localStorage.getItem(storageKey)}catch{}
let song
try{song=compile(source||music.demo())}catch{song=compile(music.demo())}
let pick=Math.min(2,song.tracks.length-1),bar=0,mode='devices',fxFocus='aura',code=false,editor,mon,dirty=false,modifiedKey='',bypassed={},isLoop=true
let muted=false,solo=new Set(),mutes=new Set(),undo=[],redo=[],lastSaved=song.src,lock=false,oct=4,baseOffset=0,rows=13
const selected=()=>song.tracks[pick]
const audible=i=>!mutes.has(i)&&(!solo.size||solo.has(i))
const putHint=message=>$('#hint').textContent=message
const baseHint=()=>putHint(code?'⌘ Enter to apply  ·  ⌘ S to export .strudel':mode==='roll'?'Click a step to edit   ·   ↑ ↓ to shift the octave':mode==='mixer'?'M to mute  ·  S for solo':'Click a key to toggle it  ·  Drag up or down to tune')
const hud=$('#toast')
let toastTimer
function toast(message){hud.textContent=message;hud.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>hud.hidden=true,3200)}
function closeMenu(){
 const menu=$('#popup')
 menu.hidden=true;menu.replaceChildren()
 menu.removeAttribute('aria-label')
 menu.classList.remove('settingsMenu')
 $('#project').setAttribute('aria-expanded','false')
}
function menu(el,items){
 const box=$('#popup'),r=el.getBoundingClientRect()
 closeMenu()
 const settings=el.id==='project'
 if(settings){
  el.setAttribute('aria-expanded','true')
  box.classList.add('settingsMenu')
  box.setAttribute('aria-label','Project settings')
 }
 for(const [label,k,action,disabled,shortcut,checked] of items){
  if(!label){box.appendChild(document.createElement('hr'));continue}
  const b=document.createElement('button')
  b.type='button';b.setAttribute('role',checked?'menuitemcheckbox':'menuitem');b.innerHTML=(k?icon(k):'')+esc(label)
  if(shortcut){
   const key=document.createElement('kbd');key.textContent=shortcut;key.setAttribute('aria-hidden','true');b.appendChild(key)
  }
  b.disabled=!!disabled
  if(checked){
   const sync=()=>b.setAttribute('aria-checked',String(checked()))
   sync()
   b.onclick=()=>{action();sync()}
  }else b.onclick=()=>{closeMenu();el.focus({preventScroll:true});action()}
  box.appendChild(b)
 }
 box.hidden=false
 box.scrollTop=0
 const below=settings?(innerWidth<=700?el.parentElement:el.closest('header')).getBoundingClientRect().bottom+2:r.bottom+6
 box.style.left=clamp(r.left,6,innerWidth-box.offsetWidth-6)+'px'
 box.style.top=clamp(below,6,innerHeight-box.offsetHeight-6)+'px'
 box.querySelector('button:not(:disabled)')?.focus({preventScroll:true})
 box.onkeydown=e=>{
  if(e.key==='Escape'||e.key==='Tab'){e.preventDefault();closeMenu();el.focus()}
  if(['ArrowDown','ArrowUp'].includes(e.key)){const list=all('#popup button:not(:disabled)');list[(list.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1)+list.length)%list.length].focus();e.preventDefault()}
 }
}
addEventListener('pointerdown',e=>{if(!e.target.closest('#popup,#project'))closeMenu()})
addEventListener('resize',closeMenu)
function modal(title,body,act,yes='Done'){
 const el=$('#dialog');$('#modalTitle').textContent=title
 $('#modalBody').innerHTML=body+(act?`<div class="confirm"><button value="cancel" formnovalidate>Cancel</button><button class="orange" value="okay">${esc(yes)}</button></div>`:'')
 el.returnValue=''
 el.onclose=()=>{if(act&&el.returnValue==='okay')act($('#modalBody input')?.value.trim())}
 el.showModal()
 const inp=$('#modalBody input');if(inp){inp.focus();inp.select()}
}
function save(){
 try{localStorage.setItem(storageKey,song.src);savedLocally=true;$('#save span').textContent='Saved locally'}catch{savedLocally=false;$('#save span').textContent='Session only';$('#save').title='Export a .strudel copy from Project settings to keep your changes.'}
 document.title=song.title+' · CRUST'
 $('#projectTitle').textContent=song.title
 $('#project').title=song.title+' · Project settings'
 $('#project').setAttribute('aria-label',song.title+' · Project settings')
 $('#bpm').value=+song.bpm.toFixed(2)
 $('.tempo').classList.toggle('precise',$('#bpm').value.length>3)
 $('#undo').disabled=!undo.length||dirty;$('#redo').disabled=!redo.length||dirty
}
function remember(){
 if(song.src!==lastSaved){
  undo.push([lastSaved,pick,bar]);if(undo.length>80)undo.shift()
  lastSaved=song.src;redo=[];save()
 }
}
function setSong(s){
 song=s;pick=clamp(pick,0,song.tracks.length-1);music.refresh(song,audible)
}
function change(src,full=true){
 try{setSong(compile(src));remember();if(full)render();return true}
 catch(e){toast(e.message);return false}
}
function historyPop(from,to){
 if(!from.length||!guard())return
 const [src,i,b]=from.pop();to.push([song.src,pick,bar])
 pick=i;bar=b;lastSaved=src;bypassed={};solo.clear();mutes.clear();setSong(compile(src));save();render()
}
$('#undo').onclick=()=>historyPop(undo,redo);$('#redo').onclick=()=>historyPop(redo,undo)
function guard(){if(dirty){toast('Apply or revert the Code draft first.');return false}return true}
const pitch=n=>{const m=n.match(/^([a-g])([#b]?)(\d)$/);return m?({c:0,d:2,e:4,f:5,g:7,a:9,b:11}[m[1]]+(m[2]==='#'?1:m[2]==='b'?-1:0)+12*(+m[3]+1)):+n}
const noteAt=n=>['c','c#','d','d#','e','f','f#','g','g#','a','a#','b'][n%12]+(Math.floor(n/12)-1)
function ms(t){
 return `<div class="ms"><button title="Mute ${esc(t.name)}" aria-label="Mute ${esc(t.name)}" data-mute="${t.i}" aria-pressed="${mutes.has(t.i)}">M</button><button title="Solo ${esc(t.name)}" aria-label="Solo ${esc(t.name)}" data-solo="${t.i}" aria-pressed="${solo.has(t.i)}">S</button></div>`
}
const db=g=>g>0?(20*Math.log10(g)).toFixed(1)+' dB':'−∞ dB'
function slider(t,key){
 const v=t.values[key]??(key==='gain'?1:.5)
 const max=key==='gain'?1.5:1
 return `<input type="range" min="0" max="${max}" step="0.01" value="${v}" data-track="${t.i}" data-control="${key}" aria-label="${esc(t.name)} ${key}" style="--val:${v/max*100}%">`
}
function bindMix(root){
 for(const [key,set] of [['mute',mutes],['solo',solo]])root.querySelectorAll('[data-'+key+']').forEach(el=>{
  el.onclick=e=>{
   e.stopPropagation()
   const i=+el.dataset[key]
   if(set.has(i))set.delete(i);else set.add(i)
   music.refresh(song,audible)
   each('[data-'+key+']',x=>x.setAttribute('aria-pressed',String(set.has(+x.dataset[key]))))
   each('.lane',x=>x.classList.toggle('quiet',!audible(+x.dataset.lane)))
  }
 })
 root.querySelectorAll('input[data-control]').forEach(x=>{
  x.onclick=e=>e.stopPropagation()
  x.oninput=()=>{
   const i=+x.dataset.track,key=x.dataset.control,v=+x.value
   setSong(compile(updateTrack(song,song.tracks[i],{[key]:v})))
   each(`input[data-track="${i}"][data-control="${key}"]`,el=>{el.value=v;el.style.setProperty('--val',v/(+el.max)*100+'%')})
   each(`[data-value="${key}-${i}"]`,el=>el.textContent=key==='gain'?db(v):pan(v))
   modifiedKey=key
  }
  x.onchange=remember
 })
}
const lowN=t=>Math.min(...t.events.map(e=>pitch(e.n))),highN=t=>Math.max(...t.events.map(e=>pitch(e.n)))
// Track selection is shared by the timeline, inspector, keys and editor.
function focusTrack(i,b=bar,view=mode){
 pick=i;bar=clamp(b,0,7);mode=view
 if(view==='roll')fitPitch()
 modifiedKey='';modifiedStep=-1;render()
}
// The score is redrawn on structural edits only.
function fitPitch(){
 const ev=selected().events.filter(e=>Math.floor(e.t)===bar)
 const low=ev.length?Math.min(...ev.map(e=>pitch(e.n))):60,high=ev.length?Math.max(...ev.map(e=>pitch(e.n))):low
 oct=clamp(Math.floor(low/12)-1,1,6)
 const c=(oct+1)*12
 baseOffset=high-c>19?Math.max(0,low-c):0
 rows=Math.min(108-c-baseOffset,Math.max(13,high-c-baseOffset+1))
}
function roll(){
 const t=selected(),root=$('#desk')
 root.innerHTML=`<div class="pianobox" style="--tint:${t.color}"><div class="rollbar row"><button id="prev" title="Previous bar">${icon('caret-left')}</button><strong>Bar ${fmt(bar+1)}</strong><button id="next" title="Next bar">${icon('caret-right')}</button><i class="sep"></i><button id="down" title="Lower octave">${icon('minus')}</button><span>C${oct}</span><button id="up" title="Higher octave">${icon('plus')}</button><span class="flex"></span><button id="repeat" title="Repeat this bar eight times">${icon('repeat')}Repeat</button><button id="clearBar" title="Clear bar">${icon('trash')}</button></div><div class="piano"></div></div>`
 $('#prev').onclick=()=>gotoBar(bar-1)
 $('#next').onclick=()=>gotoBar(bar+1)
 for(const [i,d] of [['#down',-1],['#up',1]]){$(i).disabled=oct+d<1||oct+d>6;$(i).onclick=()=>{oct+=d;baseOffset=0;rows=13;roll()}}
 if(!t.bars){
  $('#repeat').disabled=$('#clearBar').disabled=true
  $('.piano').innerHTML='<div class="empty">This pattern uses a rule outside the 16-step grid. <button class="light" id="editRule">Edit in Code</button></div>';$('#editRule').onclick=()=>toggleCode(true);return
 }
 const notes=t.bars[bar],rootNote=(oct+1)*12+baseOffset
 $('.rollbar>span').textContent=noteAt(rootNote).toUpperCase()
 $('.pianobox').style.setProperty('--pitch-rows',rows)
 const commit=bars=>{
  setFollow(false)
  modifiedKey='note'
  change(updateBars(selected(),bars))
 }
 $('#repeat').onclick=()=>modal('Repeat this bar?','<p>Replace all eight bars on '+esc(t.name)+' with bar '+(bar+1)+'. You can undo this change.</p>',()=>commit(t.bars.map(()=>notes)),'Repeat')
 $('#clearBar').onclick=()=>{const bars=t.bars.slice();bars[bar]=music.blank()[0];commit(bars)}
 $('.piano').innerHTML=`<div class="keys">${Array.from({length:rows},(_,j)=>{
  const name=noteAt(rootNote+rows-1-j)
  return `<span class="key ${name.includes('#')?'sharp':''}">${name.toUpperCase()}</span>`+notes.map((n,s)=>`<button class="cell ${name.includes('#')?'sharp':''} ${s%4===0?'beat':''}" data-step="${s}" data-note="${name}" aria-label="${name.toUpperCase()}, step ${s+1}" aria-pressed="${n===name}"></button>`).join('')
 }).join('')}<div class="follow"></div></div>`
 each('.cell',btn=>btn.onclick=e=>{
  const s=+btn.dataset.step;modifiedStep=s;const name=btn.dataset.note,values=t.bars.map(b=>b.slice())
  values[bar][s]=values[bar][s]===name?'~':name;commit(values)
  if(e.detail===0)$(`[data-step="${s}"][data-note="${name}"]`)?.focus()
 })
 tick(true)
}
function pan(v){return v===.5?'C':Math.round(Math.abs(v-.5)*200)+(v>.5?' R':' L')}
function mixer(){
 const root=$('#desk')
 root.innerHTML=`<div class="mix">${song.tracks.map(t=>`<section class="strip" style="--tint:${t.color}"><button data-mix="${t.i}">${icon(instruments[t.id][1])}${esc(t.name)}</button><div class="row"><span>Pan</span><output data-value="pan-${t.i}">${pan(t.values.pan??.5)}</output></div>${slider(t,'pan')}<div class="row"><span>Gain</span><output data-value="gain-${t.i}">${db(t.values.gain??1)}</output></div>${slider(t,'gain')}${ms(t)}</section>`).join('')}</div>`
 bindMix(root);each('[data-mix]',el=>el.onclick=()=>focusTrack(+el.dataset.mix,bar,'devices'))
}
function has(t,id){return !!t.nodes[modules[id].fields[0][0]]}
function knobVals(t,id){
 const m=modules[id],def=Object.values(m.presets)[0]
 return m.fields.map(([k],i)=>t.values[k]??def[i])
}
function setFx(id,values){
 const changes={}
 modules[id].fields.forEach(([key],j)=>changes[key]=values?.[j]??null)
 modifiedKey=modules[id].fields[0][0]
 return change(updateTrack(song,selected(),changes))
}
function chooseFx(id){
 if(!guard())return
 if(code)toggleCode(false)
 fxFocus=id;mode='devices';setDetail(true)
 const t=selected()
 if(!has(t,id)){
  const values=bypassed[pick+id]||Object.values(modules[id].presets)[0]
  delete bypassed[pick+id];setFx(id,values)
 }else render()
 const card=$(`[data-device="${id}"]`)
 card?.scrollIntoView({block:'nearest',inline:'nearest'})
 card?.querySelector('.knob')?.focus({preventScroll:true})
 hideLibrary()
}
// One selected insert owns the instrument display.
function library(){
 const q=$('#search').value.toLowerCase(),root=$('#items')
 browserPresets(q)
 const list=(name,rows)=>rows.length?`<details open><summary>${icon('caret-down')}${name}</summary>${rows.join('')}</details>`:''
 const a=Object.entries(instruments).filter(([id,[label]])=>(id+' '+label).toLowerCase().includes(q)).map(([id,[label,k]])=>`<button class="asset" draggable="true" data-instrument="${id}" title="Add ${label} track">${icon(k)}${label}${icon('plus')}</button>`)
 const f=Object.entries(modules).filter(([id,m])=>(id+' '+m.type).toLowerCase().includes(q)).map(([id,m])=>`<button class="asset ${id===fxFocus&&mode==='devices'&&!code?'active':''}" draggable="true" data-fx="${id}" title="Open ${m.title} on ${esc(selected().name)}">${sign(id)}${m.title}${icon('plus')}</button>`)
 if(code){
  root.innerHTML=list('Tracks',song.tracks.filter(t=>t.name.toLowerCase().includes(q)).map(t=>`<button class="asset ${pick===t.i?'active':''}" data-jump="${t.i}">${icon(instruments[t.id][1])}${esc(t.name)}</button>`))+
   '<div class="codenotes"><strong>Strudel source</strong><p>Edit the pattern or its effects, then apply to update Studio.</p><p>This preview opens a stack of note patterns with local synths.</p><button id="syntax">Supported syntax</button></div>'
  $('#syntax').onclick=syntax
  each('[data-jump]',btn=>btn.onclick=()=>{pick=+btn.dataset.jump;modifiedKey='';reveal();library();hideLibrary()})
  return
 }
 const collapsed=all('#items details:not([open])').map(d=>d.querySelector('summary').innerText)
 root.innerHTML=(list('Instruments',a)+list('Effects',f))||'<p class="nothing">No matching devices.</p>'
 if(!q)each('#items details',el=>{if(collapsed.includes(el.querySelector('summary').innerText))el.open=false})
 each('#items .asset',el=>{
  const id=el.dataset.instrument||el.dataset.fx
  el.onclick=()=>el.dataset.fx?chooseFx(id):addTrack(id)
  el.ondragstart=e=>{e.dataTransfer.setData('text/crust',id);e.dataTransfer.effectAllowed='copy'}
 })
}
function addTrack(id){
 if(!guard())return
 if(song.tracks.length>=8){toast('Eight tracks fit in this preview. Remove one to add another.');return}
 if(code)toggleCode(false)
 const t=song.tracks,base=instruments[id][0],count=t.filter(x=>x.id===id).length
 const free=Array.from({length:16},(_,i)=>i).find(i=>!t.some(x=>x.values.orbit===i))
 const line=music.lineFor(id,music.blank(),free,[],base+(count?' '+(count+1):''))
 const {root,src}=song
 let next=song.stacked?edit(src,[[t.at(-1).n.end,t.at(-1).n.end,',\n\n  '+line]]):edit(src,[[root.start,root.end,'stack(\n  '+src.slice(root.start,root.end)+',\n  '+line+'\n)']])
 pick=t.length;bar=0;mode='roll';setDetail(true);oct=id==='bass'||id==='kick'?2:4;rows=13;baseOffset=0
 if(!change(next))pick=t.length-1
 else $('#arrange').scrollTop=$('#arrange').scrollHeight
 hideLibrary()
}
function removeTrack(){
 const i=pick
 if(!song.stacked||song.tracks.length===1)return
 modal('Remove '+selected().name+'?','<p>This removes the track and its effects. Undo restores the source.</p>',()=>{
  const t=song.tracks
  const a=i===0?song.src.indexOf('(',song.root.start)+1:t[i-1].n.end
  const end=i===0?song.src.indexOf(',',t[0].n.end)+1:t[i].n.end
  solo.clear();mutes.clear();bypassed={};change(edit(song.src,[[a,end,'']]))
 },'Remove')
}
$('#part').onclick=e=>menu(e.currentTarget,[...song.tracks.map(t=>[t.name,t.i===pick?'check':instruments[t.id][1],()=>focusTrack(t.i)]),['Remove track','trash',removeTrack,song.tracks.length===1]])
$('#addFx').onclick=fxMenu
$('#expand').onclick=e=>{
 const big=$('#surface').classList.toggle('big')
 e.currentTarget.innerHTML=icon(big?'arrows-in-simple':'arrows-out-simple')
 e.currentTarget.title=big?'Restore the timeline':'Expand the editor'
 e.currentTarget.setAttribute('aria-label',e.currentTarget.title)
 requestAnimationFrame(()=>{showCurrent();drawAll()})
}
each('[data-view]',btn=>btn.onclick=()=>{
 const next=btn.dataset.view
 setDetail(next!==mode||!detailsOpen)
 mode=next
 if(mode==='roll')fitPitch()
 panel();library()
})
$('#search').oninput=library
let followBar=true,modifiedStep=-1,scrubbing=null,shownBeat=-1,heldNote=new Map(),clipboardBar
let peak=[0,0],lastTick=0,frame,here=-1
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const seg=$('#levels').getContext('2d')
function tick(force=false){
 const play=music.isRunning(),x=scrubbing??music.position(),beat=Math.floor(x*16),seconds=x*240/song.bpm
 $('#bars').textContent=fmt(Math.floor(beat/16)+1)+'.'+(1+Math.floor((beat%16)/4))+'.'+(1+beat%4)
 $('#clock').textContent=fmt(Math.floor(seconds/60))+':'+fmt(Math.floor(seconds)%60)+'.'+Math.floor(seconds*10)%10
 updateSteps(x,beat,play,force)
 if(!code&&$('#head')){
  $('#head').style.left=`${x*12.5}%`
  if(here!==Math.floor(x)||force){here=Math.floor(x);each('[data-seek]',b=>b.classList.toggle('here',+b.dataset.seek===here))}
  if(mode==='roll'&&$('.follow')){$('.follow').hidden=here!==bar;$('.follow').style.left=`calc(42px + (100% - 42px) * ${x%1})`}
  if(mode==='devices'&&play&&!reduced.matches&&performance.now()-lastTick>49){lastTick=performance.now();drawAll(x*2.7)}
 }
 for(let i=0;i<2;i++){
  peak[i]=play?Math.max(music.level(i),peak[i]*.9):0
  for(let j=0;j<27;j++){
   seg.fillStyle=j<peak[i]*27?(j>23?'#ff8b4e':j>18?'#f0cb66':'#78d8ac'):'#45474a'
   seg.fillRect(j*8,i*16,6,11)
  }
 }
 if(play&&x>=8&&!isLoop&&scrubbing==null)halt()
}
function animate(){tick();if(music.isRunning())frame=requestAnimationFrame(animate)}
function playUI(){
 const active=music.isRunning()
 $('#play').innerHTML=icon(active?'pause-fill':'play-fill')
 $('#play').title=active?'Pause (Space)':'Play (Space)'
 $('#play').setAttribute('aria-label',$('#play').title)
 cancelAnimationFrame(frame);tick(true)
 if(active)frame=requestAnimationFrame(animate)
}
function halt(p=0){music.stop(p);playUI();drawAll()}
async function togglePlay(){
 if(lock)return
 if(music.isRunning()){halt(music.position());return}
 lock=true
 try{await music.play(song,audible);playUI()}catch(e){toast('Audio unavailable. '+e.message);console.error(e)}finally{lock=false}
}
async function jump(b){await music.seek(b,song,audible);playUI()}
$('#play').onclick=togglePlay
$('#stop').onclick=()=>halt()
$('#position').onclick=e=>{
 const seconds=$('#clock').hidden
 $('#clock').hidden=!seconds
 $('#bars').hidden=seconds
 const button=e.currentTarget
 button.title=seconds?'Elapsed time · Click for bar, beat and step':'Bar, beat, step · Click for elapsed time'
 button.setAttribute('aria-describedby',seconds?'clock':'bars')
 button.setAttribute('aria-label',seconds?'Elapsed time, switch to bars':'Bar, beat, step, switch to elapsed time')
}
$('#loop').onclick=()=>{isLoop=!isLoop;music.looping(isLoop);$('#loop').setAttribute('aria-pressed',String(isLoop));$('.ruler')?.classList.toggle('loop',isLoop)}
$('#bpm').onchange=e=>{
 if(!guard()||e.target.value===''){e.target.value=+song.bpm.toFixed(2);return}
 const v=clamp(+e.target.value,45,200)/4,a=song.cpmArg
 change(a?edit(song.src,[[a.start,a.end,v]]):edit(song.src,[[song.root.start,song.root.start,'setcpm('+v+')\n\n']]))
}
$('#bpm').onfocus=e=>e.target.select()
$('#bpm').onkeydown=e=>{
 const el=e.currentTarget
 if(e.key==='Escape'){el.value=+song.bpm.toFixed(2);el.blur()}
 if(e.key==='ArrowUp'||e.key==='ArrowDown'){
  e.preventDefault()
  el.value=+clamp((+el.value||song.bpm)+(e.key==='ArrowUp'?1:-1),45,200).toFixed(2)
  el.dispatchEvent(new Event('change'))
 }
 if(e.key==='Enter')el.blur()
}
function master(){
 const v=+$('#volume').value
 $('#volume').title='Master volume · '+v+'%'
 $('#volume').setAttribute('aria-valuetext',v+'%')
 $('#mute').title=muted?'Unmute output':'Mute output'
 $('#mute').setAttribute('aria-label',$('#mute').title)
 $('#mute').innerHTML=icon(muted||v===0?'speaker-slash':v<50?'speaker-low':'speaker-high')
 $('#mute').setAttribute('aria-pressed',String(muted))
 music.volume(v/100,muted)
}
$('#volume').oninput=()=>{muted=false;master()};$('#mute').onclick=()=>{muted=!muted;master()}
function mountEditor(){
 if(editor)return
 let url
 self.MonacoEnvironment={getWorker(){
  if(!url)url=URL.createObjectURL(new Blob([Uint8Array.from(atob(WORKER_DATA),c=>c.charCodeAt(0))],{type:'text/javascript'}))
  return new Worker(url)
 }}
 const bundle=document.createElement('script')
 bundle.textContent=$('#monacoSource').textContent;document.head.appendChild(bundle);mon=self.crustMonaco
 mon.editor.defineTheme('crust',{base:'vs-dark',inherit:true,rules:[
  {token:'identifier',foreground:'face90'},{token:'number',foreground:'ff9761'},{token:'comment',foreground:'9a9da7'},{token:'string',foreground:'89d5be'},{token:'delimiter',foreground:'b5b2ca'}
 ],colors:{'editor.background':'#16171a','editor.foreground':'#f0efea','editor.lineHighlightBackground':'#ffffff05','editor.selectionBackground':'#694330','editorLineNumber.foreground':'#787a84','editorCursor.foreground':'#ff884f','editorLineNumber.activeForeground':'#ff884f'}})
 editor=mon.editor.create($('#monaco'),{language:'javascript',value:song.src,theme:'crust',fontFamily:'IBM Plex Mono, monospace',fontSize:14,lineHeight:24,lineNumbersMinChars:3,wordWrap:'on',scrollBeyondLastLine:false,automaticLayout:true,padding:{top:18},minimap:{enabled:false},tabSize:2,folding:false,contextmenu:false,stickyScroll:{enabled:false},unicodeHighlight:{ambiguousCharacters:false,nonBasicASCII:false},ariaLabel:'Strudel code'})
 editor.onDidChangeModelContent(()=>{dirty=editor.getValue()!==song.src;diagnose();saveButtons()})
 editor.addCommand(mon.KeyMod.CtrlCmd|mon.KeyCode.Enter,apply)
 editor.addCommand(mon.KeyMod.CtrlCmd|mon.KeyCode.KeyS,download)
 mon.languages.registerCompletionItemProvider('javascript',{triggerCharacters:['.'],provideCompletionItems(model,pos){
  const w=model.getWordUntilPosition(pos),range=new mon.Range(pos.lineNumber,w.startColumn,pos.lineNumber,w.endColumn)
  return {suggestions:[...new Set(['gain','pan','s','attack','decay','sustain','orbit','fast','slow',...Object.values(modules).flatMap(m=>m.fields.map(f=>f[0]))])].map(k=>({label:k,insertText:k+'($1)',insertTextRules:4,kind:mon.languages.CompletionItemKind.Method,range}))}
 }})
}
function diagnose(message='',line=1){
 $('#diagnostic').textContent=message?`Line ${line}   ${message}`:dirty?'Unapplied changes. Playback uses the last valid pattern.':'Strudel  ·  '+song.tracks.length+' tracks   /   8 cycles'
 $('#diagnostic').classList.toggle('bad',!!message)
 if(editor)mon.editor.setModelMarkers(editor.getModel(),'crust',message?[{startLineNumber:line,endLineNumber:line,startColumn:1,endColumn:editor.getModel().getLineMaxColumn(line),message,severity:mon.MarkerSeverity.Error}]:[])
}
function reveal(){
 if(!editor||dirty)return
 const t=selected(),n=t.nodes[modifiedKey]?.arg||t.literal,model=editor.getModel()
 let a=n.start,b=n.end,select=n!==t.literal
 if(t.bars&&n===t.literal){
  const text=song.src.slice(n.start+1,n.end-1)
  const group=[...text.matchAll(/\[([^\]]+)\]/g)][bar]
  if(group){
   a+=1+group.index;b=a+group[0].length
   const target=modifiedKey==='note'&&modifiedStep>=0?[...group[1].matchAll(/\S+/g)][modifiedStep]:null
   if(target){a+=1+target.index;b=a+target[0].length}
   select=true
  }
 }
 const p=model.getPositionAt(a),end=model.getPositionAt(b)
 if(select)editor.setSelection(new mon.Range(p.lineNumber,p.column,end.lineNumber,end.column))
 else editor.setPosition(p)
 editor.revealPositionInCenter(p,1)
}
function saveButtons(){
 $('#undo').disabled=dirty||!undo.length;$('#redo').disabled=dirty||!redo.length
 $('#revert').disabled=!dirty;$('#apply').disabled=!dirty;$('#bpm').disabled=dirty
 $('#save span').textContent=dirty?'Unapplied draft':(savedLocally?'Saved locally':'Session only')
}
function syncCode(){
 mountEditor()
 $('#fileName').textContent=song.title+'.strudel'
 if(editor.getValue()!==song.src)editor.setValue(song.src)
 dirty=false;diagnose();saveButtons();editor.layout();reveal()
}
function apply(){
 try{
  const s=compile(editor.getValue())
  dirty=false;modifiedKey='';bypassed={};setSong(s);remember();render();toast('Applied to Studio')
 }catch(e){const line=e.loc?.line||e.line||1;diagnose(e.message,line);editor.revealLineInCenter(line);editor.focus()}
}
function toggleCode(flag){
 if(code===flag||!guard())return
 code=flag
 $('#studio').classList.toggle('coding',code);hideDrawer();$('#studioView').hidden=code;$('#codeView').hidden=!code
 $('#studioTab').setAttribute('aria-pressed',String(!code))
 $('#codeTab').setAttribute('aria-pressed',String(code))
 $('#libtitle').textContent=code?'Navigator':'Browser'
 $('#search').value='';$('#search').placeholder=code?'Find a track':'Search sounds'
 layout();render()
 if(code)editor.focus()
}
$('#studioTab').onclick=()=>toggleCode(false);$('#codeTab').onclick=()=>toggleCode(true)
$('#apply').onclick=apply;$('#revert').onclick=syncCode
async function copy(){
 try{await navigator.clipboard.writeText(code?editor.getValue():song.src);toast('Strudel code copied')}catch{toast('Select and copy the source in Code.')}
}
$('#copy').onclick=copy
function download(){
 const url=URL.createObjectURL(new Blob([code?editor.getValue():song.src],{type:'text/plain;charset=utf-8'}))
 const a=document.createElement('a');a.download=song.title.replace(/[^a-z0-9 -]/gi,'_')+'.strudel';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)
}
function load(src){
 if(!guard())return
 try{
  const s=compile(src)
  heldNote.clear();halt();followBar=true;$('#followBar').setAttribute('aria-pressed','true');solo.clear();mutes.clear();bypassed={};pick=Math.min(2,s.tracks.length-1);bar=0;mode='devices'
  setSong(s);remember()
  if(code)toggleCode(false);else render()
 }catch(e){modal('Cannot open this file',`<p>${esc(e.message)}</p><p>Your session is unchanged. Open Code to edit a compatible pattern.</p>`)}
}
function openFile(){if(guard())$('#file').click()}
$('#file').onchange=async e=>{
 const f=e.target.files[0];e.target.value=''
 if(!f)return
 if(f.size>40000){toast('Choose a Strudel file smaller than 40 KB.');return}
 load(await f.text())
}
function rename(){
 if(!guard())return
 modal('Rename project',`<label class="rename">Project name<input maxlength="42" type="text" required value="${esc(song.title)}"></label>`,v=>{
  if(!v)return
  const next=song.src.replace(/^\s*\/\/[^\n\r]+[\n\r]+/,'')
  change('// '+v.replace(/[\n\r\u2028\u2029]/g,' ')+'\n'+next)
 },'Rename')
}
function newSession(){
 load('// Untitled\nsetcpm(26)\n\nstack(\n  '+music.lineFor('keys',music.blank(),0,[['aura',[.15,.42,.3]]])+'\n)')
}
$('#project').onclick=e=>{
 const button=e.currentTarget
 if(button.getAttribute('aria-expanded')==='true'){closeMenu();return}
 const cmd=/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl'
 menu(button,[
  ['New project','file-plus',newSession,dirty],
  ['Import .strudel…','upload-simple',openFile,dirty],
  [dirty?'Export draft .strudel':'Export .strudel','download-simple',download,false,cmd+' S'],
  ['Copy Strudel code','copy',copy],
  ['Rename project…','pencil-simple',rename,dirty],
  ['Restore Glass Prelude','arrow-counter-clockwise',()=>load(music.demo()),dirty],
  [],
  ...(code?[]:[['Show step keys','dots-nine',()=>$('#keyToggle').click(),false,null,()=>keysOpen]]),
  ['Show elapsed time','clock',()=>$('#position').click(),false,null,()=>!$('#clock').hidden],
  [],
  ['Keyboard shortcuts','keyboard',keys]
 ])
}
$('#project').onkeydown=e=>{
 if(!['ArrowDown','ArrowUp'].includes(e.key))return
 e.preventDefault();e.stopPropagation()
 if(e.currentTarget.getAttribute('aria-expanded')==='false')e.currentTarget.click()
 const buttons=all('#popup button:not(:disabled)')
 buttons.at(e.key==='ArrowDown'?0:-1)?.focus()
}
function keys(){
 modal('Keyboard shortcuts','<dl>'+[['Play or pause','Space'],['Return to start','Home'],['Undo','⌘ Z'],['Redo','⌘ ⇧ Z'],['Search the library','/'],['Apply Strudel code','⌘ Enter'],['Export .strudel','⌘ S'],['Fine control','Shift + drag'],['Reset a dial','Double-click']].map(([a,b])=>`<dt>${a}</dt><dd><kbd>${b}</kbd></dd>`).join('')+'</dl><p>Use Ctrl on Windows and Linux. Focus a dial and use the arrow keys to adjust it.</p>')
}
function syntax(){
 modal('Strudel in this preview','<p>Use <code>setcpm</code> and <code>stack</code> with <code>note</code> patterns. Local instruments use triangle, sine, sawtooth, square and sbd. A cycle is one bar.</p><p>Effects accept literal numbers. Try <code>.lpf(1200)</code>, <code>.delay(0.2)</code> or <code>.room(0.4)</code>. Simple 16-step patterns over eight bars can also be edited in Piano roll.</p><p>The preview keeps unsupported expressions in the editor draft. It never evaluates arbitrary JavaScript or fetches samples.</p>')
}
function about(){
 modal('About Crust',`<p><b>Knobs on the outside, pure Strudel on the inside.</b></p><p>This independent local prototype uses the Strudel pattern engine, clock and audio output. Projects are plain Strudel text. Click a bar number to cue the loop or drag the ruler to seek. Drag a bar to move it. Hold Alt to copy it. Each lane opens one bar on the keys. Click to toggle a step or drag vertically to tune it. Mute and solo only affect monitoring.</p>
 <p>Glass Prelude is an electronic adaptation of bars 1–8 of J. S. Bach’s Prelude in C major, BWV 846. Public domain score, Franz Kroll, Bach-Gesellschaft XIV, 1866. <a target="_blank" rel="noopener" href="https://imslp.org/wiki/Special:ReverseLookup/2206">Score</a></p>
 <p>Crust © 2026 Arkazzae. <a href="https://strudel.cc/" target="_blank" rel="noopener">Strudel</a> © 2022–2026 Strudel contributors. Core, Mini and Pattern 1.3.0, WebAudio and SuperDough 1.4.0. This integrated build is distributed under AGPL-3.0-or-later, without warranty. <a href="https://codeberg.org/uzu/strudel" target="_blank" rel="noopener">Upstream sources</a></p>
 <p>Monaco Editor, Acorn and Phosphor Icons (MIT). Archivo and IBM Plex Mono (OFL).</p>
 <a class="sourceLink" href="data:application/zip;base64,%%SOURCEZIP%%" download="CRUST-03-source.zip">Download source and licenses</a>
 <details><summary>License notices</summary><pre>${esc($('#notices').textContent)}</pre></details>`)
}
$('#about').onclick=about;$('#information').onclick=about;$('#miniHelp').onclick=keys;$('#shortcuts').onclick=keys
$('#source').innerHTML=icon('waveform')+'<button id="infoBottom">Strudel © contributors · AGPLv3</button>'
$('#infoBottom').onclick=about
addEventListener('keydown',e=>{
 if($('#dialog').open)return
 if(e.key==='Escape'){hideDrawer();closeMenu();return}
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){e.preventDefault();closeMenu();download();return}
 if(e.target.closest('input,textarea,select,.monaco-editor,[contenteditable=true]'))return
 if(e.key==='Home'&&!e.target.closest('#popup,[role=slider]')&&!e.ctrlKey&&!e.metaKey){
  e.preventDefault();if(!e.repeat)jump(0);return
 }
 if(!code&&detailsOpen&&mode==='roll'&&['ArrowUp','ArrowDown'].includes(e.key)&&!e.target.closest('#popup')){
  e.preventDefault();$(e.key==='ArrowUp'?'#up':'#down').click();return
 }
 if(e.code==='Space'&&!e.target.closest('button:not(#play)')){e.preventDefault();if(!e.repeat)togglePlay()}
 if(e.key==='/'&&!e.metaKey&&!e.ctrlKey){e.preventDefault();openLibrary();$('#search').focus()}
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();(e.shiftKey?$('#redo'):$('#undo')).click()}
})
function hideDrawer(){if(flyout){flyout='';layout()}}
function render(){
 if(code){library();syncCode();baseHint();tick(true)}else{timeline();panel();library();inspector()}
 save()
}
let savedLocally=true
new ResizeObserver(()=>{if(!code&&mode==='devices')drawAll()}).observe($('#desk'))
addEventListener('pagehide',()=>halt())
function setFollow(value){
 followBar=value
 $('#followBar').setAttribute('aria-pressed',String(value))
 if(value)tick(true)
}
$('#followBar').onclick=()=>setFollow(!followBar)
function updateSteps(x,beat,play,force){
 const current=Math.floor(x)
 if(followBar&&!code&&scrubbing==null&&current!==bar&&current<8&&$('#pads .steps')&&!$('#dialog').open&&$('#popup').hidden){
  bar=current;modifiedKey='';modifiedStep=-1
  const old=$('.clip.chosen'),now=$('[data-clip="'+pick+'"][data-from="'+bar+'"]')
  if(old){old.classList.remove('chosen');old.setAttribute('aria-pressed','false')}
  if(now){now.classList.add('chosen');now.setAttribute('aria-pressed','true')}
  keyBed(false);refreshBarInfo()
  if(zoom>1)showCurrent()
  if(mode==='roll'){fitPitch();roll()}
  force=true
 }
 if(beat!==shownBeat||force){
  shownBeat=beat
  const b=Math.floor(x)
  each('[data-pad]',el=>el.classList.toggle('now',b===bar&&+el.dataset.pad===beat%16&&(play||x>0||scrubbing!=null)))
  each('[data-seek]',el=>el.classList.toggle('here',+el.dataset.seek===b))
 }
}
function cue(pos,i){
 scrubbing=pos
 if(!code){focusTrack(i,Math.floor(pos));showCurrent()}
 else if(!dirty){pick=i;bar=Math.floor(pos);modifiedKey='';modifiedStep=-1;library();reveal()}
 scrubbing=null;jump(pos)
}
function showCurrent(){
 const cell=$('.lane .chosen')
 if(!cell)return
 const surface=$('#arrange'),r=surface.getBoundingClientRect(),c=cell.getBoundingClientRect(),left=$('.track').getBoundingClientRect().right,top=$('.ruler').getBoundingClientRect().bottom
 if(c.left<left)surface.scrollLeft+=c.left-left
 if(c.right>r.right)surface.scrollLeft+=c.right-r.right
 if(c.top<top)surface.scrollTop+=c.top-top
 if(c.bottom>r.bottom)surface.scrollTop+=c.bottom-r.bottom
}
function trackRow(t){
 const {i,name,color}=t
 return `<div data-row="${i}" class="track ${pick===i?'active':''}" style="--tint:${color}">
 <div class="channel"><div class="row"><button class="name" title="${esc(name)} on the keys"><b>${fmt(i+1)}</b><span>${esc(name)}</span></button>${ms(t)}</div>
 <div class="row">${slider(t,'gain')}<output data-value="gain-${i}">${db(t.values.gain??1)}</output></div></div></div>
 <div data-lane="${i}" class="lane ${pick===i?'active':''} ${audible(i)?'':'quiet'}" style="--tint:${color}"><canvas aria-hidden="true"></canvas>
 ${Array.from({length:8},(_,b)=>`<button data-clip="${i}" data-from="${b}" title="${esc(name)} · Edit bar ${b+1}" aria-label="${esc(name)}, bar ${b+1}" class="clip ${pick===i&&bar===b?'chosen':''}" aria-pressed="${pick===i&&bar===b}"></button>`).join('')}</div>`
}
function plotTrack(t){
 const canvas=$('[data-lane="'+t.i+'"] canvas')
 if(!canvas||!canvas.clientWidth)return
 for(const cell of canvas.parentNode.querySelectorAll('.clip')){
  const b=+cell.dataset.from,filled=t.events.some(e=>Math.floor(e.t)===b)
  cell.classList.toggle('filled',filled)
  cell.draggable=!!t.bars&&filled
 }
 const w=canvas.clientWidth,h=canvas.clientHeight,scale=Math.min(Math.max(1.6,devicePixelRatio)*1.5,3)
 canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale)
 const c=canvas.getContext('2d')
 c.setTransform(scale,0,0,scale,0,0)
 const unit=w/8,low=lowN(t),high=highN(t),short=unit<60
 c.fillStyle=c.strokeStyle=t.color
 const events=t.events
 const speed=unit*song.bpm/240
 const rect=(x,y,ww,hh,r)=>{c.beginPath();c.roundRect(x,y,ww,hh,r);c.fill()}
 for(let j=0;j<events.length;j++){
  const e=events[j],x=e.t*unit+(short?.5:1.6),span=Math.max(2,Math.min(unit*(Math.min(8,events[j+1]?.t??8)-e.t),unit*.85)-2)
  const f=high>low?(pitch(e.n)-low)/(high-low):.5,y=h*(.77-.54*f)
  const duration=Math.min(span,e.len*unit), tail=(t.values.release??.2)*speed
  const length=Math.min(span,duration+tail)
  c.globalAlpha=1
  if(t.id==='pad'){
   // Show the note gate on the pattern grid, independent of the synth's release.
   const next=events[j+1]
   const adjacent=next&&next.n===e.n&&Math.abs(next.t-e.t-e.len)<1e-6
   const width=Math.max(1.35,e.len*unit-(adjacent?1:0))
   const height=clamp(h*.064,2.5,6)
   rect(e.t*unit,y-height/2,width,height,Math.min(.8,width*.12))
  }else if(t.id==='keys'||t.id==='lead'){
   const ww=short?Math.max(1.15,unit/16*.74):Math.max(2.2,Math.min(duration-1.35,span))
   rect(x,y-h*.046,ww,clamp(h*.092,3.8,9),1)
   c.globalAlpha=.16;rect(x,y+h*.06,ww,h*.048,.5)
  }else if(t.id==='kick'){
   const len=clamp(length*2.7,6,span),yy=h*.5
   for(let k=0;k<len;k+=2.05){
    const u=k/len,v=Math.exp(-4.4*u)*(.49+.51*Math.abs(Math.sin(4.5*Math.PI*Math.sqrt(u+.018))))
    c.globalAlpha=1-u*.68;rect(x+k,yy-h*.395*v,1.35,Math.max(1.7,h*.79*v),.55)
   }
  }else if(t.id==='bass'){
   const len=Math.max(3,Math.min(span,length*1.72))
   const strokeH=clamp(h*.145,5,12)
   c.beginPath();c.moveTo(x,y-strokeH*.5);c.lineTo(x+len*.66,y-strokeH*.5);c.quadraticCurveTo(x+len*.94,y-strokeH*.5,x+len,y+strokeH*.5);c.lineTo(x,y+strokeH*.5);c.closePath();c.fill()
   c.globalAlpha=.34;rect(x,y+strokeH*.5+2,len*.71,1.5,0)
  }else{
   const width=clamp(duration*.42,2,span)
   const hh=clamp(h*.21,5,18)
   c.globalAlpha=.95;rect(x,y-hh/2,width,hh,1)
   c.globalAlpha=.45;rect(x+width+1,y-hh/4,Math.max(1,width*.45),hh*.5,.5)
  }
 }
}
function plotAll(){if(!code)song.tracks.forEach(plotTrack)}
let laneObserver=new ResizeObserver(plotAll)
function timeline(){
 const root=$('#arrange'),x=root.scrollLeft,y=root.scrollTop
 laneObserver.disconnect()
 root.innerHTML=`<div class="timeline" style="--count:${song.tracks.length}">
 <div class="tracktitle row"><span>Tracks</span><b>${fmt(song.tracks.length)}</b><span class="flex"></span><span>4 / 4</span></div>
 <div class="ruler ${isLoop?'loop':''}">${Array.from({length:8},(_,i)=>`<button data-seek="${i}" aria-label="Cue bar ${i+1}">${fmt(i+1)}</button>`).join('')}</div>
 ${song.tracks.map(trackRow).join('')}<div class="playarea"><div id="head"></div></div></div>`
 root.scrollLeft=x;root.scrollTop=y
 $('#newTrack').onclick=e=>menu(e.currentTarget,Object.entries(instruments).map(([id,[name,k]])=>[name,k,()=>addTrack(id)]))
 bindRuler()
 each('[data-row]',el=>el.onclick=e=>{if(!e.target.closest('input,.ms'))focusTrack(+el.dataset.row)})
 each('[data-clip]',el=>{
  bindBarDrag(el)
  el.onclick=e=>{setFollow(false);if(e.detail===2)setDetail(true);focusTrack(+el.dataset.clip,+el.dataset.from,e.detail===2?'roll':mode);if(e.detail===0)$('.chosen')?.focus({preventScroll:true})}

 })
 each('[data-lane]',el=>{
  el.ondragover=e=>e.preventDefault()
  el.ondrop=e=>{e.preventDefault();const id=e.dataTransfer.getData('text/crust')
   if(Object.hasOwn(modules,id)){pick=+el.dataset.lane;chooseFx(id)}
   else if(Object.hasOwn(instruments,id))addTrack(id)}
 })
 bindMix(root);plotAll();laneObserver.observe($('.lane'))
 tick(true)
}
function updateBars(t,bars){return edit(song.src,[barPatch(t,bars)])}
function replaceBar(notes){
 setFollow(false)
 const t=selected(),allBars=t.bars.slice()
 heldNote.clear()
 allBars[bar]=notes.slice();modifiedKey='note';modifiedStep=-1;change(updateBars(t,allBars))
}
function gotoBar(b){setFollow(false);focusTrack(pick,(b+8)%8);showCurrent()}
$('#barBack').onclick=()=>gotoBar(bar-1)
$('#barNext').onclick=()=>gotoBar(bar+1)
$('#barMenu').onclick=e=>menu(e.currentTarget,Array.from({length:8},(_,b)=>['Bar '+fmt(b+1),b===bar?'check':null,()=>gotoBar(b)]))
$('#barActions').onclick=e=>{
 const b=selected().bars?.[bar]
 menu(e.currentTarget,[['Copy bar','copy',copyBar,!b],
 ['Paste bar','note-pencil',()=>replaceBar(clipboardBar),!b||!clipboardBar],
 ['Clear bar','trash',()=>replaceBar(Array(16).fill('~')),!b],
 ['Open piano roll','piano-keys',()=>{setDetail(true);focusTrack(pick,bar,'roll')},!b],
 ['Show in Code','code',()=>{modifiedKey='note';toggleCode(true)}]])
}
function tokenValue(i){
 const t=selected(),n=t.bars[bar][i]
 return n==='~'?heldNote.get(t.i+'-'+bar+'-'+i)||t.bars[bar].find(v=>v!=='~')||(t.id==='kick'||t.id==='bass'?'c2':'c4'):n
}
function editToken(i,n){
 setFollow(false)
 const t=selected(),bars=t.bars?.map(b=>b.slice())
 if(!bars||bars[bar][i]===n)return
 const token=t.i+'-'+bar+'-'+i
 if(n==='~')heldNote.set(token,bars[bar][i]);else heldNote.set(token,n)
 bars[bar][i]=n;modifiedKey='note';modifiedStep=i
 setSong(compile(updateBars(t,bars)))
 const key=$('[data-pad="'+i+'"]')
 key.classList.toggle('rest',n==='~');key.setAttribute('aria-pressed',String(n!=='~'))
 key.querySelector('b').textContent=n;key.setAttribute('aria-label','Step '+(i+1)+', '+(n==='~'?'rest':n))
 plotTrack(selected());refreshBarInfo()
}
function finishKey(i,keyboard=false){
 remember()
 if(mode==='roll'){fitPitch();roll()}
 if(keyboard)$('[data-pad="'+i+'"]')?.focus({preventScroll:true})
}
function padAction(el){
 const i=+el.dataset.pad
 let state
 function toggle(){editToken(i,selected().bars[bar][i]==='~'?tokenValue(i):'~')}
 el.onpointerdown=e=>{
  if(e.button!==0||state)return
  setFollow(false);el.focus({preventScroll:true})
  el.setPointerCapture(e.pointerId)
  state={id:e.pointerId,x:e.clientX,y:e.clientY,pitch:pitch(tokenValue(i)),moved:false,original:selected().bars[bar][i]}
  el.classList.add('pushed')
 }
 el.onpointermove=e=>{
  if(state?.id!==e.pointerId)return
  if(!state.moved&&Math.abs(e.clientY-state.y)<5)return
  state.moved=true
  editToken(i,noteAt(clamp(state.pitch+Math.round((state.y-e.clientY)/(e.shiftKey?26:10)),24,107)))
 }
 el.onpointerup=e=>{
  if(state?.id!==e.pointerId)return
  if(!state.moved)toggle()
  state=null;el.classList.remove('pushed');finishKey(i)
 }
 el.onlostpointercapture=()=>{
  if(state){editToken(i,state.original);state=null}
  el.classList.remove('pushed')
 }
 el.onclick=e=>{if(e.detail===0){toggle();finishKey(i,true)}}
 el.onkeydown=e=>{
  const delta=({ArrowUp:1,ArrowDown:-1,PageUp:12,PageDown:-12})[e.key]
  if(delta){e.preventDefault();e.stopPropagation();editToken(i,noteAt(clamp(pitch(tokenValue(i))+delta,24,107)));finishKey(i,true)}
  if(['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();e.stopPropagation();$('[data-pad="'+((i+(e.key==='ArrowRight'?1:-1)+16)%16)+'"]').focus()}
 }
}
function keyBed(refresh=true){
 const t=selected(),notes=t.bars?.[bar]
 $('#part').innerHTML=`<b>${fmt(pick+1)}</b><span>${esc(t.name)}</span>${icon('caret-down')}`
 $('#keybed').style.setProperty('--tint',t.color)
 $('#barMenu').textContent='Bar '+fmt(bar+1)
 if(!notes){
  $('#pads').innerHTML=`<button id="rule" title="Open this pattern in Code">${icon('code')}<code>${esc(song.src.slice(t.literal.start,t.literal.end))}</code>${icon('arrow-up-right')}</button>`
  $('#rule').onclick=()=>toggleCode(true)
  return
 }
 $('#pads').innerHTML=`<div class="steps">${Array.from({length:4},(_,j)=>`<div class="four">${notes.slice(j*4,j*4+4).map((n,k)=>{
  const i=j*4+k
  return `<button class="pad ${n==='~'?'rest':''}" data-pad="${i}" aria-pressed="${n!=='~'}" aria-label="Step ${i+1}, ${n==='~'?'rest':n}" title="Step ${i+1} · Click to toggle, drag to tune"><span class="stepIndex">${fmt(i+1)}<i></i></span><span class="capPad"><b>${n}</b></span></button>`
 }).join('')}</div>`).join('')}</div>`
 each('.pad',padAction);if(refresh)tick(true)
}
function fxMenu(e){menu(e.currentTarget,Object.keys(modules).map(k=>[modules[k].title,has(selected(),k)?'check':'plus',()=>chooseFx(k)]))}
function listFx(){
 const t=selected(),ids=Object.keys(modules).filter(id=>has(t,id)||bypassed[pick+id])
 if(!ids.includes(fxFocus))fxFocus=ids[0]
 $('#addFx').hidden=mode!=='devices'||ids.length===Object.keys(modules).length
 const stack=$('#stackList')
 stack.innerHTML=mode==='devices'?ids.map(id=>{
  const m=modules[id],on=has(t,id)
  return `<div class="insert ${id===fxFocus?'target':''}" style="--accent:${m.accent}">
  <button data-insert="${id}" aria-pressed="${id===fxFocus}">${sign(id)}<strong>${m.title}</strong><small>${m.type}</small></button>
  <button data-toggle="${id}" title="${on?'Bypass':'Enable'} ${m.title}" aria-pressed="${on}" aria-label="Toggle ${m.title}">${icon('power')}</button></div>`
 }).join(''):`<div class="tracklist">${song.tracks.map(u=>`<button class="lineTrack" aria-pressed="${pick===u.i}" data-target="${u.i}" style="--tint:${u.color}"><b>${fmt(u.i+1)}</b>${esc(u.name)}</button>`).join('')}</div>`
 each('[data-target]',el=>el.onclick=()=>focusTrack(+el.dataset.target))
 each('[data-insert]',el=>{
  const id=el.dataset.insert
  el.onclick=()=>{fxFocus=id;modifiedKey=modules[id].fields[0][0];panel();library()}
  el.oncontextmenu=e=>{e.preventDefault();menu(el,[['Remove '+modules[id].title,'trash',()=>{delete bypassed[pick+id];setFx(id,null)}]])}
 })
 each('[data-toggle]',el=>el.onclick=()=>toggleFx(el.dataset.toggle))
}
function toggleFx(id){
 const token=pick+id
 if(has(selected(),id)){bypassed[token]=knobVals(selected(),id);setFx(id,null)}
 else{const v=bypassed[token]||Object.values(modules[id].presets)[0];delete bypassed[token];setFx(id,v)}
}
function devices(){
 const t=selected(),root=$('#desk'),id=fxFocus
 if(!id){
  root.innerHTML=`<div class="empty"><button id="emptyFx">${icon('plus-circle')}Choose the first effect</button></div>`
  $('#emptyFx').onclick=fxMenu;return
 }
 const m=modules[id],token=pick+id,v=bypassed[token]||knobVals(t,id),on=has(t,id)
 const preset=Object.keys(m.presets).find(p=>m.presets[p].every((x,j)=>x===v[j]))||'Custom'
 root.innerHTML=`<section class="device ${on?'':'off'}" style="--accent:${m.accent}" data-device="${id}">
  <div class="scope">
    <div class="devicehead">${sign(id)}<h3>${m.title.toUpperCase()}</h3>
      <div class="preset"><select aria-label="${m.title} preset">${[...Object.keys(m.presets),'Custom'].map(p=>`<option ${p===preset?'selected':''} ${p==='Custom'?'disabled':''}>${p}</option>`).join('')}</select>${icon('caret-down')}</div>
    </div>
    <canvas aria-label="${m.title} settings"></canvas>
    <button id="under" title="Show the effect in Code">${icon('code')}<code></code>${icon('arrow-up-right')}</button>
  </div>
  <div class="dials">${m.fields.map((field,i)=>knob(id,field,v[i])).join('')}</div>
 </section>`
 const el=$('.device'),under=$('#under')
 const trace=key=>{
  under.querySelector('code').innerHTML=on?m.fields.map(([k])=>{
   const node=selected().nodes[k]
   if(!node)return ''
   return `<span class="${key===k?'parameter':''}">.${k}(<b>${esc(song.src.slice(node.arg.start,node.arg.end))}</b>)</span>`
  }).join(''):'Bypassed'
 }
 trace(modifiedKey)
 under.onclick=()=>{if(!m.fields.some(f=>f[0]===modifiedKey))modifiedKey=m.fields[0][0];toggleCode(true)}
 el.querySelector('select').onchange=e=>{delete bypassed[token];setFx(id,m.presets[e.currentTarget.value])}
 el.querySelectorAll('.knob').forEach((dial,j)=>{
  const field=m.fields[j]
  dial.onfocus=()=>trace(field[0])
  if(!on){dial.setAttribute('aria-disabled','true');dial.tabIndex=-1;return}
  bindDial(dial,field,value=>{
   v[j]=value;modifiedKey=field[0]
   setSong(compile(updateTrack(song,selected(),{[field[0]]:value})))
   el.querySelector('select').value='Custom';trace(field[0]);markPreset('');if(field[0]==='release')syncEnvelope()
   draw(el.querySelector('canvas'),id,v)
  },remember,Object.values(m.presets)[0][j])
 })
 drawAll()
}
function drawAll(phase=0){
 if(mode!=='devices'||code)return
 each('.device',el=>{
  const id=el.dataset.device
  draw(el.querySelector('canvas'),id,bypassed[pick+id]||knobVals(selected(),id),el.classList.contains('off')?0:phase)
 })
}
function panel(){
 each('[data-view]',btn=>btn.setAttribute('aria-pressed',String(detailsOpen&&btn.dataset.view===mode)))
 $('#rackTitle').textContent=mode==='devices'?'Devices':'Tracks'
 keyBed();listFx()
 if(mode==='devices')devices()
 if(mode==='roll')roll()
 if(mode==='mixer')mixer()
 baseHint()
}
// Docks share a column budget on narrow screens. Remember desktop choices independently.
const stage=$('#studio')
let detailsOpen=true,keysOpen=true,flyout='',zoom=1
const viewSize=()=>innerWidth<960?'small':innerWidth<1160?'medium':'large'
let size=viewSize()
const panels={large:{left:false,right:false},medium:{left:false,right:false},small:{left:false,right:false}}
function layout(){
 const small=size==='small',show=panels[size]
 const left=!code&&(small?flyout==='left':show.left)
 const right=small?flyout==='right':show.right
 $('#inspector').hidden=!left;$('#library').hidden=!right
 stage.classList.toggle('hasInspector',left&&!small)
 stage.classList.toggle('hasLibrary',right&&!small)
 stage.classList.toggle('drawer',!!flyout)
 $('#scrim').hidden=!flyout
 $('#showInspector').setAttribute('aria-pressed',String(left))
 $('#unfold').setAttribute('aria-pressed',String(right))
 $('#keyToggle').setAttribute('aria-pressed',String(keysOpen))
 $('#keybed').hidden=!keysOpen
 $('#panel').hidden=!detailsOpen
 stage.classList.toggle('noDetails',!detailsOpen)
 stage.classList.toggle('noKeys',!keysOpen)
 if(code)editor?.layout()
 else requestAnimationFrame(()=>{if(zoom>1)showCurrent();drawAll()})
}
function setDock(side,open){
 if(size==='small')flyout=open?side:''
 else{
  const p=panels[size]
  if(size==='medium'&&open)p.left=p.right=false
  p[side]=open
 }
 layout()
}
function openLibrary(){setDock('right',true)}
function hideLibrary(){if(flyout==='right')hideDrawer()}
$('#unfold').onclick=()=>setDock('right',$('#library').hidden)
$('#showInspector').onclick=()=>setDock('left',$('#inspector').hidden)
$('#closeInspector').onclick=()=>setDock('left',false)
$('#fold').onclick=()=>setDock('right',false)
$('#scrim').onclick=hideDrawer
$('#keyToggle').onclick=()=>{keysOpen=!keysOpen;layout()}
function setDetail(open){
 if(!open&&$('#surface').classList.contains('big'))$('#expand').click()
 detailsOpen=open;layout()
}
addEventListener('resize',()=>{
 const next=viewSize()
 if(size!==next){size=next;flyout='';layout()}
})
function adjustZoom(z){
 zoom=clamp(z,1,4)
 $('#arrange').style.setProperty('--zoom',zoom)
 $('#zoomOut').disabled=zoom===1
 $('#zoomIn').disabled=zoom===4
 $('#zoomFit').textContent=zoom===1?'Fit':zoom+'×'
 if(zoom===1)$('#arrange').scrollLeft=0
 showCurrent();plotAll()
}
$('#zoomIn').onclick=()=>adjustZoom(zoom*2)
$('#zoomOut').onclick=()=>adjustZoom(zoom/2)
$('#zoomFit').onclick=()=>adjustZoom(1)
function bindRuler(){
 const ruler=$('.ruler')
 let drag=null
 const step=x=>{
  const r=ruler.getBoundingClientRect()
  return clamp(Math.floor((x-r.left)/r.width*128),0,127)/16
 }
 ruler.onpointerdown=e=>{
  if(e.button||!e.isPrimary)return
  e.preventDefault();ruler.setPointerCapture(e.pointerId)
  drag={start:e.clientX,bar:Math.floor(step(e.clientX))}
  scrubbing=drag.bar;tick(true)
 }
 ruler.onpointermove=e=>{
  if(!drag)return
  if(Math.abs(e.clientX-drag.start)>2)drag.moved=true
  if(drag.moved){scrubbing=step(e.clientX);tick(true)}
 }
 ruler.onpointerup=e=>{
  if(!drag)return
  const to=drag.moved?step(e.clientX):drag.bar
  drag=null;cue(to,pick)
 }
 ruler.onlostpointercapture=()=>{if(drag){drag=null;scrubbing=null;tick(true)}}
 each('[data-seek]',btn=>{
  btn.onclick=e=>{if(e.detail===0)cue(+btn.dataset.seek,pick)}
  btn.onkeydown=e=>{
   if(['ArrowRight','ArrowLeft'].includes(e.key)){
    e.preventDefault()
    const to=clamp(+btn.dataset.seek+(e.key==='ArrowRight'?1:-1),0,7)
    cue(to,pick);$('[data-seek="'+to+'"]').focus()
   }
  }
 })
}
function copyBar(){
 const notes=selected().bars?.[bar];if(!notes)return
 clipboardBar=notes.slice();refreshBarInfo()
 toast('Bar '+fmt(bar+1)+' copied')
}
$('#clipCopy').onclick=copyBar
$('#clipPaste').onclick=()=>{if(clipboardBar&&selected().bars)replaceBar(clipboardBar)}
$('#clipClear').onclick=()=>{if(selected().bars)replaceBar(Array(16).fill('~'))}
let dragging=null
function bindBarDrag(el){
 const i=+el.dataset.clip,b=+el.dataset.from
 el.ondragstart=e=>{
  if(!song.tracks[i].bars){e.preventDefault();return}
  dragging={i,b};e.dataTransfer.effectAllowed='copyMove'
  e.dataTransfer.setData('text/crustbar',i+'-'+b)
  el.classList.add('carried')
 }
 el.ondragover=e=>{
  if(!dragging||!song.tracks[i].bars)return
  e.preventDefault();e.stopPropagation()
  e.dataTransfer.dropEffect=e.altKey?'copy':'move'
  el.classList.add('landing')
 }
 el.ondragleave=()=>el.classList.remove('landing')
 el.ondragend=()=>{dragging=null;each('.landing,.carried',b=>b.classList.remove('landing','carried'))}
 el.ondrop=e=>{
  if(!dragging||!song.tracks[i].bars)return
  e.preventDefault();e.stopPropagation()
  const {i:a,b:from}=dragging
  el.ondragend();if(a===i&&from===b)return
  const A=song.tracks[a],B=song.tracks[i],aa=A.bars.slice(),bb=A===B?aa:B.bars.slice()
  bb[b]=A.bars[from]
  if(!e.altKey)aa[from]=B.bars[b]
  const patches=[barPatch(B,bb)]
  if(A!==B&&!e.altKey)patches.push(barPatch(A,aa))
  pick=i;bar=b;modifiedKey='note';modifiedStep=-1;heldNote.clear();setFollow(false)
  change(edit(song.src,patches));showCurrent()
 }
}
function barPatch(t,bars){
 const n=t.literal,val='<'+bars.map(b=>'['+b.join(' ')+']').join(' ')+'>'
 return [n.start,n.end,JSON.stringify(val)]
}
function browserPresets(q=''){
 const root=$('#choices'),m=modules[fxFocus]
 if(!m||mode!=='devices'||code){root.replaceChildren();return}
 const names=Object.keys(m.presets).filter(n=>(m.title+' '+n).toLowerCase().includes(q))
 const show=root.querySelector('details')?.open??true
 root.innerHTML=names.length?`<details ${show||q?'open':''}><summary>${icon('caret-down')}${m.title} presets</summary>${names.map(n=>`<button class="asset option" data-preset="${n}">${icon('sliders-horizontal')}${n}${icon('check')}</button>`).join('')}</details>`:''
 if(names.length)$('#items .nothing')?.remove()
 markPreset($('.device select')?.value)
 each('[data-preset]',el=>el.onclick=()=>{
  delete bypassed[pick+fxFocus];setDetail(true)
  setFx(fxFocus,m.presets[el.dataset.preset]);hideLibrary()
 })
}
function markPreset(name){
 each('[data-preset]',el=>el.setAttribute('aria-pressed',String(el.dataset.preset===name)))
}
const envFields=[['attack','Attack',.001,2],['decay','Decay',.001,2],['sustain','Sustain',0,1],['release','Release',.001,3]]
function syncEnvelope(){
 if(!$('#envelope'))return
 const t=selected()
 const [a,d,s,r]=envFields.map(([k],i)=>{
  const input=$('[data-env="'+k+'"]'),value=t.values[k]??[.001,.1,.7,.1][i]
  input.value=value;input.style.setProperty('--val',value/(+input.max)*100+'%')
  $('#env-'+k).textContent=k==='sustain'?Math.round(value*100)+'%':value>=1?+value.toFixed(2)+' s':Math.round(value*1000)+' ms'
  return value
 })
 const peak=7+Math.sqrt(a)*36,hold=peak+Math.sqrt(d)*35+7,fall=hold+26,y=53-s*46,end=fall+Math.sqrt(r)*38+6
 const scale=171/end,x=n=>4+n*scale
 const path=`M4 54 L${x(peak)} 7 Q${x(peak+(hold-peak)*.32)} ${y} ${x(hold)} ${y} H${x(fall)} Q${x(fall+(end-fall)*.28)} 53 175 54`
 $('#envelope').innerHTML=`<path fill="currentColor" opacity=".14" d="${path}Z"/><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.7"/>${[[x(peak),7],[x(hold),y],[x(fall),y],[175,54]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="2.5" fill="currentColor"/>`).join('')}`
}
function refreshBarInfo(){
 const notes=selected().bars?.[bar],count=notes?.filter(n=>n!=='~').length??0
 $('#clipCopy').disabled=!notes;$('#clipPaste').disabled=!notes||!clipboardBar
 $('#clipClear').disabled=!count
 if(!$('#activeBar'))return
 $('#activeBar').textContent='Bar '+fmt(bar+1)
 $('#stepCount').textContent=notes?count+' / 16':'Code'
 $('#patternView').innerHTML=(notes||[]).map(n=>`<i class="${n==='~'?'':'on'}"></i>`).join('')
 each('[data-transform]',el=>el.disabled=!count)
}
function inspector(){
 const t=selected(),root=$('#properties')
 root.style.setProperty('--tint',t.color)
 const waves={triangle:'Triangle',sine:'Sine',sawtooth:'Sawtooth',square:'Square',sbd:'Kick'}
 const pair=(k,label,v)=>`<label class="prop"><span>${label}</span>${slider(t,k)}<output data-value="${k}-${t.i}">${v}</output></label>`
 const action=(act,glyph,label)=>`<button data-transform="${act}" title="${label}" aria-label="${label}">${icon(glyph)}</button>`
 root.innerHTML=`
  <section class="sound">
   <div class="row soundname">${icon(instruments[t.id][1])}<b>${esc(t.name)}</b></div>
   <label class="wave row"><span>Sound</span><select id="waveType">${Object.entries(waves).map(([v,n])=>`<option value="${v}" ${t.values.s===v?'selected':''}>${n}</option>`).join('')}</select>${icon('caret-down')}</label>
   ${pair('gain','Volume',db(t.values.gain??1))}${pair('pan','Pan',pan(t.values.pan??.5))}
  </section>
  <section class="env">
   <h4>Envelope</h4>
   <svg id="envelope" role="img" aria-label="Volume envelope" viewBox="0 0 180 62" preserveAspectRatio="none"></svg>
   ${envFields.map(([k,label,min,max])=>`<label class="prop"><span>${label}</span><input aria-label="${label}" data-env="${k}" type="range" min="${min}" max="${max}" step="0.001"><output id="env-${k}"></output></label>`).join('')}
  </section>
  <section class="barEdit">
   <h4 class="row"><span id="activeBar"></span><span id="stepCount"></span></h4>
   <div id="patternView" aria-hidden="true"></div>
   <div class="row transform"><span>Transpose</span>${action('lower','minus','Down one semitone')}${action('raise','plus','Up one semitone')}</div>
   <div class="row transform"><span>Shift</span>${action('left','arrow-left','Shift left a step')}${action('right','arrow-right','Shift right a step')}</div>
   <button id="reverse" data-transform="reverse">${icon('arrows-left-right')}Reverse</button>
   <button id="goCode">${icon('code')}Show in Code${icon('arrow-up-right')}</button>
  </section>`
 bindMix(root);syncEnvelope();refreshBarInfo()
 $('#waveType').onchange=e=>{modifiedKey='s';change(updateTrack(song,selected(),{s:e.target.value}))}
 each('[data-env]',el=>{
  const k=el.dataset.env
  el.oninput=()=>{
   modifiedKey=k
   setSong(compile(updateTrack(song,selected(),{[k]:+el.value})))
   syncEnvelope();plotTrack(selected())
  }
  el.onchange=()=>{remember();if(fxFocus==='orbit'&&mode==='devices'){devices();library()}}
 })
 $('#goCode').onclick=()=>{hideDrawer();modifiedKey=modifiedKey||'note';toggleCode(true)}
 each('[data-transform]',btn=>btn.onclick=()=>{
  const a=btn.dataset.transform,n=selected().bars?.[bar]?.slice()
  if(!n)return
  if(a==='reverse')n.reverse()
  if(a==='left')n.push(n.shift())
  if(a==='right')n.unshift(n.pop())
  if(a==='lower'||a==='raise'){
   const shift=a==='lower'?-1:1
   if(n.some(note=>note!=='~'&&(pitch(note)+shift<24||pitch(note)+shift>107)))return toast('Keep notes between C1 and B7.')
   n.forEach((v,i)=>{if(v!=='~')n[i]=noteAt(pitch(v)+shift)})
  }
  replaceBar(n)
 })
}
layout();master();render();adjustZoom(1)
