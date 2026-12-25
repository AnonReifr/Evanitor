import { useEffect, useState, type ReactNode } from 'react'
import { releaseConflict } from '@rules/analysis'
import { UUID_RE } from '@rules/bio'
import { generateScript } from '@rules/script'
import { composePersonality, pasteSheet } from '@rules/sheet'
import { api } from '@/platform/api'
import { attempt, copyText, useBot, useBots, useEditor } from '@/lib/state'
import { formatDate } from '@/lib/format'
import { ActionButton, Field, Issue, Panel } from '@/components/common'
import { DateField } from '@/components/Pickers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useBioHtml } from './useBioHtml'

/** Outil « Copy and export » : chaque champ à copier, et les fichiers dans Téléchargements. */
export function Export(): ReactNode {
  const bot = useBot()
  const messages = useEditor((s) => s.messages)
  const { html } = useBioHtml(false)
  const save = (task: () => Promise<string>) => async (): Promise<void> => {
    await useEditor.getState().flush()
    await attempt(task, (path) => `Saved: ${path}`)
  }
  const copies: [string, string][] = [
    ['Title', bot.title], ['Chat name', bot.chatName], ['Tags', [...bot.tags, ...bot.customTags].join(', ')], ['Personality', composePersonality(bot)], ['Scenario', bot.scenario],
    ['Initial message', messages[0]?.content ?? ''], ['Example dialogs', bot.exampleDialogs], ['Bio', html], ['Script', generateScript(bot.script)], ['Whole sheet', pasteSheet(bot, messages, html)]
  ]
  return (
    <Panel title="Copy and export">
      <h3 className="mb-2 text-sm text-white">Copy</h3>
      <div className="flex flex-wrap gap-2">
        {copies.map(([label, value]) => <Button key={label} size="sm" variant="secondary" disabled={!value.trim()} onClick={() => void copyText(value, `${label}: copied.`)}>{label}</Button>)}
      </div>
      <h3 className="mt-5 mb-2 text-sm text-white">Save to Downloads</h3>
      <div className="flex flex-wrap gap-2">
        <ActionButton size="sm" variant="secondary" action={save(() => api.exports.zip(bot.id))}>ZIP</ActionButton>
        <ActionButton size="sm" variant="secondary" action={save(() => api.exports.sheet(bot.id))}>Sheet .txt</ActionButton>
        <ActionButton size="sm" variant="secondary" action={save(() => api.exports.json(bot.id))}>JSON</ActionButton>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">The perso folder is never included.</p>
    </Panel>
  )
}

/** Outil « Planning and link ». Tout s'enregistre en quittant le champ. */
export function Planning(): ReactNode {
  const bot = useBot()
  const patch = useEditor((s) => s.patch)
  const bots = useBots()
  const [uuid, setUuid] = useState(bot.janitorId ?? '')
  useEffect(() => { setUuid(bot.janitorId ?? '') }, [bot.janitorId])
  const conflict = bot.status === 'publie' ? null : releaseConflict(bot, bots.data ?? [])
  const wrong = uuid.trim() !== '' && !UUID_RE.test(uuid.trim())
  return (
    <Panel title="Planning and link">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Planned release" htmlFor="planned"><DateField id="planned" label="Planned release" value={bot.plannedAt?.slice(0, 10) ?? ''} onChange={(day) => patch({ plannedAt: day ? `${day}T12:00:00.000Z` : null })} /></Field>
        <Field label="Bot UUID on Janitor" htmlFor="uuid" hint={wrong ? 'This isn’t a UUID.' : 'Filled in by the app. Paste one only if the link is missing.'}>
          <Input id="uuid" value={uuid} aria-invalid={wrong} placeholder="xxxxxxxx-xxxx-…" onChange={(e) => setUuid(e.target.value)} onBlur={() => {
            const next = uuid.trim().toLowerCase()
            if (UUID_RE.test(next) && next !== bot.janitorId) patch({ janitorId: next, checklist: { ...bot.checklist, created: true, uuid: true } })
          }} />
        </Field>
        <Field label="Attitude" htmlFor="attitude" hint="Used to compare your bots in Statistics."><Input id="attitude" value={bot.attitude} placeholder="tsundere, denial, dominant…" onChange={(e) => patch({ attitude: e.target.value })} /></Field>
        <Field label="Avatar style" htmlFor="avatar-style"><Input id="avatar-style" value={bot.avatarStyle} placeholder="dark and saturated" onChange={(e) => patch({ avatarStyle: e.target.value })} /></Field>
      </div>
      {conflict && <ul className="mt-3"><Issue level="warning">Less than 2 days from “{conflict.title}” ({formatDate(conflict.publishedAt ?? conflict.plannedAt)}).</Issue></ul>}
    </Panel>
  )
}
