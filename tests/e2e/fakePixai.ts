/** Un faux PixAI, fidèle à sa documentation : mêmes chemins, mêmes refus. Aucun crédit n'est jamais dépensé par un essai. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { png } from './fakeComfy.mjs'

export const GOOD_KEY = 'cle-pixai-de-test-0123456789abcdef'
export const NEXT_KEY = 'autre-cle-pixai-de-test-fedcba9876543210'
interface Task { id: string; body: Record<string, unknown>; status: string; asked: number; at: string }
const thumbOf = (n: number): string => `0000000${n}-1111-4222-8333-444444444444`

export class FakePixai {
  /** Les clés acceptées. */
  keys = [GOOD_KEY]
  tasks: Task[] = []
  /** Chaque demande de création reçue, refusée ou non. */
  created: Record<string, unknown>[] = []
  gets: { path: string; at: number; auth: boolean }[] = []
  /** Les images et miniatures : ma clé ne doit jamais y partir. */
  leaked = 0
  /** Combien attendent déjà chez PixAI, venues d'ailleurs. */
  elsewhere = 0
  maxLoras = 3
  poor = false
  /** Garde les images en route. */
  hold = false
  /** Reçoit la demande, la compte, puis coupe avant de répondre. */
  drop = false
  /** N'annonce pas l'image tout de suite : 404 à la première question. */
  late = true
  /** Les images ne se téléchargent pas. */
  broken = false
  private constructor(private server: Server, readonly url: string) {}
  static async start(): Promise<FakePixai> {
    let me: FakePixai
    const server = createServer((req, res) => void me.answer(req, res))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    me = new FakePixai(server, `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    return me
  }
  stop(): void {
    this.server.closeAllConnections()
    this.server.close()
  }
  /** Ce qui a été payé. */
  get images(): number { return this.tasks.reduce((n, t) => n + Number(t.body.batchSize), 0) }

  private async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url!, this.url), send = (status: number, body: unknown): void => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }
    const auth = req.headers.authorization ?? '', known = this.keys.some((k) => auth === `Bearer ${k}`)
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    if (url.pathname.startsWith('/media/') || url.pathname.startsWith('/images/thumb/')) {
      if (auth) this.leaked++
      if (this.broken && url.pathname.startsWith('/media/')) return void res.writeHead(503).end()
      const [w, h] = (url.searchParams.get('s') ?? '64x64').split('x').map(Number)
      return void res.writeHead(200, { 'content-type': 'image/png' }).end(png(w!, h!, url.pathname))
    }
    if (req.method === 'GET') this.gets.push({ path: url.pathname, at: Date.now(), auth: known })
    if (url.pathname === '/v2/generation-model/search') {
      if (auth && !known) return send(401, { message: 'invalid token', code: 40100001 })
      const lora = url.searchParams.get('usageType') === 'LORA', words = (url.searchParams.get('keyword') ?? '').toLowerCase(), base = url.searchParams.get('loraBaseModelTypes')
      const one = (n: number, title: string, type: string, on: string[] = [], blur = false): object => ({ id: String(900 + n), title, type, usageType: lora ? 'LORA' : 'MODEL', loraBaseModelTypes: on, latestAvailableVersionId: String(7000 + n), flag: { shouldBlur: blur }, media: { thumbnailUrl: `https://images-ng.pixai.art/images/thumb/${thumbOf(n)}` } })
      const all = lora
        ? [one(1, 'Soft Rain', 'MMDIT26B_LORA', ['MMDIT26B_MODEL']), one(2, 'Neon Night', 'MMDIT26B_LORA', ['MMDIT26B_MODEL']), one(3, 'Paper Craft', 'MMDIT26B_LORA', ['MMDIT26B_MODEL'], true), one(4, 'Film Grain', 'MMDIT26B_LORA', ['MMDIT26B_MODEL']), one(5, 'Old Ink', 'SDXL_LORA', ['SDXL_MODEL'])]
        : [one(6, 'Lantern XL', 'SDXL_MODEL'), one(7, 'A talking model', 'CHAT_MODEL'), one(8, 'A film model', 'VIDEO_MODEL')]
      return send(200, { data: (all as { title: string; loraBaseModelTypes: string[] }[]).filter((m) => m.title.toLowerCase().includes(words) && (!base || m.loraBaseModelTypes.includes(base))), hasMore: false })
    }
    if (!known) return send(401, { message: 'invalid token', code: 40100001 })
    if (req.method === 'POST' && url.pathname === '/v2/image/create') {
      const body = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
      this.created.push(body)
      const refuse = (code: string, message: string): void => send(403, { defined: true, code, status: 403, message })
      if (this.poor) return refuse('INSUFFICIENT_BALANCE', 'Insufficient balance')
      if (((body.loras as unknown[] | undefined)?.length ?? 0) > this.maxLoras) return refuse('LORA_NUM_EXCEEDED', 'Lora num exceeded')
      if (this.elsewhere + this.tasks.filter((t) => t.status === 'waiting').length >= 10) return refuse('WAITING_NUM_EXCEEDED', 'Waiting num exceeded')
      const task: Task = { id: String(5000 + this.tasks.length), body, status: 'waiting', asked: 0, at: new Date().toISOString() }
      this.tasks.push(task)
      if (this.drop) return void req.socket.destroy()
      return send(200, { id: task.id, status: 'waiting', createdAt: task.at, updatedAt: task.at })
    }
    const task = this.tasks.find((t) => url.pathname === `/v2/task/${t.id}`)
    if (!task || (this.late && task.asked++ === 0)) return send(404, { defined: true, code: 'NOT_FOUND', status: 404, message: 'Task not found' })
    if (!this.hold) task.status = task.status === 'waiting' ? 'running' : 'completed'
    const n = Number(task.body.batchSize), seed = String(task.body.seed ?? 424242), size = task.body.aspectRatio === '1:1' ? '256x256' : '192x256'
    return send(200, {
      id: task.id, status: task.status, createdAt: task.at, updatedAt: task.at, startedAt: task.at, endAt: new Date(Date.parse(task.at) + 12_300).toISOString(), paidQuota: 1200 * n,
      outputs: task.status === 'completed' ? { mediaIds: Array.from({ length: n }, (_, i) => `${task.id}${i}`), mediaUrls: Array.from({ length: n }, (_, i) => `${this.url}/media/${task.id}-${i}.png?s=${size}`), seed } : {}
    })
  }
}
