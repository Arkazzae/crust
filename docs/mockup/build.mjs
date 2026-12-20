import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {build} from 'esbuild'
const read=f=>fs.readFileSync(f,'utf8')
const b64=f=>fs.readFileSync(f).toString('base64')
const keys='clipboard-text shuffle arrows-left-right arrow-fat-up arrow-fat-down sliders arrow-left arrow-right caret-down caret-left caret-right caret-up caret-double-left caret-double-right sidebar arrow-counter-clockwise arrow-clockwise download-simple upload-simple floppy-disk plus minus magnifying-glass piano-keys waveform sine-wave power polygons polygon star-four circle-half speaker-low magic-wand waveform-slash cassette-tape grid-four stack-overflow sliders waveform wave-sine wave-square wave-triangle wave-sawtooth equalizer drum speaker-high speaker-slash speaker-low keyboard command code brackets-angle stack stack-simple squares-four list-dashes rows rows-plus top-arrow pencil-simple file file-plus folder-open dots-three dots-three-vertical copy x check check-circle cloud-check trash arrow-line-left arrow-line-right play-fill pause-fill stop-fill skip-back-fill repeat repeat-once plus-circle record-fill metronome faders faders-horizontal guitar music-notes music-note sliders-horizontal gauge grid-four shuffle grid-nine dots-nine dots-six-vertical lightning info question gear clock arrows-out-simple arrows-in-simple plug plugs-connected pulse speaker-hifi vinyl-record graph sliders-horizontal upload file-code file-audio selection-all music-notes-simple broadcast book-open split-horizontal headphones star star-fill note-pencil house lock-simple hash download wave-sine-bold arrow-right arrow-up-right list-bullets hand-grabbing'.split(' ')
const icons={}
for(const key of keys){
 const kind=key.endsWith('-fill')?'fill':key.endsWith('-bold')?'bold':'regular'
 const f=`node_modules/@phosphor-icons/core/assets/${kind}/${key}.svg`
 if(fs.existsSync(f))icons[key]=read(f).replace(/^.*?<svg[^>]*>/,'').replace(/<\/svg>\s*$/,'')
}
const fontFaces=['latin','latin-ext'].flatMap(region=>['Archivo','IBM Plex Mono'].map((family,i)=>{
 const path=i?`node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-${region}-400-normal.woff2`:`node_modules/@fontsource-variable/archivo/files/archivo-${region}-standard-normal.woff2`
 return `@font-face{font-family:"${family}";font-weight:${i?'400':'100 900'};font-display:swap;src:url(data:font/woff2;base64,${b64(path)}) format("woff2");${region==='latin-ext'?'unicode-range:U+0100-024F,U+1E00-1EFF;':''}}`
})).join('\n')
const pack=async entry=>(await build({entryPoints:[entry],bundle:true,minify:true,write:false,format:'iife',target:'es2022',legalComments:'inline',loader:{'.ttf':'dataurl','.svg':'dataurl'},outdir:'dist'})).outputFiles
const sourceFiles='app.js music.js visual.js build.mjs shell.html ui.css instrument.css editor.js mockup.test.mjs package.json package-lock.json README.md LICENSE-MIT'.split(' ')
const engines=['@strudel/core','@strudel/pattern','@strudel/mini','@strudel/draw','@strudel/webaudio','superdough']
const packages=[...engines,'monaco-editor','@phosphor-icons/core','@fontsource-variable/archivo','@fontsource/ibm-plex-mono','acorn','fraction.js','nanostores','dompurify','marked','@vscode/diff']
const notices=[]
for(const name of packages){
 const dir='node_modules/'+name+'/'
 for(const f of fs.readdirSync(dir)){
  if(/^(?:license|notice|thirdpartynotices)/i.test(f))notices.push(dir+f)
  if(engines.includes(name) && /\.(?:m?js|pegjs|json|md)$/.test(f))sourceFiles.push(dir+f)
 }
}
const archive=execFileSync('zip',['-q','-',...sourceFiles,...notices],{maxBuffer:32*1024*1024})
fs.mkdirSync('dist',{recursive:true})
fs.writeFileSync('dist/CRUST-03-source.zip',archive)
const script=(await pack('app.js'))[0].text.replaceAll('%%SOURCEZIP%%',archive.toString('base64'))
const editor=await pack('editor.js'),worker=(await pack('node_modules/monaco-editor/esm/vs/editor/editor.worker.js'))[0]
const monaco=editor.find(f=>f.path.endsWith('.js')).text,style=editor.find(f=>f.path.endsWith('.css')).text
const license=['LICENSE-MIT','LICENSE',...notices.filter(f=>!engines.some(e=>f.startsWith('node_modules/'+e+'/')))].map(f=>f+'\n'+read(f==='LICENSE'?'node_modules/@strudel/core/LICENSE':f)).join('\n\n')
const safe=s=>s.replace(/<\/script/gi,'<\\/script')
const html=read('shell.html').replace('/*FONTS*/',()=>fontFaces).replace('/*CSS*/',()=>read('ui.css')+'\n'+read('instrument.css')).replace('/*MONACO*/',()=>style).replace('/*EDITOR*/',()=>safe(monaco)).replace('/*APP*/',()=>safe(script)).replace('/*DATA*/',()=>`const SVG_DATA=${JSON.stringify(icons)},WORKER_DATA="${Buffer.from(worker.contents).toString('base64')}";`).replace('/*NOTICE*/',()=>safe(license))
fs.writeFileSync('dist/CRUST-03.html',html)
console.log('dist/CRUST-03.html',Buffer.byteLength(html),'bytes')
