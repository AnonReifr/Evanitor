/** Un faux Tensor.Art : leur API « openworks », avec leur vraie liste d'outils et leurs vrais refus. Aucun crédit n'est jamais dépensé par un essai. */
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { png } from './fakeComfy.mjs'

export const KEY = 'ak_tensor_essai0123456789abcdef', NEXT_KEY = 'ak_tensor_autre-essai-fedcba98765'
export const XL = '757279507095956705', OLD = '600423083519508503', RAIN = '661652545330040294', FLUX_LORA = '748896321212879001', QWEN_LORA = '748896321212879002', H3_LORA = '748896321212879003', KREA_LORA = '748896321212879004'
/** Le modèle de départ de l'app. */
export const WAI = '990778216270553015'
export const KREA = '1015578945501842388'
interface Input { type: string; value: unknown }
interface Tool { name: string; inputs: { type: string; schema?: { properties?: Record<string, { enum?: unknown[] }> } }[]; estimatedCost: string }
interface Options extends Record<string, unknown> { width: number; height: number; loras?: { modelId: string; weight: number }[] }
interface Body { toolName: string; inputs: Input[]; confirmedQuote?: string }
interface Job { id: string; body: Body; status: string }
const TOOLS = (JSON.parse(readFileSync(join(import.meta.dirname, '../../src-tauri/src/studio/tensor.json'), 'utf8')) as { data: { tools: Tool[] } }).data.tools
const MODELS: Record<string, { name: string; family: string; steps: number; cfg: number }> = {
  [WAI]: { name: 'WAI-illustrious v17', family: 'Illustrious', steps: 25, cfg: 6 },
  [KREA]: { name: 'Krea 2 Turbo', family: 'KREA_2', steps: 8, cfg: 1 },
  [XL]: { name: 'Harbor Light XL 2', family: 'SDXL', steps: 28, cfg: 5 },
  [OLD]: { name: 'Sample Toon v1.0', family: 'SD1.5', steps: 20, cfg: 7 }
}
const LORAS: Record<string, { name: string; family: string }> = { [RAIN]: { name: 'Rainy Glass v3', family: 'SDXL' }, [FLUX_LORA]: { name: 'Clay', family: 'FLUX' }, [QWEN_LORA]: { name: 'Ink Edit', family: 'Qwen' }, [H3_LORA]: { name: 'Slow Pan', family: 'H3' }, [KREA_LORA]: { name: 'Paper Lantern', family: 'KREA_2' } }
/** Ces familles partagent leurs LoRA, chez eux aussi. */
const group = (family: string): string => (['SDXL', 'Illustrious', 'Pony', 'NoobAI'].includes(family) ? 'SDXL' : family)
const quoted = (name: string): boolean => /^community_|^image_edit_qwen|2video_minimax/.test(name)

export class FakeTensor {
  keys = [KEY]
  jobs: Job[] = []
  /** Chaque demande de création reçue, refusée ou non. */
  created: Body[] = []
  quotes: Body[] = []
  /** Mes images de départ, reçues chez eux. */
  uploads: Buffer[] = []
  /** Ma clé partie ailleurs que vers leur API. */
  leaked = 0
  /** S'ajoute au prix d'un modèle de la communauté. */
  dearer = 0
  /** Dit aussi le prix des outils qui ne l'exigent pas ; les vidéos coûtent alors à la seconde. */
  exact = false
  poor = false
  busy = false
  fail = false
  hold = false
  /** Reçoit la demande, la compte, puis coupe avant de répondre. */
  drop = false
  broken = false
  private agreed = new Set<string>()
  private constructor(private server: Server, readonly url: string) {}
  static async start(): Promise<FakeTensor> {
    let me: FakeTensor
    const server = createServer((req, res) => void me.answer(req, res))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    me = new FakeTensor(server, `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    return me
  }
  stop(): void {
    this.server.closeAllConnections()
    this.server.close()
  }
  /** Ce qui a été payé. */
  get images(): number { return this.jobs.length }
  get last(): Body { return this.created.at(-1)! }
  get options(): Options { return this.last.inputs.at(-1)!.value as Options }

  /** Comme chez eux : le bon nombre d'entrées, dans l'ordre, et des choix qui existent. */
  private wrong(body: Body): string | null {
    const tool = TOOLS.find((t) => t.name === body.toolName)
    if (!tool) return 'tool not found'
    if (body.inputs.map((i) => i.type).join() !== tool.inputs.map((i) => i.type).join()) return `invalid inputs for ${tool.name}`
    for (const [i, input] of body.inputs.entries()) {
      const { value } = input, known = tool.inputs[i]!.schema?.properties
      const good = { STRING: typeof value === 'string', INTEGER: Number.isInteger(value), FILE: typeof value === 'string' && value.startsWith('http'), ARRAY: Array.isArray(value), OBJECT: typeof value === 'object' && value !== null }[input.type]
      if (!good) return `input ${i} is not ${input.type}`
      if (known && input.type === 'OBJECT') for (const [k, v] of Object.entries(value as object)) if (!known[k] || (known[k].enum && !known[k].enum.includes(v))) return `invalid ${k}`
    }
    const community = body.toolName.startsWith('community_'), model = MODELS[body.inputs[1]?.value as string]
    if (community && !model) return 'checkpoint is not available'
    const family = community ? model!.family : /^image_edit_qwen/.test(body.toolName) ? 'Qwen' : /2video_minimax/.test(body.toolName) ? 'H3' : ''
    if (!family) return null
    for (const l of (body.inputs.at(-1)!.value as Options).loras ?? []) {
      if (!LORAS[l.modelId]) return 'model is not a LoRA'
      if (group(LORAS[l.modelId]!.family) !== group(family)) return 'LoRA does not match the checkpoint'
    }
    return null
  }
  private price(body: Body): number {
    const options = body.inputs.at(-1)!.value as Options
    if (body.toolName.endsWith('_ltx23')) return this.exact ? 3 * Number(body.inputs.at(-1)!.value) : 15
    return quoted(body.toolName) ? Math.round((1 + 0.3 * (options.loras?.length ?? 0) + this.dearer) * 100) / 100 : Number(TOOLS.find((t) => t.name === body.toolName)!.estimatedCost)
  }

  private async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url!, this.url), key = req.headers['echo-access-key'], chunks: Buffer[] = []
    // Leur serveur envoie son JSON sous le nom de text/plain.
    const send = (status: number, body: unknown): void => { res.writeHead(status, { 'content-type': 'text/plain' }).end(JSON.stringify(body)) }
    const good = (data: unknown): void => send(200, { code: '0', message: '', data })
    for await (const c of req) chunks.push(c as Buffer)
    const bytes = Buffer.concat(chunks)
    if (url.pathname.startsWith('/media/') || url.pathname.startsWith('/put/')) {
      if (key || req.headers.authorization) this.leaked++
      if (req.method === 'PUT') { this.uploads.push(bytes); return void res.writeHead(200).end() }
      if (this.broken) return void res.writeHead(503).end()
      if (url.pathname.endsWith('.mp4')) return void res.writeHead(200, { 'content-type': 'video/mp4' }).end(Buffer.from('000000186674797069736f6d'.padEnd(120, '0'), 'hex'))
      return void res.writeHead(200, { 'content-type': 'image/png' }).end(png(224, 296, url.pathname))
    }
    if (req.method !== 'POST') return send(404, { code: 5, message: 'Not Found' })
    if (url.pathname === '/tool/list') return good({ tools: TOOLS })
    if (!this.keys.includes(String(key))) return send(401, { code: 16, message: 'failed to get user by access key: access key not found' })
    const body = JSON.parse(bytes.toString()) as Body
    if (url.pathname === '/file/upload') return good({ uploadUrl: `${this.url}/put/${this.uploads.length}`, displayUrl: `${this.url}/shown/${this.uploads.length}.png`, accessUrl: `${this.url}/access/${this.uploads.length}.png` })
    if (url.pathname === '/task/query') {
      const job = this.jobs.find((j) => (body as unknown as { taskIds: string[] }).taskIds.includes(j.id))
      if (!job) return good({ tasks: [] })
      if (!this.hold) job.status = job.status === 'WAITING' ? 'PROCESSING' : this.fail ? 'EXCEPTION' : 'FINISH'
      const media = (n: string): object => ({ type: 'FILE', value: { url: `${this.url}/media/${job.id}${n}` } })
      const outputs = job.body.toolName.includes('video') ? [media('.mp4')] : job.body.toolName === 'background_remover' ? [media('-mask.png'), media('-cut.png')] : [media('.png')]
      return good({ tasks: [{ id: job.id, status: job.status, ...(job.status === 'FINISH' ? { outputs } : {}), ...(job.status === 'EXCEPTION' ? { message: 'out of memory' } : {}) }] })
    }
    const wrong = this.wrong(body)
    if (url.pathname === '/task/quote') {
      this.quotes.push(body)
      if (wrong) return send(400, { code: 3, message: wrong })
      if (!quoted(body.toolName) && !this.exact) return send(400, { code: 3, message: 'quote is not supported for this tool' })
      const confirmation = `accord-${this.quotes.length}`, options = body.inputs.at(-1)!.value as Options, model = MODELS[String(body.inputs[1]?.value)]
      this.agreed.add(confirmation)
      return good({ credits: this.price(body), confirmation, ...(body.toolName === 'text2video_minimax_h3' ? { detail: { loras: (options.loras ?? []).map((l) => ({ name: LORAS[l.modelId]!.name })) } } : {}), ...(model ? { imageDetail: { checkpoint: { name: model.name }, baseModelFamily: model.family, steps: model.steps, cfgScale: model.cfg, loras: (options.loras ?? []).map((l) => ({ name: LORAS[l.modelId]!.name })) } } : {}) })
    }
    if (url.pathname !== '/task') return send(404, { code: 5, message: 'Not Found' })
    this.created.push(body)
    if (this.busy) return send(429, { code: 8, message: 'too many requests' })
    if (this.poor) return send(400, { code: 9, message: 'insufficient credits' })
    if (wrong) return send(400, { code: 3, message: wrong })
    if (quoted(body.toolName) && !this.agreed.delete(String(body.confirmedQuote))) return send(400, { code: 9, message: 'quote required' })
    const job: Job = { id: String(8000 + this.jobs.length), body, status: 'WAITING' }
    this.jobs.push(job)
    if (this.drop) return void req.socket.destroy()
    return good({ task: { id: job.id, status: job.status } })
  }
}
