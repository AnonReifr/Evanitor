/** Le dépôt public : le code, la page et les versions. gh garde la connexion, ce projet n'en voit rien. */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/** Le dépôt s'appelait « janitor-creator-studio » jusqu'à la 0.16.0. Ne jamais recréer ce nom : GitHub y renvoie encore les apps installées. */
export const REPO = 'Evanitor'
const MINE = join(homedir(), '.local/share/janitor-creator-studio-tools/gh')
export const GH = existsSync(MINE) ? MINE : 'gh'

export const gh = (args, options = {}) => execFileSync(GH, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 26, ...options })
export function page() {
  let me
  try { me = JSON.parse(gh(['api', 'user', '--jq', '{login, id}'])) } catch { throw new Error(`GitHub n’est pas connecté sur ce PC. Lance d’abord : ${GH} auth login`) }
  return { ...me, repo: `${me.login}/${REPO}`, home: `https://github.com/${me.login}/${REPO}` }
}
/** Les nouveautés que l'app montre avant « Update » : écrites à la main, en anglais, pour chaque version. */
export function readNotes(version) {
  const file = resolve(import.meta.dirname, `../resources/notes/${version}.md`)
  const notes = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
  if (!notes || notes.length > 4000) throw new Error(`Écris les nouveautés de la version ${version} dans resources/notes/${version}.md (moins de 4000 caractères).`)
  return notes
}
