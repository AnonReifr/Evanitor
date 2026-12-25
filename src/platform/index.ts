/**
 * Tout ce que l'interface demande au système passe par ici, jamais par Tauri directement.
 */
import type { Bridge, IpcEnvelope } from '@shared/ipc'
import { tauriBridge } from './tauri'

declare global {
  interface Window {
    /** Essais automatisés : l'interface tourne dans un navigateur, reliée au vrai moteur Rust. */
    bridge?: Bridge
    /** Bouton retour du téléphone : rend vrai si l'interface avait quelque chose à fermer. */
    __jcsBack?(): boolean
  }
}

/** Sur téléphone, ce qui n'existe que sur ordinateur (ComfyUI, mode de compatibilité) est caché. */
export const MOBILE = /android/i.test(navigator.userAgent)
export const WINDOWS = /windows nt/i.test(navigator.userAgent)
document.documentElement.classList.toggle('phone', MOBILE)
/** Branche le bouton retour du téléphone. Sans rien à fermer, le système met l'app de côté. */
export const onBack = (handler: () => boolean): void => { window.__jcsBack = handler }
/** Android et Windows servent les fichiers de l'app sur une adresse http locale ; Linux garde le protocole jcs://. */
const HTTP = window.bridge !== undefined || MOBILE || WINDOWS
const LOCAL = HTTP ? 'http://jcs.localhost/' : 'jcs://'
/** Adresse d'un fichier servi par l'app. */
export const localUrl = (path: string): string => LOCAL + path
/** Image à la bonne taille : une petite case ne charge pas le fichier entier. */
export const thumb = (src: string, width: number): string => (src.startsWith(LOCAL) ? `${src}?w=${width}` : src)

function toLocal<T>(value: T): T {
  if (typeof value === 'string') return (value.startsWith('jcs://') ? localUrl(value.slice(6)) : value) as T
  if (Array.isArray(value)) return value.map(toLocal) as T
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toLocal(v)])) as T
  return value
}

const inner = window.bridge ?? tauriBridge
async function invoke(ns: string, method: string, args: unknown[]): Promise<IpcEnvelope> {
  // Les liens d'une page perso reviennent à l'app par la même adresse que ses fichiers.
  const sent = HTTP && method === 'framePage' ? [String(args[0]).replaceAll('jcs://link/', localUrl('link/'))] : args
  const answer = await inner.invoke(ns, method, sent)
  return HTTP && answer.ok ? { ok: true, value: toLocal(answer.value) } : answer
}
export const bridge: Bridge = { invoke, on: (event, listener) => inner.on(event, HTTP ? (payload) => listener(toLocal(payload)) : listener) }
