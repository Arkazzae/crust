import {modules} from './music.js'
export function sign(k){
 const marks={
 aura:[-10,0,10].map(n=>`<ellipse cx="${21+n}" cy="14" rx="9" ry="12.2" transform="rotate(25 ${21+n} 14)"/>`).join(''),
 prism:[0,8,16].map(x=>`<polygon points="${2+x},25 ${12+x},3 ${24+x},25"/>`).join(''),
 rust:[0,9,18].map(x=>`<rect x="${2+x}" y="4" width="17" height="20" rx="3" transform="skewX(-11) translate(3 0)"/>`).join(''),
 orbit:[-40,0,40].map(n=>`<ellipse cx="21" cy="14" rx="17" ry="6" transform="rotate(${n} 21 14)"/>`).join('')
 }
 return `<svg class="sig" viewBox="0 0 42 28" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round" aria-hidden="true">${marks[k]}</svg>`
}
const pi=Math.PI, sin=Math.sin
const fraction=(field,n)=>{
 const [key,,lo,hi]=field
 const x=key==='lpf'||key==='hpf'?Math.log(n/lo)/Math.log(hi/lo):(n-lo)/(hi-lo)
 return Math.max(0,Math.min(1,x))
}
export function scaled(field,v){
 const [key,,lo,hi]=field
 return key==='lpf'||key==='hpf'?Math.round(lo*(hi/lo)**v):key==='crush'?Math.round(lo+(hi-lo)*v):+(lo+(hi-lo)*v).toFixed(3)
}
export function format(k,v){
 if(['lpf','hpf'].includes(k))return v>=1000?+(v/1000).toFixed(2)+' kHz':v+' Hz'
 if(k==='delaytime'||k==='release')return Math.round(v*1000)+' ms'
 if(k==='lpq')return v.toFixed(1)+' Q'
 if(k==='vib')return v.toFixed(1)+' Hz'
 if(k==='crush')return v+' bit'
 return Math.round(v*100)+'%'
}
const ticks=Array.from({length:35},(_,i)=>`<path d="M50 0v${i%4===0?5:3.3}" transform="rotate(${-135+i*270/34} 50 50)"/>`).join('')
export function knob(device,field,v){
 const [k,label,lo,hi]=field, reading=format(k,v),pos=fraction(field,v)
 return `<div class="control"><div class="knob" tabindex="0" role="slider" aria-orientation="vertical" aria-label="${modules[device].title} ${label}" aria-valuenow="${v}" aria-valuemin="${lo}" aria-valuemax="${hi}" aria-valuetext="${reading}" data-key="${k}" style="--angle:${(pos-.5)*270}deg">
 <svg viewBox="0 0 100 100" aria-hidden="true"><g fill="none" stroke="#828389" opacity=".8" stroke-width="1.45">${ticks}</g><g transform="rotate(135 50 50)" stroke-width="3.7" fill="none"><circle cx="50" cy="50" r="42" stroke="#4b4d53" pathLength="100" stroke-dasharray="75 100"/><circle class="progress" cx="50" cy="50" r="42" stroke="var(--accent)" pathLength="100" stroke-dasharray="${75*pos} 100"/></g></svg>
 <span class="cap"><i></i></span></div><strong>${label}</strong><output>${reading}</output></div>`
}
export function paintDial(el,field,v){
 const reading=format(field[0],v),pos=fraction(field,v)
 el.setAttribute('aria-valuenow',v)
 el.setAttribute('aria-valuetext',reading)
 el.style.setProperty('--angle',((pos-.5)*270)+'deg')
 el.querySelector('.progress').setAttribute('stroke-dasharray',`${75*pos} 100`)
 el.parentElement.querySelector('output').textContent=reading
}
export function bindDial(el,field,update,commit,reset){
 let drag=null
 function set(x){const v=scaled(field,Math.min(1,Math.max(0,x)));paintDial(el,field,v);update(v)}
 el.onpointerdown=e=>{
  if(e.button!==0||drag)return
  el.focus({preventScroll:true})
  el.setPointerCapture(e.pointerId)
  drag={x:e.clientX,y:e.clientY,v:fraction(field,+el.getAttribute('aria-valuenow'))}
 }
 el.onpointermove=e=>{if(drag)set(drag.v+(drag.y-e.clientY+(e.clientX-drag.x)*.5)/(e.shiftKey?650:150))}
 el.onlostpointercapture=()=>{if(drag){drag=null;commit()}}
 el.ondblclick=()=>{paintDial(el,field,reset);update(reset);commit()}
 el.onkeydown=e=>{
  const delta=({ArrowUp:1,ArrowRight:1,ArrowLeft:-1,ArrowDown:-1,PageUp:5,PageDown:-5,Home:-1000,End:1000})[e.key]
  if(!delta)return
  e.preventDefault()
  const step=field[0]==='crush'?1/13:e.shiftKey?.005:.025
  set(fraction(field,+el.getAttribute('aria-valuenow'))+delta*step);commit()
 }
}
export function draw(canvas,key,values,phase=0){
 const w=canvas.clientWidth,h=canvas.clientHeight
 if(!w||!h)return
 const dpr=Math.min(devicePixelRatio,2.25)
 if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)
 }
 const c=canvas.getContext('2d')
 c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h)
 const [a,b,d]=modules[key].fields.map((f,i)=>fraction(f,values[i]))
 const y0=h*.58,amp=h*.34
 function line(fn,color,alpha=1,stroke=1,fill=null){
  c.globalAlpha=alpha;c.lineWidth=stroke;c.strokeStyle=color;c.beginPath()
  for(let i=0;i<=w;i+=1)c.lineTo(i,fn(i/w))
  c.stroke()
  if(fill){c.lineTo(w,h);c.lineTo(0,h);c.closePath();c.fillStyle=fill;c.fill()}
 }
 function gradient(cols){
  const g=c.createLinearGradient(0,0,w,0);cols.forEach((s,i)=>g.addColorStop(i/(cols.length-1),s));return g
 }
 if(key==='aura'){
  const col=gradient(['#ff8046','#ffb973','#fa7559','#e696ae','#bc91ff'])
  for(let j=0;j<20;j++){
   let f=j/19
   line(x=>y0+amp*(1.02+a*.3)*Math.pow(Math.abs(sin(x*pi)),.68)*(1.23-.67*x)*sin((5.6+b*1.6)*pi*x+f*2.7+phase*.7)*sin(3.2*pi*x+f*(.92+d)+.17),col,.45+f*.42,1.05)
  }
 }else if(key==='prism'){
  const cut=.14+.74*a,low=d*.23
  const filter=x=>.16+.68/(1+Math.exp(-(x-cut)*27))-.29*Math.exp(-((x-cut+.041)**2)*560)*(.24+b*2.3)+.49/(1+Math.exp((x-low)*45))
  const g=c.createLinearGradient(0,h*.22,0,h);g.addColorStop(0,'#c7abff55');g.addColorStop(1,'#b195ff05')
  const plot=x=>h*(.2+.86*filter(x))
  for(let i=0;i<72;i++){
   const x=i/72,v=plot(x),e=Math.min(h-v,h*.32)
   c.fillStyle='#bd96ff26';c.fillRect(x*w, h-Math.max(0,e)*(.45+.45*sin(i*.36+phase)+.25*sin(i*7)),Math.max(1,w/72-2),h)
  }
  line(plot,'#be9eff',1,1.85,g)
  const x=cut-.041
  c.strokeStyle='#cfa6ff65';c.setLineDash([2,4]);c.beginPath();c.moveTo(w*x,plot(x));c.lineTo(w*x,h);c.stroke();c.setLineDash([])
  c.fillStyle='#d5b9ff';c.beginPath();c.arc(w*x,plot(x),3.4,0,pi*2);c.fill()
 }else if(key==='rust'){
  const col=gradient(['#7acaff','#5adaba','#a9f3c1'])
  for(let i=0;i<8;i++){
   const f=i/8
   line(x=>{
    const z=pi*(x*6.6-1.6)+phase*.7+f*.65
    const wv=sin(z)+.18*sin(z*3+.73)+.08*sin(z*7+.3)
    const bits=10+Math.round(b*26)
    return y0+amp*(.36+d*.77)*Math.round(Math.tanh(wv*(1+a*6))*bits)/bits*(.55+f*.42)+amp*.08*sin(z*11+f*9)
   },col,.32+f*.65,1.12)
  }
 }else{
  for(let n=0;n<11;n++)line(x=>y0+amp*(.36+d)*sin((2+a*12)*pi*x+phase+n*.32)*Math.cos(5*b*x),gradient(['#508bff','#91e6f4']),.35+n*.055)
 }
}
