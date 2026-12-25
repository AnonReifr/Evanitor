/** La page de création de PixAI, réduite à ce que l'app y lit et y écrit. Relevée sur la vraie page, en visiteur, le 2026-12-24.
 * Comme la vraie : le modèle change les réglages proposés, debout et couché sont deux listes, la vitesse payante est cochée d'avance. */
const LIGHT = '00000001-1111-4222-8333-444444444444', OTHER = '00000002-1111-4222-8333-444444444444'
export const PIXAI_PAGE = `<!doctype html><meta charset="utf-8"><title>PixAI</title>
<style>body{margin:0;background:#f4f5f8;font:15px sans-serif;display:flex;height:100vh}main{flex:1;padding:40px}[data-testid]{width:360px;overflow:auto;padding:12px;background:#fff}.tiptap{min-height:60px;border:1px solid #ccc;padding:8px}#state{display:none}label{display:block}img{width:40px;height:40px}</style>
<main><div id="dock"><div class="tiptap" contenteditable="true"><p><br></p></div><button data-color="neutral" data-variant="ghost">+</button><button id="go" data-color="primary" data-variant="filled">Generate</button></div>
<p id="who"></p><button id="old">Old image</button><button id="new">New image</button><button id="zip">All as a zip</button></main>
<div data-testid="right-panel-scroll"></div><pre id="state"></pre>
<script>
const signed = () => document.cookie.includes('px=') && localStorage.getItem('api.pixai.art:token') === 'session-de-pixai-9876543210'
const S = { model: '2088487252071792482', count: '4', ratio: '3:5', wide: false, speed: 'high', advanced: false, negative: 'nsfw', steps: '28', cfg: '5', seed: '', helper: true, loras: [], made: 0, words: '' }
const SDXL = ['1861558740588989558', '1954632828118619567'], TALL = ['3:5', '1:1', '9:16', '3:4'], WIDE = ['5:3', '1:1', '16:9', '4:3']
const panel = document.querySelector('[data-testid]'), box = document.querySelector('.tiptap')
const radio = (group, value) => '<label><input type="radio" name="' + group + '" value="' + value + '"' + (S[group] === value ? ' checked' : '') + '>' + value + '</label>'
const tile = (id) => '<button role="checkbox" title="Soft light" data-id="' + id + '" aria-checked="' + S.loras.includes(id) + '"><img src="https://images-ng.pixai.art/images/thumb/' + id + '"></button>'
function note() {
  const sdxl = SDXL.includes(S.model), prompt = [...box.querySelectorAll('p')].map((p) => p.textContent).join('\\n') || box.innerText
  document.getElementById('state').textContent = JSON.stringify({ ...S, prompt: prompt.trim(), steps: sdxl ? S.steps : undefined, cfg: sdxl ? S.cfg : undefined })
}
function draw() {
  const sdxl = SDXL.includes(S.model)
  panel.innerHTML = ['2084181602237314823', '2088487252071792482', ...SDXL].map((m) => radio('model', m)).join('')
    + '<input aria-label="Search" placeholder="Search recipes"><input aria-label="Search" placeholder="Search">' + (S.words ? tile('${OTHER}') + tile('${LIGHT}') : '')
    + ['4', '1'].map((c) => radio('count', c)).join('') + (S.wide ? WIDE : TALL).map((r) => radio('ratio', r)).join('') + '<button id="turn">' + (S.wide ? 'Portrait' : 'Landscape') + '</button>'
    + '<button role="combobox">' + S.speed + '</button><input id="speed-hidden-input" aria-hidden="true" value="' + S.speed + '">'
    + '<span id="h">Prompt Helper</span><button role="switch" aria-labelledby="h" aria-checked="' + S.helper + '">x</button><button id="adv">Advanced</button>'
    + (S.advanced ? '<textarea>' + S.negative + '</textarea>' + (sdxl ? '<input type="range" min="1" max="50" value="' + S.steps + '" data-k="steps"><input type="range" min="1" max="15" step="0.1" value="' + S.cfg + '" data-k="cfg">' : '') + '<input aria-label="Seed" value="' + S.seed + '">' : '')
  panel.querySelectorAll('input[type=radio]').forEach((r) => { r.onchange = () => { S[r.name] = r.value; draw() } })
  panel.querySelector('#turn').onclick = () => { S.ratio = (S.wide ? TALL : WIDE)[(S.wide ? WIDE : TALL).indexOf(S.ratio)]; S.wide = !S.wide; draw() }
  panel.querySelector('#adv').onclick = () => { S.advanced = !S.advanced; draw() }
  panel.querySelector('#speed-hidden-input').onchange = (e) => { if (['high', 'low'].includes(e.target.value)) S.speed = e.target.value; draw() }
  panel.querySelector('[role=switch]').onclick = () => { S.helper = !S.helper; draw() }
  panel.querySelectorAll('[aria-label=Search]')[1].oninput = (e) => { const words = e.target.value; setTimeout(() => { S.words = words; draw() }, 300) }
  // Sans compte, une LoRA emmène à l'inscription.
  panel.querySelectorAll('[role=checkbox]').forEach((t) => { t.onclick = () => { if (!signed()) return void (location.href = '/generator/image?showSignUpModal=1'); const id = t.dataset.id; S.loras = S.loras.includes(id) ? S.loras.filter((x) => x !== id) : [...S.loras, id]; draw() } })
  const area = panel.querySelector('textarea'), seed = panel.querySelector('[aria-label=Seed]')
  if (area) area.oninput = () => { S.negative = area.value; note() }
  if (seed) seed.oninput = () => { S.seed = seed.value; note() }
  panel.querySelectorAll('[data-k]').forEach((r) => { r.oninput = () => { S[r.dataset.k] = r.value; note() } })
  note()
}
box.addEventListener('input', note)
function who() {
  document.body.dataset.signed = signed() ? 'yes' : 'no'
  document.getElementById('who').innerHTML = signed() ? 'Hello' : '<button id="login">Sign in</button>'
  if (!signed()) document.getElementById('login').onclick = () => { document.cookie = 'px=session-de-pixai-cookie; path=/; max-age=9999999; secure'; localStorage.setItem('api.pixai.art:token', 'session-de-pixai-9876543210'); who() }
}
document.getElementById('go').onclick = () => { S.made++; note() }
const save = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click() }
const paint = (w, h, name) => { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').fillStyle = '#c66'; c.getContext('2d').fillRect(0, 0, w, h); c.toBlob((b) => save(b, name)) }
document.getElementById('old').onclick = () => paint(100, 100, 'old.png')
document.getElementById('new').onclick = () => paint(160, 90, 'new.png')
document.getElementById('zip').onclick = () => save(new Blob(['PK archive']), 'all.zip')
draw(); who()
</script>`
