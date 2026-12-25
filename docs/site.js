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
    "$ uth docs search 'scope|progress' --balanced --limit 2","  wiki/release.md:24  Staging test required.\n  wiki/checks.md:8    Staging test passed.",
    "$ uth review initiative coding covered","  silent · no additional work",
    "Check the requirement and its evidence before suggesting more work. Initiative advice never runs an action."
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
      el.textContent = line
      screenBox.append(el)
      if (!motion.matches) el.animate([{opacity:0},{opacity:1}],{duration:250,delay:i*35,fill:'backwards'})
    })
    $('#hint').textContent = lines.at(-1)
  })
})
document.querySelector('[data-task]').click()

document.querySelectorAll('.copy').forEach(box => {
  const copy = box.querySelector('button')
  const code = box.querySelector('code')
  let reset
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(code.textContent)
      copy.textContent = 'Copied!'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      copy.textContent = 'Selected'
    }
    clearTimeout(reset)
    reset = setTimeout(() => copy.textContent = 'Copy',2000)
  }
})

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
  const below = innerHeight - button.bottom
  const above = below < menu.scrollHeight + 16 && button.top > below
  menu.classList.toggle('above', above)
  menu.style.setProperty('--room', Math.max(145, (above ? button.top : below) - 16) + 'px')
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
