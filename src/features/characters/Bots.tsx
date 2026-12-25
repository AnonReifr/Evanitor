import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CalendarClock, ExternalLink, Images, LogOut, MessageCircle, Plus, RotateCcw, Search, Trash2, Unplug, Upload, UserPlus, Users } from 'lucide-react'
import { STATUS_LABEL, type BotCard as Bot } from '@shared/types'
import { releaseConflict } from '@rules/analysis'
import { api } from '@/platform/api'
import { attempt, createBot, go, queryClient, refresh, removeLater, sendWrite, switchTeam, useBots, useEditor, useEveryMinute, useHidden, useUi } from '@/lib/state'
import { openCreator, startChat } from '@/lib/browse'
import { formatDate } from '@/lib/format'
import { reloadFromJanitor, StripMaker } from './StripMaker'
import { JoinDialog, JoinFriend } from '@/components/Together'
import { useTeam, useTeams } from '@/lib/team'
import { ActionButton, Choice, Empty, Issue, More, Page } from '@/components/common'
import { BotCard, BotCardSkeleton, CARD_GRID } from '@/components/BotCard'
import { PlusButton } from '@/components/PhoneHead'
import { SheetField } from '@/components/Sheet'
import { Input } from '@/components/ui/input'
import { useSmall } from '@/lib/screen'

const Stats = lazy(() => import('./Stats'))

/** Le début de la bio ou l'accroche du concept, après l'étape où en est un bot pas encore publié. */
const describe = (bot: Bot): string => {
  const about = bot.bio.manualHtml || bot.concept?.pitch || ''
  return bot.status === 'publie' ? about : `${STATUS_LABEL[bot.status]}${bot.plannedAt ? `, planned ${formatDate(bot.plannedAt)}` : ''}. ${about}`
}

type Filter = 'all' | 'public' | 'private'
type Sort = 'created' | 'updated' | 'popular'
const SORTS: Record<Sort, (a: Bot, b: Bot) => number> = {
  created: (a, b) => b.createdAt.localeCompare(a.createdAt),
  updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
  popular: (a, b) => (b.messageCount ?? b.chats ?? -1) - (a.messageCount ?? a.chats ?? -1)
}

function CardMenu({ bot, onStrip }: { bot: Bot; onStrip(): void }): ReactNode {
  const online = bot.janitorId !== null
  const name = bot.title || 'Untitled'
  const role = useTeam(bot.id)?.role, guest = role === 'friend'
  return (
    <More label={`Actions for ${name}`} items={[
      online && { label: 'Test in a chat', icon: MessageCircle, run: () => startChat(bot.janitorId!) },
      { label: 'Strip Maker', icon: Images, run: onStrip },
      online && { label: 'Save only the bio', icon: Upload, run: () => sendWrite({ kind: 'fields', botId: bot.id, fields: ['bio'] }) },
      online && { label: 'Open on Janitor', icon: ExternalLink, run: () => attempt(() => api.janitor.openPage('bot', bot.janitorId!)) },
      online && { label: 'Reload from Janitor', icon: RotateCcw, run: () => reloadFromJanitor(bot) },
      role === 'owner' && { label: 'Stop sharing', icon: Unplug, run: () => attempt(() => switchTeam(() => api.team.stop(bot.id)), 'Sharing stopped. The link no longer works.') },
      { label: guest ? 'Leave' : 'Delete', icon: guest ? LogOut : Trash2, danger: true, run: () => removeLater([bot.id], guest ? `You left “${name}”. The owner keeps it.` : `“${name}” deleted${online ? ', here and on Janitor' : ''}.`, async () => {
        const editor = useEditor.getState()
        if (editor.bot?.id === bot.id) { await editor.flush(); editor.close() }
        await api.bots.remove(bot.id)
        refresh('bots', 'stats')
        await queryClient.refetchQueries({ queryKey: ['bots'] })
      }) }
    ]} />
  )
}

export function Bots({ tabs }: { tabs?: ReactNode }): ReactNode {
  const small = useSmall()
  const [joining, setJoining] = useState(false)
  const bots = useBots()
  const auth = useUi((s) => s.auth)
  const setup = useUi((s) => s.setup)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('created')
  const [mode, setMode] = useState<'cards' | 'stats'>('cards')
  const [strip, setStrip] = useState<Bot | null>(null)
  const hidden = useHidden()
  const teams = useTeams((s) => s.teams)
  const all = useMemo(() => (bots.data ?? []).filter((b) => !hidden.has(b.id)), [bots.data, hidden])
  const connected = auth.status === 'connected'
  const known = useQuery({ queryKey: ['endpoints'], queryFn: () => api.endpoints.list() }).data?.some((e) => e.op === 'myCharacters' && e.validated) ?? false
  useEveryMinute('bots', () => api.sync.bots(), known)
  const shown = all
    .filter((b) => `${b.title} ${b.chatName} ${b.tags.join(' ')} ${b.customTags.join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()) && (filter === 'all' || b.visibility === filter))
    .sort(SORTS[sort])
  const conflicts = all.flatMap((b) => {
    const other = b.status === 'publie' ? null : releaseConflict(b, all)
    return other ? [{ b, other }] : []
  })
  const byVisibility = <Choice label="Visibility" className="small:w-full" value={filter} onChange={setFilter} options={[['all', 'Public and private'], ['public', 'Public'], ['private', 'Private']]} />
  const bySort = <Choice label="Sort" showLabel={!small} className="small:w-full" value={sort} onChange={setSort} options={[['created', 'Created'], ['updated', 'Updated'], ['popular', 'Popular']]} />
  const byView = <Choice label="View" showLabel={!small} className="small:w-full" value={mode} onChange={setMode} options={[['cards', 'Cards'], ['stats', 'Statistics']]} />
  return (
    <Page jp="全作品" title="My Characters" tabs={tabs} tools={{
      search: { value: search, onChange: setSearch, label: 'Search my characters' },
      filter: { on: filter !== 'all' || sort !== 'created' || mode !== 'cards', body: <><SheetField label="Visibility">{byVisibility}</SheetField><SheetField label="Sort">{bySort}</SheetField><SheetField label="View">{byView}</SheetField></> },
      main: <><PlusButton label="New character" items={[{ label: 'Create Character', icon: UserPlus, run: createBot }, { label: 'Join a friend', icon: Users, run: () => setJoining(true) }]} /><JoinDialog open={joining} setOpen={setJoining} /></>
    }} actions={
      <>
        <JoinFriend />
        <ActionButton action={createBot}><Plus />Create Character</ActionButton>
      </>
    }>
        {!small && <div className="mb-6 flex flex-wrap items-center gap-2">
          <label className="relative block min-w-60 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-faint" />
            <Input type="search" className="pl-10" placeholder="Search my characters" aria-label="Search my characters" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          {byVisibility}
          {bySort}
          {byView}
        </div>}
        {mode === 'stats' ? <Suspense fallback={null}><Stats /></Suspense> : <>
        {conflicts.length > 0 && (
          <ul className="glass-2 mb-6 rounded-[18px] px-4 py-2">
            {conflicts.map(({ b, other }) => (
              <Issue key={b.id} level="warning" detail={<span className="inline-flex items-center gap-1.5"><CalendarClock className="size-3.5" />Leave at least 2 days between two releases.</span>}>
                “{b.title}” is planned for {formatDate(b.plannedAt)}, too close to “{other.title}” ({formatDate(other.publishedAt ?? other.plannedAt)}).
              </Issue>
            ))}
          </ul>
        )}
        {bots.isPending && <div className={CARD_GRID}>{Array.from({ length: 10 }, (_, i) => <BotCardSkeleton key={i} />)}</div>}
        {bots.isError && <Empty title="Your characters couldn’t be loaded" action={<ActionButton variant="secondary" action={() => bots.refetch()}>Try again</ActionButton>}>{bots.error.message}</Empty>}
        {bots.isSuccess && all.length === 0 && (
          <Empty title={setup.running ? 'Reading your account' : connected ? 'No characters on your account yet' : 'Sign in to see your characters'}
            action={connected || setup.running ? null : <ActionButton variant="secondary" action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton>}>
            {setup.running
              ? `Step: ${setup.step}. Your characters will appear here.`
              : connected
                ? 'Create your first character.'
                : 'Once you’re signed in, the app reads your bots, lorebooks, stats and Trending by itself.'}
          </Empty>
        )}
        {all.length > 0 && shown.length === 0 && <Empty title="No character matches these filters">Clear the search or show public and private.</Empty>}
        <div className={CARD_GRID}>
          {shown.map((b) => {
            const host = teams.find((t) => t.id === b.id && t.role === 'friend')?.owner
            return <BotCard key={b.id} title={b.title} image={b.avatarImage ?? b.avatarUrl} tokens={b.remoteTokens} chats={b.chats} messages={b.messageCount}
              badge={host !== undefined ? null : b.visibility === 'public' ? 'PUBLIC' : 'PRIVATE'} description={describe(b)} tags={[...b.tags, ...b.customTags]} music={b.music}
              creator={host || auth.username || undefined} onCreator={b.janitorId && connected ? () => void openCreator({ id: b.janitorId!, creatorId: '', creator: auth.username ?? '' }) : undefined}
              onOpen={() => go({ name: 'bot', id: b.id })} menu={<CardMenu bot={b} onStrip={() => setStrip(b)} />} />
          })}
        </div>
        </>}
        {strip && <StripMaker key={strip.id} bot={strip} onClose={() => setStrip(null)} />}
    </Page>
  )
}
