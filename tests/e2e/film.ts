/** Filme l'écran de l'essai, à sa vraie vitesse, avec un rond là où je clique. Pour montrer une transition ; rien n'est filmé sans JCS_FILM. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { page, wait, work } from './harness'

const OUT = process.env.JCS_FILM
export async function film(name: string, scene: () => Promise<void>): Promise<void> {
  if (!OUT) return scene()
  const dir = join(work, `film-${name}`), shots: { file: string; at: number }[] = []
  mkdirSync(dir, { recursive: true })
  await page.evaluate(() => {
    const dot = document.createElement('div')
    dot.id = 'film-dot'
    dot.style.cssText = 'position:fixed;z-index:99999;width:26px;height:26px;margin:-13px;border-radius:50%;background:#fff8;border:2px solid #fff;pointer-events:none;opacity:0'
    document.body.append(dot)
    addEventListener('pointerdown', (e) => {
      dot.style.left = `${e.clientX}px`; dot.style.top = `${e.clientY}px`
      dot.animate([{ opacity: 1 }, { opacity: 1 }, { opacity: 0 }], 450)
    }, true)
  })
  const line = await page.context().newCDPSession(page)
  line.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const file = join(dir, `${shots.length}.jpg`)
    writeFileSync(file, Buffer.from(data, 'base64'))
    shots.push({ file, at: metadata.timestamp! })
    void line.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined)
  })
  await line.send('Page.startScreencast', { format: 'jpeg', quality: 90, everyNthFrame: 1 })
  await scene()
  await wait(700)
  await line.send('Page.stopScreencast')
  await page.evaluate(() => document.getElementById('film-dot')?.remove())
  // Une image reste affichée jusqu'à la suivante.
  const list = shots.map((s, i) => `file '${s.file}'\nduration ${Math.max(0.001, (shots[i + 1]?.at ?? s.at + 0.7) - s.at).toFixed(4)}`)
  writeFileSync(join(dir, 'list.txt'), [...list, `file '${shots.at(-1)!.file}'`].join('\n'))
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-vf', 'fps=60,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', join(OUT, `${name}.mp4`)])
}
