/** Une fausse page GitHub : la même forme d'adresses, un manifeste signé, des coupures quand je veux. */
import { createHash, generateKeyPairSync } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { announce, publicHex } from '../../scripts/sign.mjs'

export interface FakeUpdates {
  /** À mettre dans l'environnement de l'app. */
  env: { JCS_UPDATES: string; JCS_UPDATES_KEY: string }
  /** older : l'annonce de l'AppImage donne le bon numéro, mais la signature d'une version plus ancienne. */
  publish(version: string, kind: string, body: Buffer, how?: { forged?: boolean; damaged?: boolean; older?: boolean; notes?: string }): void
  /** Combien de fois l'app est venue voir. */
  looks: number
  /** Coupe le prochain téléchargement à la moitié. */
  cut: boolean
  /** Les fichiers demandés, avec leur en-tête Range. */
  asked: string[]
  close(): void
}
export async function fakeUpdates(): Promise<FakeUpdates> {
  const { privateKey } = generateKeyPairSync('ed25519')
  const forger = generateKeyPairSync('ed25519').privateKey
  const served = new Map<string, Buffer>()
  const server = createServer((req, res) => {
    const body = served.get(req.url!)
    if (req.url === '/releases/latest/download/update.json') fake.looks++
    if (!req.url!.endsWith('.json')) fake.asked.push(`${req.url} ${req.headers.range ?? ''}`.trim())
    if (!body) return void res.writeHead(404).end()
    // GitHub renvoie vers un autre domaine.
    if (!req.url!.startsWith('/files')) {
      served.set(`/files${req.url}`, body)
      return void res.writeHead(302, { location: `/files${req.url}` }).end()
    }
    const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? '')?.[1] ?? 0)
    const rest = body.subarray(from)
    res.writeHead(from ? 206 : 200, { 'content-length': rest.length })
    if (!fake.cut || req.url!.endsWith('.json')) return void res.end(rest)
    fake.cut = false
    res.write(rest.subarray(0, rest.length / 2), () => setTimeout(() => res.destroy(), 200))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const fake: FakeUpdates = {
    env: { JCS_UPDATES: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, JCS_UPDATES_KEY: publicHex(privateKey) },
    cut: false, asked: [], looks: 0,
    publish(version, kind, body, how = {}) {
      const name = `next-${kind}`
      const files = { [kind]: { name, size: body.length, sha256: createHash('sha256').update(body).digest('hex') } }
      const told = (v: string): Record<string, string> => announce({ version: v, notes: how.notes ?? '- Something new', files, ...(kind === 'appimage' ? { image: body } : {}), home: fake.env.JCS_UPDATES, key: how.forged ? forger : privateKey })
      served.clear()
      served.set(`/releases/download/v${version}/${name}`, how.damaged ? Buffer.concat([body.subarray(0, 4), Buffer.alloc(body.length - 4, 'x')]) : body)
      for (const [file, text] of Object.entries(told(version))) served.set(`/releases/latest/download/${file}`, Buffer.from(text))
      if (how.older) served.set('/releases/latest/download/latest.json', Buffer.from(told('0.0.1')['latest.json']!.replaceAll('0.0.1', version)))
    },
    close: () => { server.closeAllConnections(); server.close() }
  }
  return fake
}
