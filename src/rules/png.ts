/** Morceaux PNG : juste de quoi glisser un texte dans une carte de personnage. */
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const b of bytes) c = TABLE[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
/** Ajoute un morceau tEXt juste avant la fin du fichier (IEND, 12 octets). Le texte doit être en latin1. */
export function addPngText(png: Uint8Array, keyword: string, value: string): Uint8Array {
  if (png[0] !== 0x89 || png[1] !== 0x50 || png.length < 20) throw new Error('Not a PNG file.')
  const body = Uint8Array.from(`tEXt${keyword}\0${value}`, (c) => c.charCodeAt(0))
  const chunk = new Uint8Array(body.length + 8)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, body.length - 4)
  chunk.set(body, 4)
  view.setUint32(body.length + 4, crc32(body))
  const out = new Uint8Array(png.length + chunk.length)
  out.set(png.subarray(0, png.length - 12))
  out.set(chunk, png.length - 12)
  out.set(png.subarray(png.length - 12), png.length - 12 + chunk.length)
  return out
}
