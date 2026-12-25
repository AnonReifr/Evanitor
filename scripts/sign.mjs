/** Les deux annonces d'une version, signées par la même clé : update.json (Windows, Android, .deb et anciennes apps) et latest.json (AppImage, module de Tauri). */
import { createHash, createPublicKey, sign } from 'node:crypto'

const publicOf = (key) => createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-32)
export const publicHex = (key) => publicOf(key).toString('hex')

/** Signature minisign d'un fichier. Son commentaire, signé lui aussi, dit la version : une vieille app ne se fait pas passer pour neuve. */
export function minisign(bytes, version, key) {
  const id = publicOf(key).subarray(0, 8)
  const signature = sign(null, createHash('blake2b512').update(bytes).digest(), key)
  const comment = `version:${version}`
  const lines = ['untrusted comment: Janitor Creator Studio', Buffer.concat([Buffer.from('ED'), id, signature]).toString('base64'), `trusted comment: ${comment}`, sign(null, Buffer.concat([signature, Buffer.from(comment)]), key).toString('base64')]
  return Buffer.from(`${lines.join('\n')}\n`).toString('base64')
}
/** files : { apk: { name, size, sha256 }, … } ; image : les octets de l'AppImage. */
export function announce({ version, notes, files, image, home, key }) {
  const signed = JSON.stringify({ version, notes, files })
  return {
    'update.json': JSON.stringify({ signed, signature: sign(null, Buffer.from(signed), key).toString('base64') }),
    ...(image ? { 'latest.json': JSON.stringify({ version, notes, platforms: { 'linux-x86_64': { signature: minisign(image, version, key), url: `${home}/releases/download/v${version}/${files.appimage.name}` } } }) } : {})
  }
}
