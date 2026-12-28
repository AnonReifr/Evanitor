import { useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { create } from 'zustand'
import { toast } from 'sonner'
import { UserPlus, Users } from 'lucide-react'
import type { Team, TeamKind, TeamPerson } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, copyText, go, refresh, useEditor } from '@/lib/state'
import { others, tellPlace, useTeam } from '@/lib/team'
import { cn } from '@/lib/utils'
import { ActionButton } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { CopyIcon, useCopied } from './Morph'

/** Les prompts partagés, ouverts par-dessus Create. board : le groupe montré. */
export const useShared = create<{ open: boolean; board: string }>(() => ({ open: false, board: '' }))

/** L'avatar Janitor d'une personne ; sa première lettre si elle n'en a pas. */
function Face({ person, className = 'size-7' }: { person: TeamPerson; className?: string }): ReactNode {
  return (
    <span title={person.me ? `${person.name} (you)` : person.name} className={cn('grid shrink-0 place-items-center overflow-hidden rounded-full border-2 border-sheet bg-well text-xs font-bold text-heading', className)}>
      {person.avatar ? <img src={person.avatar} alt={person.name} className="size-full object-cover" /> : person.name.charAt(0).toUpperCase()}
    </span>
  )
}
/** Qui écrit dans ce champ en ce moment. of : le partage ; sans lui, la fiche ouverte. bare : les visages seuls. */
export function Writers({ field, of, bare = false }: { field: string; of?: string; bare?: boolean }): ReactNode {
  const open = useEditor((s) => s.bot?.id), id = of ?? open
  const here = others(useTeam(id)).filter((p) => p.field === field)
  if (here.length === 0) return null
  return <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="flex -space-x-1.5">{here.map((p) => <Face key={p.id} person={p} className="size-6" />)}</span>{!bare && (here.length === 1 ? `${here[0]!.name} is here` : `${here.length} people are here`)}</span>
}

const STATUS: Record<Team['status'], string> = { connecting: 'Connecting…', online: '', away: 'Away', offline: 'Offline', ended: 'No longer shared' }
/** Ce que je propose à un ami, selon ce que je partage. */
const OFFER: Record<TeamKind, string> = {
  bot: 'Send this link: your friend clicks it and lands on this character. You both write in it, and only you can publish. Your keys, account and perso images stay here.',
  lorebook: 'Send this link: your friend clicks it and lands on this lorebook. You both write its entries; its settings, scripts and Publish stay yours.',
  prompts: 'Send this link: your friend clicks it, and you pass each other prompts with their settings. Your images stay here, and nothing goes without a click.'
}
const HELP: Record<TeamKind, string> = { bot: 'You both write in it. Only the owner can publish.', lorebook: 'You both write its entries. Its settings and Publish belong to the owner.', prompts: 'You pass each other prompts, with their settings.' }
/** Où en est ce que j'écris quand l'autre n'est pas là. */
function waits(team: Team): string {
  if (team.status === 'ended') return ''
  if (team.role === 'friend' && team.status !== 'online') return team.status === 'away'
    ? `@${team.owner} isn’t here. Keep going: your changes wait, encrypted, and reach them when they open Evanitor.` : 'You’re offline. Keep going: it all goes out when you’re back.'
  return `You don’t have to be here at the same time: changes wait for the other person, encrypted, on free public relays, for up to 60 days.${team.kind === 'bot' ? ' New images wait until you’re both here.' : ''}${team.role === 'owner' ? ' The link works until you stop sharing: give it only to people you trust.' : ''}`
}
/** Un lien d'invitation entier, ou son code seul. */
const INVITE = /(^|[/#])[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/i

/**
 * « Invite a friend », puis les avatars de ceux qui sont là. Le lien se copie tout seul. around : ce que la page fait avant
 * et après avoir commencé ou arrêté. follow : montrer aux autres le champ où j'écris. short : l'icône seule.
 */
export function Together({ kind, id, around, follow = false, short = false }: { kind: TeamKind; id: string; around?(run: () => Promise<unknown>): Promise<void>; follow?: boolean; short?: boolean }): ReactNode {
  const team = useTeam(id)
  const switching = around ?? (async (run: () => Promise<unknown>) => void await run())
  const [open, setOpen] = useState(false)
  const [copied, copyLink] = useCopied()
  const discord = useQuery({ queryKey: ['discord'], queryFn: () => api.discord.state(), enabled: open, refetchInterval: 3000 }).data
  // Les autres voient dans quel champ j'écris.
  const shared = team !== undefined
  useEffect(() => {
    if (!shared || !follow) return
    let timer: number | undefined
    const look = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const at = document.activeElement
        tellPlace(id, at?.matches('textarea, input, iframe') ? at.id || null : null)
      }, 150)
    }
    look()
    document.addEventListener('focusin', look)
    document.addEventListener('focusout', look)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('focusin', look)
      document.removeEventListener('focusout', look)
      tellPlace(id, null)
    }
  }, [id, shared, follow])

  const invite = async (): Promise<void> => {
    const made = await attempt(async () => {
      let made: Team | undefined
      await switching(async () => { made = await api.team.share(kind, id) })
      return made
    })
    if (!made?.link) return
    setOpen(true)
    await copyText(made.link)
  }
  if (!team) return <ActionButton variant="secondary" size={short ? 'icon' : 'sm'} aria-label="Invite a friend" action={invite}><UserPlus />{!short && 'Invite a friend'}</ActionButton>
  const mine = team.role === 'owner'
  const note = team.status === 'away' ? `${team.owner} is away` : STATUS[team.status]
  /** Tant que personne n'est là, c'est le lien que je viens chercher : il se recopie. */
  const look = (): void => {
    setOpen(true)
    if (team.link && others(team).length === 0) void copyText(team.link)
  }
  return (
    <>
      <Button variant="secondary" size="sm" className={cn(short && 'px-2')} onClick={look} aria-label={`Working together: ${team.people.map((p) => p.name).join(', ') || note}`}>
        {team.people.length > 0 ? <span className="flex -space-x-2">{team.people.slice(0, 5).map((p) => <Face key={p.id} person={p} className="size-6" />)}</span> : <Users />}
        {!short && (note || (others(team).length === 0 ? 'Waiting for a friend' : 'Together'))}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{mine ? 'Work on this together' : `Shared by @${team.owner}`}</DialogTitle>
            <DialogDescription>
              {mine ? OFFER[kind] : team.status === 'ended' ? `The owner stopped sharing. This copy is yours to read${kind === 'prompts' ? '' : '; it can’t be published'}.` : HELP[kind]}
            </DialogDescription>
          </DialogHeader>
          {team.link && (
            <button type="button" onClick={() => copyLink(team.link!)} title="Copy the link" className="flex min-h-14 w-full items-center gap-3 rounded-[18px] border border-edge bg-well px-4 py-3 text-left font-semibold text-heading hover:border-edge-strong">
              <span className="min-w-0 flex-1 break-all select-all">{team.link}</span><CopyIcon done={copied} className="size-4 text-muted-foreground" />
            </button>
          )}
          {team.link && discord?.open && <p className="text-sm text-muted-foreground">Or in Discord: open a chat, press <b className="text-heading">+</b>, then invite them to Evanitor.</p>}
          {team.people.length > 0 && (
            <ul aria-label="People here" className="grid gap-2">
              {team.people.map((p) => <li key={p.id} className="flex items-center gap-3"><Face person={p} className="size-9" /><span className="min-w-0 flex-1 truncate text-heading">{p.name}{p.me && <span className="text-faint"> (you)</span>}</span><span className="text-sm text-faint">{p.owner ? 'Owner' : 'Helping'}</span></li>)}
            </ul>
          )}
          {waits(team) && <p className="text-sm text-muted-foreground">{waits(team)}</p>}
          {mine && <ActionButton variant="ghost" className="justify-self-start text-destructive" action={async () => {
            await attempt(() => switching(() => api.team.stop(id)), 'Sharing stopped. The link no longer works.')
            setOpen(false)
          }}>Stop sharing</ActionButton>}
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Entre chez un ami, puis ouvre ce qu'il partage. Rend faux si ça n'a pas marché. */
export async function joinFriend(link: string): Promise<boolean> {
  const wait = toast.loading('Joining your friend…')
  const found = await attempt(() => api.team.join(link))
  toast.dismiss(wait)
  if (!found) return false
  refresh('bots', 'lorebooks', 'prompts')
  if (found.kind === 'prompts') {
    useShared.setState({ open: true, board: found.id })
    go({ name: 'studio', tab: 'create' })
  } else go({ name: found.kind, id: found.id })
  return true
}
export function JoinFriend(): ReactNode {
  const [open, setOpen] = useState(false)
  return <><Button variant="secondary" onClick={() => setOpen(true)}><Users />Join a friend</Button><JoinDialog open={open} setOpen={setOpen} /></>
}
/** Entre chez un ami. Un lien collé suffit : pas de bouton à chercher. */
export function JoinDialog({ open, setOpen }: { open: boolean; setOpen(open: boolean): void }): ReactNode {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const join = async (link: string): Promise<void> => {
    if (busy || !link.trim()) return
    setBusy(true)
    const done = await joinFriend(link)
    setBusy(false)
    if (!done) return
    setOpen(false)
    setText('')
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader><DialogTitle>Join a friend</DialogTitle><DialogDescription>Click the link they sent you, or paste it here.</DialogDescription></DialogHeader>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void join(text) }}>
          <Input autoFocus aria-label="Invite link" placeholder="Paste the link" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} className="h-11" value={text} disabled={busy} onChange={(e) => {
            setText(e.target.value)
            if (INVITE.test(e.target.value.trim())) void join(e.target.value)
          }} />
          <Button type="submit" size="lg" disabled={busy || !text.trim()}>{busy ? 'Joining…' : 'Join'}</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
