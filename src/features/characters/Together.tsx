import { useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Copy, UserPlus, Users } from 'lucide-react'
import type { Team, TeamPerson } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, copyText, go, refresh, switchTeam, useBotPart, useEditor } from '@/lib/state'
import { others, tellPlace, useTeam } from '@/lib/team'
import { cn } from '@/lib/utils'
import { ActionButton } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

/** L'avatar Janitor d'une personne ; sa première lettre si elle n'en a pas. */
function Face({ person, className = 'size-7' }: { person: TeamPerson; className?: string }): ReactNode {
  return (
    <span title={person.me ? `${person.name} (you)` : person.name} className={cn('grid shrink-0 place-items-center overflow-hidden rounded-full border-2 border-panel bg-well text-xs font-bold text-white', className)}>
      {person.avatar ? <img src={person.avatar} alt={person.name} className="size-full object-cover" /> : person.name.charAt(0).toUpperCase()}
    </span>
  )
}
/** Qui écrit dans ce champ en ce moment. */
export function Writers({ field }: { field: string }): ReactNode {
  const id = useEditor((s) => s.bot?.id)
  const here = others(useTeam(id)).filter((p) => p.field === field)
  if (here.length === 0) return null
  return <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="flex -space-x-1.5">{here.map((p) => <Face key={p.id} person={p} className="size-6" />)}</span>{here.length === 1 ? `${here[0]!.name} is here` : `${here.length} people are here`}</span>
}

const STATUS: Record<Team['status'], string> = { connecting: 'Connecting…', online: '', offline: 'Offline', ended: 'No longer shared' }
/** Un lien d'invitation entier, ou son code seul. */
const INVITE = /(^|[/#])[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/i

/** « Invite a friend », puis les avatars de ceux qui sont là. Le lien se copie tout seul. */
export function Together(): ReactNode {
  const { id } = useBotPart((b) => ({ id: b.id }))
  const team = useTeam(id)
  const [open, setOpen] = useState(false)
  const discord = useQuery({ queryKey: ['discord'], queryFn: () => api.discord.state(), enabled: open, refetchInterval: 3000 }).data
  // Les autres voient dans quel champ j'écris.
  useEffect(() => {
    if (!team) return
    let timer: number | undefined
    const look = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const at = document.activeElement
        tellPlace(id, at instanceof HTMLTextAreaElement || at instanceof HTMLInputElement ? at.id || null : null)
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
  }, [id, team !== undefined])

  const invite = async (): Promise<void> => {
    const made = await attempt(async () => {
      let made: Team | undefined
      await switchTeam(async () => { made = await api.team.share(id) })
      return made
    })
    if (!made?.link) return
    setOpen(true)
    await copyText(made.link)
  }
  if (!team) return <ActionButton variant="secondary" size="sm" action={invite}><UserPlus />Invite a friend</ActionButton>
  const mine = team.role === 'owner'
  const note = STATUS[team.status]
  /** Tant que personne n'est là, c'est le lien que je viens chercher : il se recopie. */
  const look = (): void => {
    setOpen(true)
    if (team.link && others(team).length === 0) void copyText(team.link)
  }
  return (
    <>
      <Button variant="secondary" size="sm" onClick={look} aria-label={`Working together: ${team.people.map((p) => p.name).join(', ') || note}`}>
        {team.people.length > 0 ? <span className="flex -space-x-2">{team.people.slice(0, 5).map((p) => <Face key={p.id} person={p} className="size-6" />)}</span> : <Users />}
        {note || (others(team).length === 0 ? 'Waiting for a friend' : 'Together')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{mine ? 'Work on this together' : `Shared by @${team.owner}`}</DialogTitle>
            <DialogDescription>
              {mine ? 'Send this link: your friend clicks it and lands on this character. You both edit live, and only you can publish. Your keys, account and perso images stay here.'
                : team.status === 'ended' ? 'The owner stopped sharing. This copy is yours to read; it can’t be published.' : 'You both edit live. Only the owner can publish.'}
            </DialogDescription>
          </DialogHeader>
          {team.link && (
            <button type="button" onClick={() => void copyText(team.link!)} title="Copy the link" className="flex min-h-14 w-full items-center gap-3 rounded-[18px] border border-edge bg-well px-4 py-3 text-left font-semibold text-white hover:border-edge-strong">
              <span className="min-w-0 flex-1 break-all select-all">{team.link}</span><Copy className="size-4 shrink-0 text-muted-foreground" />
            </button>
          )}
          {team.link && discord?.open && <p className="text-sm text-muted-foreground">Or in Discord: open a chat, press <b className="text-white">+</b>, then invite them to Evanitor.</p>}
          {team.people.length > 0 && (
            <ul aria-label="People here" className="grid gap-2">
              {team.people.map((p) => <li key={p.id} className="flex items-center gap-3"><Face person={p} className="size-9" /><span className="min-w-0 flex-1 truncate text-white">{p.name}{p.me && <span className="text-faint"> (you)</span>}</span><span className="text-sm text-faint">{p.owner ? 'Owner' : 'Helping'}</span></li>)}
            </ul>
          )}
          <p className="text-sm text-muted-foreground">{note || (mine ? 'Both apps must stay open while you work. The link works until you stop sharing: give it only to people you trust.' : 'Both apps must stay open while you work. What you write offline is merged when you’re back.')}</p>
          {mine && <ActionButton variant="ghost" className="justify-self-start text-destructive" action={async () => {
            await attempt(() => switchTeam(() => api.team.stop(id)), 'Sharing stopped. The link no longer works.')
            setOpen(false)
          }}>Stop sharing</ActionButton>}
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Entre sur le bot d'un ami, puis l'ouvre. Rend faux si ça n'a pas marché. */
export async function joinFriend(link: string): Promise<boolean> {
  const wait = toast.loading('Joining your friend…')
  const id = await attempt(() => api.team.join(link))
  toast.dismiss(wait)
  if (!id) return false
  refresh('bots')
  go({ name: 'bot', id })
  return true
}
export function JoinFriend(): ReactNode {
  const [open, setOpen] = useState(false)
  return <><Button variant="secondary" onClick={() => setOpen(true)}><Users />Join a friend</Button><JoinDialog open={open} setOpen={setOpen} /></>
}
/** Entre sur le bot d'un ami. Un lien collé suffit : pas de bouton à chercher. */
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
        <DialogHeader><DialogTitle>Join a friend’s character</DialogTitle><DialogDescription>Click the link they sent you, or paste it here. Their app must be open.</DialogDescription></DialogHeader>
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
