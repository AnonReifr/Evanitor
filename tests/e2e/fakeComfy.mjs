/**
 * Un faux ComfyUI : mêmes adresses, mêmes refus et mêmes messages que le vrai (0.49), sans carte graphique.
 * Importé par les essais, ou lancé comme programme (--port, --output-directory) à la place de celui de ce PC.
 * Dans le prompt : « all black » sort noir, « too heavy » manque de mémoire au-dessus de 0,8 MP, « take your time » attend state.go.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { deflateSync } from 'node:zlib'

const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
const chunk = (type, body) => { const t = Buffer.concat([Buffer.from(type), body]), out = Buffer.alloc(t.length + 8); out.writeUInt32BE(body.length); t.copy(out, 4); out.writeUInt32BE(crc(t), t.length + 4); return out }
/** Une image dont les couleurs dépendent du texte donné ; notes : ses textes PNG. */
export function png(width, height, from, notes = {}) {
  const h = createHash('sha1').update(String(from)).digest(), black = from === 'black', raw = Buffer.alloc(height * (width * 3 + 1))
  for (let y = 0; y < height && !black; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (width * 3 + 1) + 1 + x * 3, near = Math.hypot(x / width - 0.5, y / height - 0.4) < 0.24, t = y / height
      for (let c = 0; c < 3; c++) raw[at + c] = near ? 200 - h[c + 6] / 4 : 40 + (h[c] * (1 - t) + h[c + 3] * t) * 0.6
    }
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), ...Object.entries(notes).map(([k, v]) => chunk('tEXt', Buffer.from(`${k}\0${v}`, 'latin1'))), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))])
}
const MODELS = ['hosekiLustrousmixAnima_animaV10.safetensors', 'waiIllustrious_v14.safetensors']
const LORAS = ['anima-turbo-lora-v0.2(1).safetensors', 'Nyantatat2.safetensors', 'MoriiMee_Anima_epoch_10.safetensors', 'SushiSpin_Anima_v2.safetensors', 'S1_Dramatic Lighting Anima_V2.safetensors', 'inkwash_illustrious.safetensors', 'mystery.safetensors', 'glow_anima.safetensors', 'rain_anima.safetensors']
const RATIOS = ['1:1 (Square)', '3:2 (Photo)', '4:3 (Standard)', '16:9 (Widescreen)', '21:9 (Ultrawide)', '2:3 (Portrait Photo)', '3:4 (Portrait Standard)', '9:16 (Portrait Widescreen)']
const known = {
  UNETLoader: { unet_name: MODELS }, CLIPLoader: { clip_name: ['qwen_3_06b_base.safetensors'] }, VAELoader: { vae_name: ['qwen_image_vae.safetensors', 'other_vae.safetensors'] },
  CLIPNegPip: {}, LoraLoader: { lora_name: LORAS }, ImpactWildcardEncode: {}, CLIPTextEncode: {}, ResolutionSelector: { aspect_ratio: RATIOS }, EmptySD3LatentImage: {}, EmptyLatentImage: {},
  KSampler: { sampler_name: ['euler', 'euler_ancestral', 'dpmpp_2m'], scheduler: ['simple', 'normal', 'karras'] }, VAEDecode: {}, VAEEncode: {}, SaveImage: {}, LoadImage: {}, ImageScale: {}, CheckpointLoaderSimple: { ckpt_name: ['x.safetensors'] }
}
const info = (name) => ({ input: { required: Object.fromEntries(Object.entries(known[name]).map(([k, v]) => [k, [v, {}]])) }, name })
function sizeOf(graph) {
  const latent = Object.values(graph).find((n) => /^Empty/.test(n.class_type))?.inputs ?? Object.values(graph).find((n) => n.class_type === 'ImageScale')?.inputs ?? { width: 512, height: 512 }
  const pick = Object.values(graph).find((n) => n.class_type === 'ResolutionSelector')?.inputs
  if (!Array.isArray(latent.width) || !pick) return [latent.width, latent.height]
  const [a, b] = pick.aspect_ratio.split(' ')[0].split(':').map(Number), unit = Math.sqrt((pick.megapixels * 1024 * 1024) / (a * b)), round = (n) => Math.round(n / pick.multiple) * pick.multiple
  return [round(a * unit), round(b * unit)]
}

/** state : ce qui a été reçu, et de quoi changer son comportement en route. */
export function fakeComfy(out, { save } = {}) {
  const state = { prompts: [], posts: [], uploads: [], pace: 25, go: false, history: {}, missing: new Set(), running: null, pending: [], dirs: {}, previews: 0 }
  const sockets = new Set()
  const frame = (kind, body) => { const n = body.length, head = n < 126 ? Buffer.from([0x80 | kind, n]) : n < 65536 ? Buffer.from([0x80 | kind, 126, n >> 8, n & 255]) : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | kind; b[1] = 127; b.writeBigUInt64BE(BigInt(n), 2); return b })(); for (const s of sockets) s.write(Buffer.concat([head, body])) }
  const say = (type, data) => frame(1, Buffer.from(JSON.stringify({ type, data })))
  const wait = (ms) => new Promise((done) => setTimeout(done, ms))
  let counter = 0
  async function work() {
    if (state.running) return
    for (let job; (job = state.pending.shift());) {
      state.running = job
      job.stopped = false
      const { id, prompt } = job, start = Date.now(), text = JSON.stringify(prompt), messages = [['execution_start', { prompt_id: id, timestamp: start }]]
      say('execution_start', { prompt_id: id })
      const steps = Object.values(prompt).find((n) => n.class_type === 'KSampler')?.inputs.steps ?? 10, [w, h] = sizeOf(prompt)
      const small = png(48, Math.round((48 * h) / w), text)
      for (let step = 1; step <= steps && !job.stopped; step++) {
        await wait(state.pace)
        while (text.includes('take your time') && step > 2 && !state.go && !job.stopped && !existsSync(join(out, '..', 'go'))) await wait(30)
        say('progress', { value: step, max: steps, prompt_id: id, node: '12' })
        const head = Buffer.alloc(8); head.writeUInt32BE(1); head.writeUInt32BE(2, 4)
        frame(2, Buffer.concat([head, small]))
        state.previews++
      }
      const end = (status, outputs, last) => { messages.push(last); state.history[id] = { prompt: [job.n, id, prompt, { client_id: job.client }, ['14']], outputs, status: { status_str: status, completed: status === 'success', messages } }; state.running = null; say(last[0], { prompt_id: id }) }
      if (job.stopped) { end('error', {}, ['execution_interrupted', { prompt_id: id }]); continue }
      if (text.includes('too heavy') && w * h > 800_000) { end('error', {}, ['execution_error', { prompt_id: id, node_type: 'KSampler', exception_type: 'torch.OutOfMemoryError', exception_message: 'CUDA out of memory. Tried to allocate 2.00 GiB', traceback: ['  File "sample.py", line 1\n'] }]); continue }
      const { filename_prefix } = Object.values(prompt).find((n) => n.class_type === 'SaveImage').inputs, [folder, name] = filename_prefix.includes('/') ? filename_prefix.split('/') : ['', filename_prefix]
      mkdirSync(join(out, folder), { recursive: true })
      const filename = `${name}_${String(++counter).padStart(5, '0')}_.png`
      writeFileSync(join(out, folder, filename), png(w, h, text.includes('all black') ? 'black' : text.replaceAll(filename_prefix, ''), { prompt: JSON.stringify(prompt).replace(/[^\x20-\x7e]/g, '?') }))
      end('success', { 14: { images: [{ filename, subfolder: folder, type: 'output' }] } }, ['execution_success', { prompt_id: id, timestamp: Date.now() }])
    }
  }
  const drop = (ids) => { state.pending = state.pending.filter((j) => !ids.includes(j.id)) }
  function refusal(graph) {
    const gone = Object.entries(graph).find(([, n]) => !known[n.class_type] || state.missing.has(n.class_type))
    if (gone) return { error: { type: 'missing_node_type', message: `Node '${gone[1].class_type}' not found.`, details: `Node ID '#${gone[0]}'`, extra_info: { node_id: gone[0], class_type: gone[1].class_type } }, node_errors: {} }
    for (const [id, n] of Object.entries(graph)) for (const [k, v] of Object.entries(n.inputs)) {
      if (Array.isArray(v) && !graph[v[0]]) return { error: { type: 'invalid_prompt', message: `Broken link: ${id}.${k}`, details: '', extra_info: {} }, node_errors: {} }
      const list = known[n.class_type][k]
      if (list && !Array.isArray(v) && !list.includes(v)) return { error: { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation', details: '', extra_info: {} }, node_errors: { [id]: { class_type: n.class_type, dependent_outputs: ['14'], errors: [{ type: 'value_not_in_list', message: 'Value not in list', details: `${k}: '${v}' not in [...]`, extra_info: { input_name: k, received_value: v } }] } } }
    }
    return null
  }
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), [, one, two] = url.pathname.split('/').map(decodeURIComponent)
    const json = (v, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v))
    if (req.method === 'GET') {
      if (one === 'system_stats') return json({ system: { comfyui_version: '0.49.2' }, devices: [{ name: 'fake', vram_total: 16e9, vram_free: 12e9 }] })
      if (one === 'object_info') return json(known[two] && !state.missing.has(two) ? { [two]: info(two) } : {})
      if (one === 'embeddings') return json(['easynegative'])
      if (one === 'internal') return json(state.dirs)
      if (one === 'queue') return json({ queue_running: state.running ? [[state.running.n, state.running.id, {}, {}, []]] : [], queue_pending: state.pending.map((j) => [j.n, j.id, {}, {}, []]) })
      if (one === 'history') return json(two ? (state.history[two] ? { [two]: state.history[two] } : {}) : state.history)
      if (one === 'view') {
        const path = join(out, url.searchParams.get('subfolder') ?? '', url.searchParams.get('filename') ?? '')
        return existsSync(path) ? res.writeHead(200, { 'content-type': 'image/png' }).end(readFileSync(path)) : res.writeHead(404).end()
      }
      return res.writeHead(404).end()
    }
    const parts = []
    req.on('data', (c) => parts.push(c)).on('end', () => {
      const body = Buffer.concat(parts)
      if (one === 'upload') { state.uploads.push(body.length); return json({ name: `up_${state.uploads.length}.png`, subfolder: '', type: 'input' }) }
      const sent = JSON.parse(body.toString() || '{}')
      if (one === 'prompt') {
        const no = refusal(sent.prompt)
        if (no) return json(no, 400)
        const id = `p${state.prompts.push(sent)}-${process.pid}`
        state.pending.push({ id, n: state.prompts.length, prompt: sent.prompt, client: sent.client_id })
        save?.(state)
        json({ prompt_id: id, number: state.prompts.length, node_errors: {} })
        return void work()
      }
      state.posts.push({ path: url.pathname, body: sent })
      save?.(state)
      if (one === 'queue') { if (sent.delete) drop(sent.delete); if (sent.clear) state.pending = [] }
      if (one === 'interrupt' && state.running && (!sent.prompt_id || sent.prompt_id === state.running.id)) state.running.stopped = true
      json({})
    })
  })
  server.on('upgrade', (req, socket) => {
    const key = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`)
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket)).on('error', () => sockets.delete(socket)).on('data', () => undefined)
  })
  return {
    state, server, files: () => readdirSync(join(out, 'JanitorStudio')),
    listen: (port = 0) => new Promise((done) => server.listen(port, '127.0.0.1', () => done(server.address().port))),
    /** Comme si je fermais ComfyUI d'un coup : tout ce qu'il savait est perdu. */
    die: () => new Promise((done) => { state.pending = []; if (state.running) state.running.stopped = true; state.history = {}; for (const s of sockets) s.destroy(); server.close(() => done()); server.closeAllConnections() })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const after = (name) => process.argv[process.argv.indexOf(name) + 1], note = process.env.FAKE_COMFY_NOTE
  const save = (state) => { if (note) writeFileSync(note, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), prompts: state.prompts, posts: state.posts })) }
  const one = fakeComfy(after('--output-directory'), { save })
  save(one.state)
  const past = process.env.FAKE_COMFY_PAST
  if (past && existsSync(past)) one.state.history = JSON.parse(readFileSync(past, 'utf8'))
  await one.listen(Number(after('--port')))
}
