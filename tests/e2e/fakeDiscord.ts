/** Un faux Discord : la même prise locale, les mêmes messages (https://docs.discord.com/developers/topics/rpc). */
import { mkdirSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'

export interface Activity { details?: string; state?: string; party?: { id: string; size: [number, number] }; secrets?: { join: string }; buttons?: { label: string; url: string }[] }
export class FakeDiscord {
  /** Ce que mes amis voient ; null si rien. */
  shown: Activity | null = null
  clientId = ''
  subscribed: string[] = []
  /** Tout ce que l'app a envoyé, en clair. */
  heard = ''
  private server: Server | undefined
  private socket: Socket | undefined
  private readonly path: string
  constructor(run: string) {
    mkdirSync(run, { recursive: true, mode: 0o700 })
    this.path = join(run, 'discord-ipc-0')
  }
  async open(): Promise<void> {
    rmSync(this.path, { force: true })
    this.server = createServer((socket) => {
      this.socket = socket
      let bytes = Buffer.alloc(0)
      socket.on('error', () => undefined)
      socket.on('close', () => { this.shown = null; this.socket = undefined })
      socket.on('data', (more: Buffer) => {
        bytes = Buffer.concat([bytes, more])
        while (bytes.length >= 8 && bytes.length >= 8 + bytes.readUInt32LE(4)) {
          const size = bytes.readUInt32LE(4), text = bytes.subarray(8, 8 + size).toString()
          this.take(bytes.readUInt32LE(0), text)
          bytes = bytes.subarray(8 + size)
        }
      })
    })
    await new Promise<void>((done) => this.server!.listen(this.path, done))
  }
  get connected(): boolean { return this.socket !== undefined }
  /** Discord se ferme. */
  close(): void {
    this.socket?.destroy()
    this.server?.close()
  }
  /** Je clique « Rejoindre » sous une invitation. */
  join(secret: string): void { this.send({ cmd: 'DISPATCH', evt: 'ACTIVITY_JOIN', data: { secret }, nonce: null }) }
  private send(body: object): void {
    const text = Buffer.from(JSON.stringify(body)), head = Buffer.alloc(8)
    head.writeUInt32LE(1, 0)
    head.writeUInt32LE(text.length, 4)
    this.socket?.write(Buffer.concat([head, text]))
  }
  private take(kind: number, text: string): void {
    this.heard += text
    const body = JSON.parse(text) as { client_id?: string; cmd?: string; evt?: string; nonce?: string; args?: { activity?: Activity | null } }
    if (kind === 0) {
      this.clientId = body.client_id!
      return this.send({ cmd: 'DISPATCH', evt: 'READY', data: { v: 1 }, nonce: null })
    }
    if (body.cmd === 'SUBSCRIBE') this.subscribed.push(body.evt!)
    if (body.cmd === 'SET_ACTIVITY') {
      const next = body.args?.activity ?? null
      // La vraie règle : jamais un bouton et une place en même temps.
      if (next?.buttons && next.secrets) return this.send({ cmd: 'SET_ACTIVITY', evt: 'ERROR', data: { code: 5005, message: 'secrets cannot currently be sent with buttons' }, nonce: body.nonce })
      this.shown = next
    }
    this.send({ cmd: body.cmd, evt: null, data: {}, nonce: body.nonce })
  }
}
