import { useEffect, type ReactNode } from 'react'
import { Copy, LogOut, Send, Trash2, Users } from 'lucide-react'
import type { SharedPrompt } from '@shared/types'
import { nameOf } from '@rules/create'
import { api } from '@/platform/api'
import { attempt, copyText, refresh, removeLater, useHidden } from '@/lib/state'
import { useTeams } from '@/lib/team'
import { dayOf } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Choice, More } from '@/components/common'
import { Together, useShared } from '@/components/Together'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { shareMine, takePrompt, useBoards, useCreate } from './store'

const SEEN = 'jcs.prompts.seen'
/** Sous le prompt : qui l'a partagé, quand, et avec quoi. */
const facts = (p: SharedPrompt): string => [
  p.own ? 'You' : p.by, dayOf(p.at), p.model && nameOf(p, p.model), p.loras?.length ? `${p.loras.length} ${p.loras.length === 1 ? 'LoRA' : 'LoRAs'}` : '', p.steps ? `${p.steps} steps` : ''
].filter(Boolean).join(' · ')

function Row({ p, mine, onUse, onRemove }: { p: SharedPrompt; mine: boolean; onUse(): void; onRemove(): void }): ReactNode {
  const words = [p.tags, p.prompt].filter(Boolean).join(',\n')
  return (
    <li className="glass-2 flex items-center gap-1 rounded-[16px] pr-1.5">
      <button type="button" title="Use this prompt and its settings" onClick={onUse} className="min-w-0 flex-1 rounded-[16px] px-3.5 py-2.5 text-left hover:bg-hover">
        <span className="line-clamp-2 text-sm text-heading [overflow-wrap:anywhere]">{p.prompt || 'No words, only settings'}</span>
        <span className="mt-1 block truncate text-xs text-faint">{facts(p)}</span>
      </button>
      <More plain label="Actions for this prompt" items={[
        words !== '' && { label: 'Copy prompt', icon: Copy, run: () => copyText(words, 'Prompt copied.') },
        mine && { label: 'Delete', icon: Trash2, danger: true, run: onRemove }
      ]} />
    </li>
  )
}

/** Les prompts passés entre amis : le mien part d'un clic, les leurs se reprennent d'un clic. */
function Shared({ phone }: { phone: boolean }): ReactNode {
  const { open, board } = useShared(), boards = useBoards(), teams = useTeams((s) => s.teams), hidden = useHidden(), written = useCreate((s) => s.settings.prompt.trim() !== '')
  const now = boards.find((b) => b.id === board) ?? boards[0], team = teams.find((t) => t.id === now?.id), guest = team?.role === 'friend'
  const close = (): void => useShared.setState({ open: false })
  const list = now?.prompts.filter((p) => !hidden.has(p.id)) ?? []
  // Mon groupe naît à la première ouverture : « Invite a friend » a besoin de lui. Pas quand j'arrive chez un ami.
  const empty = open && boards.length === 0 && board === ''
  useEffect(() => { if (empty) void attempt(() => api.prompts.mine()).then(() => refresh('prompts')) }, [empty])
  const named = (id: string): string => { const t = teams.find((x) => x.id === id); return t?.role === 'friend' ? `@${t.owner}’s prompts` : 'My prompts' }
  return (
    <Dialog open={open} onOpenChange={(on) => useShared.setState({ open: on })}>
      <DialogContent className="flex max-h-[84vh] flex-col sm:max-w-xl">
        <DialogHeader><DialogTitle className="text-xl">Shared prompts</DialogTitle><DialogDescription>Click one to use it, with its settings.</DialogDescription></DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" aria-label="Share my prompt" disabled={!written || team?.status === 'ended'} title={written ? undefined : 'Write a prompt first'} onClick={() => { if (now) useShared.setState({ board: now.id }); void shareMine() }}><Send />{phone ? 'Share mine' : 'Share my prompt'}</Button>
          {now && <Together kind="prompts" id={now.id} />}
          {boards.length > 1 && <Choice label="Group" className="ml-auto min-w-0" value={now!.id} options={boards.map((b) => [b.id, named(b.id)] as const)} onChange={(id) => useShared.setState({ board: id })} />}
          {guest && now && <Button size={boards.length < 2 ? 'sm' : 'icon-sm'} variant="ghost" aria-label="Leave" title={`Leave ${named(now.id)}`} className={cn(boards.length < 2 && 'ml-auto')} onClick={() => removeLater([now.id], `You left ${named(now.id)}. They keep them.`, async () => { await api.prompts.leave(now.id); useShared.setState({ board: '' }); refresh('prompts') })}><LogOut />{boards.length < 2 && 'Leave'}</Button>}
        </div>
        <ul aria-label="Shared prompts" className="grid min-h-0 flex-1 auto-rows-min gap-2 overflow-y-auto">
          {list.map((p) => <Row key={p.id} p={p} mine={p.own || !guest} onUse={() => { close(); void takePrompt(p) }} onRemove={() => removeLater([p.id], 'Prompt deleted.', async () => { await api.prompts.remove(now!.id, p.id); refresh('prompts') })} />)}
        </ul>
        {list.length === 0 && <p className="pb-2 text-sm text-muted-foreground">Nothing here yet. Share the prompt you wrote, or “Share prompt” from the “⋯” of an image.</p>}
      </DialogContent>
    </Dialog>
  )
}
/** Sous le prompt, à côté de ses tags. Un point : un ami a partagé quelque chose depuis ma dernière visite. */
export function SharedPill({ className, phone }: { className: string; phone: boolean }): ReactNode {
  const open = useShared((s) => s.open), boards = useBoards()
  const newest = boards.flatMap((b) => b.prompts).filter((p) => !p.own).reduce((most, p) => (p.at > most ? p.at : most), '')
  useEffect(() => { if (open && newest) localStorage.setItem(SEEN, newest) }, [open, newest])
  const fresh = !open && newest > (localStorage.getItem(SEEN) ?? '')
  return (
    <>
      <button type="button" aria-label={fresh ? 'Shared prompts, new ones' : 'Shared prompts'} onClick={() => useShared.setState({ open: true })} className={cn(className, 'relative text-muted-foreground hover:text-heading')}><Users className="size-4" />{!phone && 'Shared'}{fresh && <i aria-hidden className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-primary" />}</button>
      <Shared phone={phone} />
    </>
  )
}
