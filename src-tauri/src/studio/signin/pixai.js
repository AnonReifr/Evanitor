// Remplit la page de création de PixAI avec ce que je demande (a). Ne clique jamais sur son bouton Generate : c'est à moi.
// Chaque réglage est relu après coup ; ce qui n'a pas pris est rendu dans « missing », pour me le dire.
// WebKit oublie parfois la mémoire de ce script entre deux lectures : l'état est écrit dans la page, qui ne se remplit donc jamais deux fois.
const J = (globalThis.__jcs ??= {}), mark = document.documentElement.dataset
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const panel = () => document.querySelector('[data-testid=right-panel-scroll]')
const editor = () => document.querySelector('.tiptap[contenteditable=true]')
const plain = (text) => text.replace(/\s+/g, ' ').trim()
/** Le bouton qui dépense : le seul bouton plein du cadre où j'écris. */
function go() {
  for (let up = editor()?.parentElement; up && up !== document.body; up = up.parentElement) {
    const found = up.querySelector('button[data-color=primary][data-variant=filled]')
    if (found) return found
  }
  return null
}
const radio = (value) => [...panel().querySelectorAll('input[type=radio]')].find((r) => r.value === value)
async function pick(value) {
  const found = radio(value)
  if (!found) return false
  if (!found.checked) found.click()
  for (let i = 0; i < 10 && !radio(value)?.checked; i++) await wait(100)
  return radio(value)?.checked === true
}
function put(field, value) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, String(value))
  field.dispatchEvent(new Event('input', { bubbles: true }))
  field.dispatchEvent(new Event('change', { bubbles: true }))
}
const named = (text, q = 'button') => [...panel().querySelectorAll(q)].find((b) => b.innerText.trim() === text)

// « jcsLeaving » : je viens de demander une page neuve, celle-ci ne compte plus.
if (mark.jcsLeaving || !editor() || !panel() || !go()) return { form: false }
if (!J.ears) {
  J.ears = true
  document.addEventListener('click', (e) => { if ((e.isTrusted || a.test) && go()?.contains(e.target)) mark.jcsPressed = 'yes' }, true)
}
/** Sans compte, la page se remplit aussi, mais rien ne s'y crée. */
const guest = [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Sign in')
if (!a.id) return { form: true }
if (mark.jcsFilled !== a.id) {
  const missing = []
  delete mark.jcsPressed
  // Le modèle d'abord : les autres réglages dépendent de lui.
  if (!(await pick(a.model))) missing.push(`model “${a.title}”`)
  await wait(900)

  const box = editor()
  box.focus()
  getSelection().selectAllChildren(box)
  document.execCommand('insertText', false, a.prompt)
  await wait(200)
  if (plain(editor().innerText) !== plain(a.prompt)) missing.push('prompt')

  if (!(await pick(a.count >= 4 ? '4' : '1')) || ![1, 4].includes(a.count)) missing.push('number of images (PixAI makes 1 or 4 at a time)')
  if (!radio(a.ratio)) {
    // Debout et couché sont deux listes : ce bouton passe de l'une à l'autre.
    (named('Landscape') ?? named('Portrait'))?.click()
    await wait(500)
  }
  if (!(await pick(a.ratio))) missing.push(`format ${a.ratio}`)

  // « High Priority » coûte 1000 crédits de plus et PixAI le coche d'avance : la vitesse gratuite à la place.
  const speed = () => [...panel().querySelectorAll('[id$=hidden-input]')].find((i) => ['high', 'turbo', 'low'].includes(i.value))
  if (speed()?.value === 'high') { put(speed(), 'low'); await wait(300) }
  if (speed()?.value !== 'low' && speed()?.value !== 'turbo') missing.push('Low Priority (High Priority costs 1000 credits more)')

  if (!panel().querySelector('[aria-label=Seed]')) { named('Advanced')?.click(); await wait(800) }
  const negative = panel().querySelector('textarea')
  if (negative && a.negative) put(negative, a.negative)
  if (a.negative && negative?.value !== a.negative) missing.push('negative prompt')
  const [steps, cfg] = [...panel().querySelectorAll('input[type=range]')]
  for (const [name, field, value] of [['steps', steps, a.steps], ['CFG', cfg, a.cfg]]) {
    if (value == null) continue
    if (field) put(field, value)
    await wait(80)
    if (Number(field?.value) !== value) missing.push(name)
  }
  const seed = panel().querySelector('[aria-label=Seed]')
  if (seed) put(seed, a.seed ?? '')
  if (a.seed != null && seed?.value !== String(a.seed)) missing.push('seed')

  // Son aide réécrit mes mots : elle s'éteint.
  const helper = () => [...panel().querySelectorAll('[role=switch]')].find((s) => /prompt helper/i.test((s.getAttribute('aria-labelledby') ?? '').split(' ').map((id) => document.getElementById(id)?.innerText ?? '').join(' ')))
  if (helper()?.getAttribute('aria-checked') === 'true') { helper().click(); await wait(200) }
  if (helper()?.getAttribute('aria-checked') !== 'false') missing.push('Prompt Helper, to turn off if you want your exact words')

  // Sans compte, cliquer une LoRA emmène à l'inscription.
  for (const l of a.loras) {
    let taken = false
    if (!guest && !a.careful && l.thumb) {
      const search = [...panel().querySelectorAll('input[aria-label=Search]')].at(-1)
      if (search) put(search, l.title)
      // Le bon se reconnaît à son image, jamais à son nom : beaucoup se ressemblent.
      const tile = () => [...panel().querySelectorAll('[role=checkbox]')].find((t) => t.querySelector('img')?.src.endsWith(l.thumb))
      for (let i = 0; i < 15 && !tile(); i++) await wait(200)
      if (tile()?.getAttribute('aria-checked') === 'false') tile().click()
      for (let i = 0; i < 10 && tile()?.getAttribute('aria-checked') !== 'true'; i++) await wait(100)
      taken = tile()?.getAttribute('aria-checked') === 'true'
    }
    if (!taken) missing.push(guest ? `LoRA “${l.title}” (sign in, then click Fill again)` : `LoRA “${l.title}”`)
    else if (l.strength !== 1) missing.push(`strength ${l.strength} for “${l.title}”`)
  }
  const mine = go()
  mine.style.outline = '3px solid #f2645a'
  mine.style.outlineOffset = '3px'
  mark.jcsMissing = JSON.stringify(missing)
  mark.jcsFilled = a.id
}
return { form: true, guest, filled: mark.jcsFilled, missing: JSON.parse(mark.jcsMissing), pressed: mark.jcsPressed === 'yes' }
