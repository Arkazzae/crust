import {parse} from 'acorn'
import {note,stack,Cyclist} from '@strudel/core'
import {mini} from '@strudel/mini'
import {getAudioContext,initAudio,registerSynthSounds,webaudioOutput,getSuperdoughAudioController,resetGlobalEffects} from '@strudel/webaudio'

export const instruments={
 keys:['Glass Keys','piano-keys','triangle',.003,.14,.56,.27,.54],
 bass:['Sub Bass','wave-sine','sine',.009,.12,.8,.2,.77],
 kick:['Pulse Drum','vinyl-record','sbd',.001,.09,.04,.06,.36],
 pad:['Cloud Pad','waveform','sawtooth',.16,.22,.42,.49,.21],
 pluck:['Soft Pluck','guitar','square',.003,.07,.07,.09,.17],
 lead:['Mono Lead','wave-sawtooth','sawtooth',.022,.15,.25,.24,.29]
}
export const palette=['#f58d63','#ecc66b','#b5a0f4','#7acfb3','#88bafb','#e88faf','#b9ce7a','#71ccd7']
export const modules={
 aura:{title:'Aura',type:'Stereo space',accent:'#ff8a50',fields:[['delay','Echo',0,.8],['delaytime','Time',.05,.8],['room','Space',0,.95]],presets:{'Night tunnel':[.29,.37,.49],'Small room':[.045,.11,.14],'Wide hall':[.13,.56,.73],'Tape echo':[.42,.235,.19]}},
 prism:{title:'Prism',type:'Filter',accent:'#b899ff',fields:[['lpf','Cutoff',160,16000],['lpq','Resonance',0,12],['hpf','Low cut',20,1200]],presets:{'Soft glass':[3400,2.2,90],'Underwater':[670,3,36],'Telephone':[2700,5.6,650],'Open air':[13500,.8,48]}},
 rust:{title:'Rust',type:'Saturation',accent:'#65d9bf',fields:[['distort','Drive',0,1],['crush','Bits',3,16],['postgain','Level',0,1.3]],presets:{'Warm tape':[.12,13,.83],'Soft dust':[.068,10,.78],'Arcade':[.17,6,.58],'Overdrive':[.63,11,.5]}},
 orbit:{title:'Orbit',type:'Modulation',accent:'#78bbff',fields:[['vib','Rate',0,12],['vibmod','Depth',0,.8],['release','Tail',.03,1.45]],presets:{'Slow drift':[2,.13,.43],'Glass bell':[5,.2,.87],'Slow tide':[.55,.7,.5]}}
}
const ranges={attack:[.001,2],decay:[.001,2],sustain:[0,1],release:[.001,3],gain:[0,1.5],pan:[0,1],orbit:[0,15],lpf:[20,20000],hpf:[10,16000],lpq:[0,18],room:[0,1],delay:[0,.9],delaytime:[.01,.99],crush:[1,16],distort:[0,1],postgain:[0,1.5],vib:[0,16],vibmod:[0,1],fast:[.25,4],slow:[.25,4]}
export function chordBars(src){
 const match=src.trim().match(/^<\s*((?:\[[^\[\]]+\]\s*){8})>$/)
 if(!match)return null
 const bars=[...match[1].matchAll(/\[([^\]]+)\]/g)].map(m=>m[1].trim().split(/\s+/))
 return bars.every(bar=>bar.length===16&&bar.every(n=>/^(?:~|[a-g]#?[1-7])$/.test(n)))?bars:null
}
export function lineFor(id,bars,orbit,fx=[],name){
 const [title,,wave,a,d,s,r,g]=instruments[id]
 const notes=bars.map(b=>'['+b.join(' ')+']').join(' ')
 let text=`// ${name||title}\n  note("<${notes}>").s("${wave}")\n    .attack(${a}).decay(${d}).sustain(${s}).release(${r})\n    .gain(${g}).pan(0.5).orbit(${orbit})`
 for(const [kind,values] of fx)text+='\n    '+chain(kind,values)
 return text
}
export function chain(kind,values){
 return modules[kind].fields.map(([name],i)=>`.${name}(${values[i]})`).join('')
}
export function blank(){return Array.from({length:8},()=>Array(16).fill('~'))}
export function demo(){
 // J. S. Bach, WTC I, BWV 846, mm. 1–8. BGA XIV, ed. Franz Kroll (1866).
 // The five timbres divide and double notes of the same public-domain score.
 const chords=['c4 e4 g4 c5 e5','c4 d4 a4 d5 f5','b3 d4 g4 d5 f5','c4 e4 g4 c5 e5','c4 e4 a4 e5 a5','c4 d4 f#4 a4 d5','b3 d4 g4 d5 g5','b3 c4 e4 g4 c5'].map(x=>x.split(' '))
 const rows=[blank(),blank(),blank(),blank(),blank()]
 const low=(n,d)=>n.slice(0,-1)+(+n.at(-1)-d)
 chords.forEach(([a,b,c,d,e],bar)=>{
  for(const h of [0,8]){
   if(bar!==3)rows[0][bar][h]=low(a,2)
   if(bar>0)rows[1][bar][h]=low(a,1)
   rows[2][bar].splice(h,8,a,b,c,d,e,c,d,e)
   if(bar<2||bar>=4)rows[3][bar][h+1]=b
   if((bar>=2&&bar<4)||bar>=5)rows[4][bar].splice(h+5,3,c,d,e)
  }
 })
 const voices=[
 ['kick',[['prism',[2800,.5,20]],['rust',[.08,14,.91]]]],
 ['bass',[['prism',[1700,2,28]],['rust',[.05,15,.84]]]],
 ['keys',[['aura',[.29,.37,.49]],['prism',[3400,2.2,90]],['rust',[.12,13,.83]]]],
 ['pad',[['aura',[.065,.51,.55]],['prism',[1280,.6,80]]]],
 ['pluck',[['aura',[.21,.25,.23]],['prism',[4400,.4,100]],['rust',[.06,12,.77]]]]]
 return '// Glass Prelude\n// J. S. Bach, BWV 846, bars 1–8. F. Kroll, 1866. Electronic adaptation.\nsetcpm(26)\n\nstack(\n  '+voices.map(([id,fx],i)=>lineFor(id,rows[i],i,fx)).join(',\n\n  ')+'\n)'
}
export function compile(src){
 if(src.length>32000)throw Error('This preview supports up to 32 KB of source.')
 const doc=parse(src,{ecmaVersion:2022,locations:true})
 const fail=(n,message)=>{throw Object.assign(Error(message),{line:n?.loc?.start?.line||1})}
 const expr=doc.body.filter(n=>n.type!=='EmptyStatement').map(n=>n.expression)
 const call=(n,fn)=>n?.type==='CallExpression'&&n.callee.type==='Identifier'&&n.callee.name===fn
 const cpm=call(expr[0],'setcpm')?expr.shift():null
 const cpmArg=cpm?.arguments[0], bpm=cpm?cpmArg?.value*4:120
 if(cpm&&(cpm.arguments.length!==1||typeof cpmArg?.value!=='number'||!(bpm>=45&&bpm<=200)))fail(cpm,'Use setcpm between 11.25 and 50 (45–200 BPM).')
 const root=expr[0]
 if(!root||expr.length!==1)fail(root,'Use one stack(...) containing note(...).s(...) tracks.')
 const stacked=call(root,'stack'),args=stacked?root.arguments:[root]
 if(!args.length||args.length>8)fail(root,'Choose between one and eight tracks.')
 let prev=stacked?root.callee.end+1:(cpm?.end??0)
 const tracks=args.map((n,i)=>{
  let p=n
  const values={}, nodes={},ops=[]
  while(p?.type==='CallExpression'&&p.callee.type==='MemberExpression'&&!p.callee.computed&&!p.optional){
   const key=p.callee.property.name,arg=p.arguments[0],value=arg?.value
   if(Object.hasOwn(nodes,key))fail(p.callee.property,'This preview supports one .'+key+'() per track.')
   if(p.arguments.length!==1||arg?.type!=='Literal')fail(p.callee.property,'Use a single literal in .'+key+'().')
   if(key==='s'){
    if(!Object.values(instruments).some(ins=>ins[2]===value))fail(arg,'Use sine, triangle, square, sawtooth or sbd for local playback.')
   }else{
    if(!Object.hasOwn(ranges,key))fail(p.callee.property,'The local preview cannot map .'+key+'() yet. Your draft is intact.')
    const [lo,hi]=ranges[key]
    if(typeof value!=='number'||!(value>=lo&&value<=hi)||(['crush','orbit'].includes(key)&&!Number.isInteger(value)))fail(arg,`${key} must be between ${lo} and ${hi}.`)
   }
   values[key]=value
   nodes[key]={arg,from:p.callee.object.end,to:p.end}
   ops.unshift(key)
   p=p.callee.object
  }
  if(!call(p,'note')||p.arguments.length!==1||typeof p.arguments[0].value!=='string')fail(p,'This preview reads note("…").s("…") tracks. It does not execute arbitrary JavaScript.')
  const literal=p.arguments[0], line=literal.value
  if(line.length>2300||!/^[a-gA-G#b0-9@~\s<>\[\],*?.!\/-]+$/.test(line)||line.includes('..')||/[*!/]\s*(?![1-8]\b)/.test(line)||line.split(/[*!/]/).length>10||/\d{4}/.test(line))fail(literal,'Use a short note pattern with simple groups and repetitions.')
  let depth=0
  for(const ch of line){if('[<'.includes(ch))depth++;if(']>'.includes(ch))depth--;if(depth>6||depth<0)fail(literal,'Check the pattern brackets.')}
  if(depth||/[*\/!]\s*0|@0|[*!/]\s*\d+\s*[*\/!]/.test(line))fail(literal,'Check the duration or group in this pattern.')
  let pattern,events
  try{
   pattern=note(mini(line))
   for(const k of ops)pattern=pattern[k](values[k])
   events=pattern.queryArc(0,8).filter(h=>h.hasOnset()).map(h=>({t:+h.whole.begin,len:+h.duration,n:String(h.value.note).toLowerCase()}))
  }catch(e){fail(literal,e.message.slice(0,200))}
  if(events.length>512||events.some(e=>!/^([a-g][#b]?[0-8]|\d{1,2})$/.test(e.n)||!Number.isFinite(e.t)||!Number.isFinite(e.len)))fail(literal,'Use up to 512 pitched notes per track in this eight-bar view.')
  const id=Object.keys(instruments).find(k=>instruments[k][2]===values.s&&!(k==='pad'&&values.attack<.1))||'bass'
  const comment=src.slice(prev,n.start).trim().split('\n').at(-1).match(/^\/\/\s*(.{1,24})$/)
  const name=comment?.[1]||instruments[id][0]
  prev=n.end
  const bars=values.fast||values.slow?null:chordBars(line)
  return {i,name,id,n,values,nodes,pattern,events,bars,literal,color:palette[i]}
 })
 return {src,bpm,cpmArg,root,stacked,tracks,title:src.match(/^\s*\/\/\s*([^\n\r]{1,48})/)?.[1]||'Untitled'}
}
export function edit(source,changes){
 return changes.sort((a,b)=>b[0]-a[0]).reduce((text,[a,b,v])=>text.slice(0,a)+v+text.slice(b),source)
}
export function updateTrack(song,t,changes){
 const patches=[],extra=[]
 for(const [k,v] of Object.entries(changes)){
  const node=t.nodes[k]
  if(node&&v===null)patches.push([node.from,node.to,''])
  else if(node)patches.push([node.arg.start,node.arg.end,JSON.stringify(v)])
  else if(v!==null)extra.push(`.${k}(${JSON.stringify(v)})`)
 }
 if(extra.length)patches.push([t.n.end,t.n.end,'\n    '+extra.join('')])
 return edit(song.src,patches)
}

let init,clock,ctx,output,meters=[],origin=0,vol=.72,muted=false,loop=true,offset=0
export const isRunning=()=>!!clock?.started
export function position(){
 if(!isRunning())return offset
 const time=origin+Math.max(0,clock.now()+(clock.clock.duration-clock.latency)*clock.cps)
 return loop?time%8:Math.min(8,time)
}
export const looping=flag=>{loop=flag}
export function volume(v,m){
 vol=v;muted=m
 if(output)output.gain.setTargetAtTime(muted?0:vol,ctx.currentTime,.01)
}
function connect(){
 output=getSuperdoughAudioController().output.destinationGain
 volume(vol,muted)
 const split=ctx.createChannelSplitter(2)
 output.connect(split)
 meters=[0,1].map(i=>{
  const a=ctx.createAnalyser();a.fftSize=512;split.connect(a,i);return a
 })
}
const samples=new Float32Array(512)
export function level(i){
 if(!meters[i]||!isRunning())return 0
 meters[i].getFloatTimeDomainData(samples)
 let peak=0;for(const x of samples)peak=Math.max(peak,Math.abs(x))
 return peak<.0001?0:Math.min(1,Math.max(0,1+20*Math.log10(peak)/55))
}
export function refresh(song,audible){
 if(!clock)return
 clock.setCps(song.bpm/240)
 const mix=stack(...song.tracks.map((t,i)=>audible(i)?t.pattern:t.pattern.gain(0)))
 clock.setPattern(mix.early(origin))
}
export async function play(song,audible){
 if(!init){
  ctx=getAudioContext()
  init=Promise.all([ctx.resume(),initAudio({maxPolyphony:48})]).then(()=>{
   registerSynthSounds()
   connect()
   clock=new Cyclist({getTime:()=>ctx.currentTime,interval:.04,latency:.05,onSchedule:(h,t,cps)=>{
    if(!loop&&+h.whole.begin+origin>=8)return
    return webaudioOutput(h,t,cps)
   },onError:e=>console.error(e)})
  })
 }
 await init
 if(ctx.state==='suspended')await ctx.resume()
 origin=offset>=8?0:offset
 refresh(song,audible)
 await clock.start()
}
export function stop(at=0){
 offset=at
 if(clock){clock.stop();resetGlobalEffects();connect()}
}
export async function seek(at,song,audible){
 const rolling=isRunning();stop(at)
 if(rolling)await play(song,audible)
}
