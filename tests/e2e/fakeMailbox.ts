/** Un relais Nostr sur cette machine : garde la dernière lettre de chaque adresse, comme les vrais, et refuse ce qu'ils refusent. */
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'

interface Event { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string; sig: string }
const slot = (e: Event): string => `${e.pubkey}:${e.kind}:${e.tags.find(([k]) => k === 'd')?.[1]}`

export class FakeMailbox {
  readonly kept = new Map<string, Event>()
  readonly refused: string[] = []
  received = 0
  private server!: Server
  private readonly clients = new Map<Duplex, string[]>()
  /** lag : jusqu'à combien de millisecondes il traîne, au hasard, avant d'entendre ou de répondre. L'ordre reste le même. */
  constructor(private readonly lag = 0) {}
  get url(): string { return `ws://127.0.0.1:${(this.server.address() as AddressInfo).port}` }
  /** Tout ce qu'il pourrait lire. */
  get all(): string { return JSON.stringify([...this.kept.values()]) }
  /** Les lettres encore pleines. */
  get full(): Event[] { return [...this.kept.values()].filter((e) => e.content !== '') }

  async start(): Promise<void> {
    this.server = createServer()
    this.server.on('upgrade', (req, socket: Duplex) => {
      const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
      this.clients.set(socket, [])
      const gone = (): void => void this.clients.delete(socket)
      socket.on('close', gone).on('error', gone)
      let held = Buffer.alloc(0), whole = '', free = 0
      const later = (run: () => void): void => {
        if (!this.lag) return run()
        free = Math.max(Date.now(), free) + Math.random() * this.lag
        setTimeout(() => { if (!socket.destroyed) run() }, free - Date.now())
      }
      socket.on('data', (data: Buffer) => {
        held = Buffer.concat([held, data])
        for (;;) {
          if (held.length < 6) return
          let size = held[1]! & 127, at = 2
          if (size === 126) { size = held.readUInt16BE(2); at = 4 } else if (size === 127) { if (held.length < 14) return; size = Number(held.readBigUInt64BE(2)); at = 10 }
          if (held.length < at + 4 + size) return
          const op = held[0]! & 15, last = (held[0]! & 128) !== 0, mask = held.subarray(at, at + 4), body = Buffer.from(held.subarray(at + 4, at + 4 + size))
          for (let i = 0; i < body.length; i++) body[i]! ^= mask[i % 4]!
          held = held.subarray(at + 4 + size)
          if (op === 8) { socket.end(); return }
          if (op === 9) { this.frame(socket, 10, body); continue }
          if (op > 2) continue
          whole += body.toString()
          if (last) { const text = whole; whole = ''; later(() => this.hear(socket, text)) }
        }
      })
    })
    await new Promise<void>((done) => this.server.listen(0, '127.0.0.1', done))
  }
  stop(): void {
    for (const s of this.clients.keys()) s.destroy()
    this.server.close()
  }
  private frame(to: Duplex, op: number, body: Buffer): void {
    const head = body.length < 126 ? Buffer.from([128 | op, body.length]) : body.length < 65536 ? Buffer.from([128 | op, 126, body.length >> 8, body.length & 255]) : Buffer.concat([Buffer.from([128 | op, 127]), ((b) => { b.writeBigUInt64BE(BigInt(body.length)); return b })(Buffer.alloc(8))])
    to.write(Buffer.concat([head, body]))
  }
  private say(to: Duplex, message: unknown[]): void { this.frame(to, 1, Buffer.from(JSON.stringify(message))) }
  private hear(from: Duplex, text: string): void {
    const [what, second, third] = JSON.parse(text) as [string, never, { authors: string[] }]
    if (what === 'REQ') {
      this.clients.set(from, third.authors)
      for (const e of this.kept.values()) if (third.authors.includes(e.pubkey)) this.say(from, ['EVENT', second, e])
      this.say(from, ['EOSE', second])
      return
    }
    if (what !== 'EVENT') return
    const e = second as Event, id = createHash('sha256').update(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content])).digest('hex')
    const old = this.kept.get(slot(e))
    this.received++
    const why = id !== e.id || !/^[0-9a-f]{128}$/.test(e.sig) ? 'invalid: bad id' : text.length > 65_536 ? 'invalid: event too large' : e.created_at > Date.now() / 1000 + 900 ? 'invalid: too far in the future'
      : !e.tags.some(([k]) => k === 'expiration') ? 'invalid: this test wants an expiration' : old && old.created_at >= e.created_at ? 'replaced: have newer event' : ''
    if (why) { this.refused.push(why); return this.say(from, ['OK', e.id, false, why]) }
    this.kept.set(slot(e), e)
    this.say(from, ['OK', e.id, true, ''])
    for (const [to, authors] of this.clients) if (to !== from && authors.includes(e.pubkey)) this.say(to, ['EVENT', 'team', e])
  }
}
