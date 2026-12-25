/**
 * Prépare une nouvelle version : npm run release [-- patch | minor | major | same | 1.2.3]
 *
 * 1. change le numéro de version partout ;
 * 2. fabrique l'AppImage, le .deb, l'app Windows (un seul .exe, sans installation) et l'APK signé ;
 * 3. les range dans ~/.local/share/janitor-creator-studio-updates/, où `npm run publish` les prend.
 * latest.json est écrit en dernier : une fabrication ratée ne propose jamais rien.
 *
 * Rien n'est encore public. Une fois essayée, `npm run publish` met la version en ligne pour tout le monde.
 */
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { readNotes } from './github.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const ANDROID = process.env.ANDROID_HOME ?? join(homedir(), 'Android/Sdk')
const OUT = join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local/share'), 'janitor-creator-studio-updates')
const at = (...path) => join(ROOT, ...path)
// Ces programmes sont publics : le compilateur n'y écrit pas les chemins de ce PC.
process.env.RUSTC_WRAPPER = at('scripts/rustc-anonyme.sh')
const hide = `-ffile-prefix-map=${homedir()}=/build`
process.env.CFLAGS = `${process.env.CFLAGS ?? ''} ${hide}`.trim()
process.env.CXXFLAGS = `${process.env.CXXFLAGS ?? ''} ${hide}`.trim()

// ───────────── Numéro de version ─────────────
const old = JSON.parse(readFileSync(at('src-tauri/tauri.conf.json'), 'utf8')).version
const [major, minor, patch] = old.split('.').map(Number)
const step = process.argv[2] ?? 'patch'
const version = { major: `${major + 1}.0.0`, minor: `${major}.${minor + 1}.0`, patch: `${major}.${minor}.${patch + 1}`, same: old }[step] ?? step
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Version illisible : ${version}`)
const swap = (file, from, to) => {
  const text = readFileSync(at(file), 'utf8')
  if (!text.includes(from)) throw new Error(`${file} : « ${from} » introuvable`)
  writeFileSync(at(file), text.replace(from, to))
}
// Avant une longue fabrication : sans nouveautés écrites, la version ne pourrait pas être publiée.
readNotes(version)
if (version !== old) {
  swap('src-tauri/tauri.conf.json', `"version": "${old}"`, `"version": "${version}"`)
  swap('src-tauri/Cargo.toml', `version = "${old}"`, `version = "${version}"`)
  execFileSync('npm', ['version', version, '--no-git-tag-version', '--allow-same-version'], { cwd: ROOT, stdio: 'ignore' })
}
console.log(`Version ${old} → ${version}`)

// ───────────── Fabrication ─────────────
const run = (args, env = {}, [program, ...first] = ['npx', 'tauri']) => new Promise((done, failed) => {
  const child = spawn(program, [...first, ...args], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { log = (log + d).slice(-20_000) })
  child.on('exit', (code) => (code === 0 ? done() : failed(new Error(`tauri ${args.join(' ')} a échoué\n${log.slice(-4000)}`))))
})
const ndk = existsSync(join(ANDROID, 'ndk')) ? readdirSync(join(ANDROID, 'ndk')).sort().at(-1) : undefined
const phone = ndk && existsSync(at('src-tauri/gen/android/keystore.properties'))
// Dans un Ubuntu 22.04 isolé : fabriqués ici, ils demanderaient la glibc très récente de ce PC, et ne s'ouvriraient ni sur Mint, ni sur Debian.
console.log('AppImage et .deb…')
await run([], {}, [at('scripts/ubuntu.sh')])
const windows = process.env.PATH.split(':').some((dir) => existsSync(join(dir, 'x86_64-w64-mingw32-gcc')))
if (windows) {
  console.log('App Windows…')
  await run(['build', '--target', 'x86_64-pc-windows-gnu', '--no-bundle'])
} else console.log('Pas d’app Windows : mingw-w64 absent.')
if (phone) {
  console.log('APK…')
  await run(['android', 'build', '--apk', '--split-per-abi', '--target', 'aarch64'], { ANDROID_HOME: ANDROID, NDK_HOME: join(ANDROID, 'ndk', ndk), JAVA_HOME: process.env.JAVA_HOME ?? join(homedir(), 'Android/jdk') })
} else console.log('Pas d’APK : outils Android ou clé de signature absents.')

// ───────────── Rangement ─────────────
const ubuntu = join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'evanitor-ubuntu/target/release')
const bundle = join(ubuntu, 'bundle')
const name = `Evanitor_${version}`
const files = {
  appimage: join(bundle, 'appimage', `${name}_amd64.AppImage`), deb: join(bundle, 'deb', `${name}_amd64.deb`),
  ...(windows ? { windows: at('src-tauri/target/x86_64-pc-windows-gnu/release/janitor-creator-studio.exe') } : {}),
  ...(phone ? { apk: at('src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release.apk') } : {})
}
// Toujours les mêmes noms : l'adresse de téléchargement ne change jamais, et le .exe garde un nom juste après une mise à jour.
const names = { appimage: 'Evanitor.AppImage', deb: 'Evanitor.deb', windows: 'Evanitor.exe', apk: 'Evanitor.apk' }
// Cargo ne voit pas que le compilateur a changé : des morceaux d'une fabrication sans rustc-anonyme.sh peuvent resservir.
const library = at('src-tauri/target/aarch64-linux-android/release/libjcs_lib.so')
const linux = join(ubuntu, 'janitor-creator-studio')
for (const path of [linux, files.windows, phone && library]) {
  if (path && readFileSync(path).includes(homedir())) throw new Error(`${path} contient un chemin de ce PC. Efface le dossier « build » à côté de lui, puis relance.`)
}
// La plus vieille glibc visée : Ubuntu 22.04. Au-delà, l'app ne s'ouvrirait pas chez une partie des gens.
const newest = [...execFileSync('objdump', ['-T', linux], { encoding: 'utf8', maxBuffer: 1 << 28 }).matchAll(/GLIBC_2\.(\d+)/g)].reduce((most, [, n]) => Math.max(most, Number(n)), 0)
if (newest > 35) throw new Error(`L’app Linux demande la glibc 2.${newest} : elle doit marcher avec la 2.35.`)
mkdirSync(OUT, { recursive: true })
const listed = {}
for (const [kind, from] of Object.entries(files)) {
  copyFileSync(from, join(OUT, `${names[kind]}.part`))
  renameSync(join(OUT, `${names[kind]}.part`), join(OUT, names[kind]))
  const bytes = readFileSync(join(OUT, names[kind]))
  listed[kind] = { name: names[kind], size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
}
writeFileSync(join(OUT, 'latest.json.part'), JSON.stringify({ version, files: listed }, null, 2))
renameSync(join(OUT, 'latest.json.part'), join(OUT, 'latest.json'))
// Seulement les fichiers que ce programme a lui-même rangés pour une version d'avant. Ceux nommés « Janitor-Creator-Studio » restent : une app installée peut s'ouvrir de là.
const kept = new Set([...Object.values(names), 'latest.json'])
for (const file of readdirSync(OUT)) if (!kept.has(file) && /^(Janitor Creator Studio_|janitor-creator-studio-)\d+\.\d+\.\d+/.test(file)) rmSync(join(OUT, file))
console.log(`Prêt : ${OUT}\nPour tout le monde : npm run publish`)
