const $ = selector => document.querySelector(selector)
const examples = {
  skill: [
    "$ uth search 'site speed|lighthouse'","  web-perf  ·  skill",
    "$ uth describe web-perf","  Audit loading and interaction performance.",
    "$ uth show web-perf","  # Web Performance Audit …",
    "Search short descriptions, then open the matching instructions."
  ],
  tool: [
    "$ uth search 'demo.echo'","  demo.echo  ·  mcp",
    "$ uth describe demo.echo","  Required input → text",
    '$ uth call demo.echo \'{"text":"Hello"}\'',"  Hello",
    "Inspect the input schema before calling a registered MCP tool. This example uses a local echo server."
  ],
  wiki: [
    "$ uth docs index wiki","  18 files indexed",
    "$ uth docs search 'release owner|deploy'","  wiki/release.md:24\n  The on-call engineer signs off on releases.",
    "Search indexed Markdown from the project directory. Check the source line before using a result."
  ],
  vault: [
    "$ cd projects/store","$ uth vault which SERVICE_KEY",
    "  scope → /home/me/projects/store",
    "$ uth vault run SERVICE_KEY -- npm run sync","  Sync complete.",
    "Vault checks the current folder, its ancestors and then the global store. The trusted command receives the value."
  ]
}
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const screenBox = $('#screen')
document.querySelectorAll('[data-task]').forEach(button => {
  button.addEventListener('click', () => {
    document.querySelector('[aria-pressed=true]').setAttribute('aria-pressed','false')
    button.setAttribute('aria-pressed','true')
    const lines = examples[button.dataset.task]
    screenBox.replaceChildren()
    lines.slice(0,-1).forEach((line,i) => {
      const el = document.createElement(line.startsWith('$') ? 'b' : 'span')
      el.textContent = line+'\n'
      screenBox.append(el)
      if (!motion.matches && !document.body.classList.contains('paused')) el.animate([{opacity:0},{opacity:1}],{duration:250,delay:i*85,fill:'backwards'})
    })
    $('#hint').textContent = lines.at(-1)
  })
})
document.querySelector('[data-task]').click()

const copy = $('.copy button')
let reset
copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText($('.copy code').textContent)
    copy.textContent = 'Copied!'
  } catch {
    const range = document.createRange()
    range.selectNodeContents($('.copy code'))
    getSelection().removeAllRanges()
    getSelection().addRange(range)
    copy.textContent = 'Selected'
  }
  clearTimeout(reset)
  reset = setTimeout(() => copy.textContent = 'Copy',2000)
}

const hero = $('.hero'), canvas = $('canvas'), ctx = canvas.getContext('2d')
const toggle = $('#motion'), art = $('.landscape')
let w,h,frame,visible=true,paused=motion.matches,last=0,elapsed=0,x=0,y=0,dx=0,dy=0
const stars = Array.from({length:148},()=>[Math.random(),Math.random(),Math.random(),Math.random()*6.28])
function resize(){
  w=hero.clientWidth
  h=hero.clientHeight
  const scale=Math.min(devicePixelRatio,1.5)
  canvas.width=w*scale
  canvas.height=h*scale
  ctx.scale(scale,scale)
}
new ResizeObserver(resize).observe(hero)
hero.addEventListener('pointermove',e=>{
  if(e.pointerType==='touch') return
  dx=e.clientX/w-.5
  dy=e.clientY/h-.5
})
hero.onpointerleave=()=>{dx=dy=0}
function paint(t){
  frame=requestAnimationFrame(paint)
  if(t-last<32) return
  elapsed+=Math.min(t-last,50)/1000
  last=t
  x+=(dx-x)*.07
  y+=(dy-y)*.07
  art.style.transform='scale(1.018) translate('+x*10+'px,'+y*8+'px)'
  ctx.clearRect(0,0,w,h)
  for(const [u,v,size,phase] of stars){
    const a=u*w+x*size*48, b=(v*h-elapsed*(3+size*10)%h+h)%h+y*size*32
    ctx.globalAlpha=(.54+.4*Math.sin(elapsed*1.8+phase))*(a<w*.45?.45:1)
    ctx.fillStyle=phase<3?'#ffe098':'#a2fbff'
    const r=size*1.6+.4
    ctx.fillRect(a,b,r,r)
    if(size>.93){
      ctx.fillRect(a-r,b+r/4,r*3,r/2)
      ctx.fillRect(a+r/4,b-r,r/2,r*3)
    }
  }
  const k=(elapsed%7)/1.5
  if(k<1){
    const a=w*(.62-.32*k), b=h*(.04+.32*k)
    const streak=ctx.createLinearGradient(a,b,a+90,b-48)
    streak.addColorStop(0,'#ffedb5')
    streak.addColorStop(1,'transparent')
    ctx.globalAlpha=Math.sin(k*Math.PI)
    ctx.strokeStyle=streak
    ctx.beginPath()
    ctx.moveTo(a,b)
    ctx.lineTo(a+90,b-48)
    ctx.stroke()
  }
}
function update(){
  cancelAnimationFrame(frame)
  document.body.classList.toggle('paused',paused||!visible)
  toggle.innerHTML=paused?'<span>▷</span> Motion off':'<span>Ⅱ</span> Motion on'
  toggle.setAttribute('aria-label',paused?'Play animation':'Pause animation')
  if(visible && !paused) frame=requestAnimationFrame(paint)
}
toggle.onclick=()=>{paused=!paused;update()}
motion.onchange=()=>{paused=motion.matches;update()}
new IntersectionObserver(([e])=>{visible=e.isIntersecting;update()}).observe(hero)
resize()
update()

const options = $('.download details')
document.addEventListener('click', event => {
  if (!options.querySelector('summary').contains(event.target)) options.open = false
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && options.open) {
    options.open = false
    options.querySelector('summary').focus()
  }
})
options.addEventListener('focusout', event => {
  if (event.relatedTarget && !options.contains(event.relatedTarget)) options.open = false
})

options.addEventListener('toggle', () => {
  if (!options.open) return
  const menu = $('.options')
  const button = options.getBoundingClientRect()
  const bottom = Math.min(innerHeight,hero.getBoundingClientRect().bottom)
  menu.classList.toggle('above', button.bottom + menu.offsetHeight + 10 > bottom && button.top > menu.offsetHeight + 10)
})

async function selectDownload() {
  const ua = navigator.userAgent
  if (/Android|iPad|iPhone|CrOS/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1)) return
  const os = /Windows/.test(ua) ? 'windows' : /Macintosh/.test(ua) ? 'macos' : /Linux/.test(ua) ? 'linux' : null
  if (!os) return
  let id = os
  let label = 'macOS'
  if (os !== 'macos') {
    let arm = /arm64|aarch64/i.test(ua)
    try {
      const hints = await navigator.userAgentData?.getHighEntropyValues(['architecture','bitness'])
      if (hints?.bitness === '32') return
      if (hints?.architecture) arm = hints.architecture === 'arm'
    } catch { /* Some browsers restrict client hints. */ }
    if (!arm && !/x86_64|x64|Win64|amd64/i.test(ua)) return
    id += arm ? '-arm64' : '-x64'
    label = (os === 'windows' ? 'Windows' : 'Linux') + (arm ? ' ARM64' : ' x64')
  }
  const button = $('.download .button')
  button.href = document.querySelector('[data-os="'+id+'"]').href
  button.querySelector('span').textContent = 'Download for ' + label
  const icon = os === 'macos' ? $('#mac-icon') : os === 'windows' ? $('#win-icon') : null
  if (icon) button.querySelector('svg').replaceWith(icon.content.cloneNode(true))
}
selectDownload()
