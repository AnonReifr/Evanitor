/**
 * Met en ligne la version rangée par `npm run release` : npm run publish
 *
 * Les apps installées la trouvent en une journée, montrent ses nouveautés (resources/notes/<version>.md), et proposent « Update ».
 * Les annonces sont signées par ~/Android/janitor-creator-studio-updates.pem : l'app refuse tout le reste.
 * Le code part avec, tel qu'il est au dernier commit : GitHub montre README.md et sert la page des invitations (join/).
 * `npm run publish -- code` ne met à jour que le code et la page, sans nouvelle version.
 * GitHub ne montre la version qu'une fois tous ses fichiers arrivés.
 */
import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { GH, REPO, gh, page, readNotes } from './github.mjs'
import { announce, publicHex } from './sign.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const OUT = join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local/share'), 'janitor-creator-studio-updates')
const { login, id, repo, home } = page()
const has = (args) => { try { return gh(args) } catch { return null } }

const onlyCode = process.argv[2] === 'code'
const git = (args, cwd = ROOT) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28 })

// ───────────── Ce qui part, vérifié ─────────────
if (git(['status', '--porcelain'])) throw new Error('Des changements ne sont pas enregistrés dans Git : seul le dernier commit part.')
const source = readFileSync(join(ROOT, 'src-tauri/src/update/online.rs'), 'utf8')
if (!source.includes(`"${home}"`)) throw new Error('L’app cherche ses mises à jour sur un autre dépôt que celui-ci.')
const site = `https://${login.toLowerCase()}.github.io/${REPO}`
if (!readFileSync(join(ROOT, 'src-tauri/src/invite.rs'), 'utf8').includes(`"${site}/join/"`)) throw new Error('L’app fait des liens d’invitation vers une autre page que celle-ci.')
const ready = onlyCode ? null : prepare()
function prepare() {
  const { version, files } = JSON.parse(readFileSync(join(OUT, 'latest.json'), 'utf8'))
  if (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version !== version) throw new Error(`Les fichiers rangés sont ceux de la ${version}, pas ceux de ce code : relance npm run release.`)
  if (has(['release', 'view', `v${version}`, '--repo', repo])) throw new Error(`La version ${version} est déjà en ligne : prépare la suivante avec npm run release.`)
  const listed = {}
  for (const kind of ['appimage', 'deb', 'windows', 'apk']) {
    if (!files[kind]) throw new Error(`Il manque le fichier « ${kind} » : des gens ne pourraient plus se mettre à jour.`)
    const bytes = readFileSync(join(OUT, files[kind].name))
    if (createHash('sha256').update(bytes).digest('hex') !== files[kind].sha256) throw new Error(`${files[kind].name} est abîmé.`)
    listed[kind] = files[kind]
  }
  const key = createPrivateKey(readFileSync(join(homedir(), 'Android/janitor-creator-studio-updates.pem')))
  if (!source.includes(publicHex(key))) throw new Error('Cette clé n’est pas celle que l’app connaît.')
  const notes = readNotes(version)
  return { version, listed, notes, told: announce({ version, notes, files: listed, image: readFileSync(join(OUT, listed.appimage.name)), home, key }) }
}

// ───────────── Le code et la page ─────────────
if (!has(['api', `repos/${repo}`])) {
  gh(['repo', 'create', repo, '--public', '--disable-wiki', '--disable-issues', '--description', 'One app to write, test, publish and follow your Janitor AI characters. Windows, Linux and Android.'])
  console.log(`Dépôt créé : ${home}`)
}
const work = mkdtempSync(join(tmpdir(), `${REPO}-code-`))
try {
  // Seul le contenu part : l'historique de ce PC et le journal de travail restent ici.
  const copy = join(work, 'copy')
  git(['-c', 'credential.helper=', 'clone', '--quiet', '--depth', '1', `${home}.git`, copy])
  git(['rm', '-rq', '--ignore-unmatch', '.'], copy)
  git(['archive', '-o', join(work, 'code.tar'), 'HEAD', '--', '.', ':!docs/AVANCEMENT.txt'])
  execFileSync('tar', ['xf', join(work, 'code.tar'), '-C', copy])
  git(['add', '-Af'], copy)
  for (const name of git(['ls-files', '-z'], copy).split('\0').filter(Boolean)) {
    const text = readFileSync(join(copy, name), 'latin1')
    if (/\.(jks|keystore|pem|key|p12|pfx|db)$|(^|\/)(\.env.*|keystore\.properties)$/i.test(name) || /-----BEGIN [A-Z ]*PRIVATE KEY|\bgh[opsu]_[A-Za-z0-9]{30}|\bgithub_pat_[A-Za-z0-9]{20}/.test(text) || text.includes(homedir())) {
      throw new Error(`${name} contient une clé ou un chemin de ce PC : rien n’est parti.`)
    }
  }
  if (git(['status', '--porcelain'], copy)) {
    // L'adresse « noreply » de GitHub : la vraie adresse email n'apparaît jamais.
    const who = ['-c', `user.name=${login}`, '-c', `user.email=${id}+${login}@users.noreply.github.com`, '-c', 'commit.gpgsign=false']
    git([...who, 'commit', '--quiet', '-m', process.argv[3] ?? (onlyCode ? 'Code and page' : `Version ${ready.version}`)], copy)
    // gh garde la connexion et la donne à git lui-même : ce programme ne la voit pas.
    git(['-c', 'credential.helper=', '-c', `credential.helper=!'${GH}' auth git-credential`, 'push', '--quiet', 'origin', 'HEAD'], copy)
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}
if (!has(['api', `repos/${repo}/pages`])) {
  const branch = gh(['api', `repos/${repo}`, '--jq', '.default_branch']).trim()
  gh(['api', '-X', 'POST', `repos/${repo}/pages`, '--input', '-'], { input: JSON.stringify({ source: { branch, path: '/' } }) })
  console.log(`Page des invitations créée : ${site}/join/ (GitHub met une minute ou deux à la montrer)`)
}
if (onlyCode) {
  console.log(`Code et page à jour : ${home}`)
  process.exit()
}

// ───────────── La version ─────────────
const { version, listed, notes, told } = ready
const dir = mkdtempSync(join(tmpdir(), `${REPO}-`))
try {
  for (const [name, text] of Object.entries(told)) writeFileSync(join(dir, name), text)
  console.log(`Envoi de la version ${version}…`)
  gh(['release', 'create', `v${version}`, '--repo', repo, '--title', `Version ${version}`, '--notes', `${notes}\n\nInstalled apps show an Update button. To install it for the first time, see the [download page](${home}#readme).`, '--latest',
    ...Object.values(listed).map((f) => join(OUT, f.name)), ...Object.keys(told).map((name) => join(dir, name))])
} finally {
  rmSync(dir, { recursive: true, force: true })
}

// ───────────── Relu comme le ferait une app ─────────────
const seen = async () => (await Promise.all(Object.keys(told).map(async (name) => (await fetch(`${home}/releases/latest/download/${name}`)).text()))).join()
// GitHub met parfois quelques secondes à montrer une version neuve.
for (let i = 0; await seen() !== Object.values(told).join(); i++) {
  if (i === 24) throw new Error('Tout est envoyé, mais la page ne montre pas encore cette version : regarde-la dans quelques minutes.')
  await new Promise((r) => setTimeout(r, 5000))
}
for (const { name, size } of Object.values(listed)) {
  const res = await fetch(`${home}/releases/download/v${version}/${name}`, { method: 'HEAD' })
  if (!res.ok || Number(res.headers.get('content-length')) !== size) throw new Error(`${name} n’est pas arrivé entier.`)
}
console.log(`En ligne : ${home}`)
