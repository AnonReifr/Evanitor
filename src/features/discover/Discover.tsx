import { memo, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Download, Heart, Loader2, MessageCircle, Search, UserCheck, UserPlus, UserRound } from 'lucide-react'
import type { BrowseBot, BrowseQuery, BrowseSort, TagStat } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, go, queryClient, refresh, useEveryMinute, useTrending, useUi } from '@/lib/state'
import { creatorOf, exportPng, fromNote, openCreator, readFavorites, setFollow, startChat, toggleSaved, useConnected, useFollowing, useSaved } from '@/lib/browse'
import { formatDate, formatNumber, formatTime } from '@/lib/format'
import { ActionButton, Choice, Empty, More, Page } from '@/components/common'
import { SheetField } from '@/components/Sheet'
import { useSmall } from '@/lib/screen'
import { BotCard, BotCardSkeleton, CARD_GRID, type BotCardProps } from '@/components/BotCard'
import { Button } from '@/components/ui/button'
import { CreatorCard } from './Creators'
import { CreatorsTab } from './CreatorsTab'

type Show = Exclude<BrowseSort, 'relevance'>
type Sort = 'rank' | 'chats' | 'tokens' | 'images'
const SHOWS: [Show, string][] = [['trending24', 'Trending, last 24h'], ['trending', 'Trending, this week'], ['popular', 'Popular'], ['latest', 'Newest']]
const SORTS: [Sort, string][] = [['rank', 'Janitor’s order'], ['chats', 'Most messages'], ['tokens', 'Fewest tokens'], ['images', 'Most bio images']]

/** Refait la copie de Trending gardée ici (hors ligne, recherche). L'écran, lui, montre la liste du site. */
let reading = false
let lastRead = 0
async function keepTrending(): Promise<void> {
  // Une lecture ratée ne se relance pas en boucle.
  if (reading || Date.now() - lastRead < 600_000) return
  lastRead = Date.now()
  reading = true
  try {
    if (await attempt(() => api.sync.trending())) refresh('trending')
  } finally {
    reading = false
  }
}
const STALE_MS = 12 * 3_600_000
/** Une liste de moins d'une minute est encore celle du site. */

function TagLookup({ tag }: { tag: string }): ReactNode {
  const [stat, setStat] = useState<TagStat | null>(null)
  const connected = useUi((s) => s.auth.status === 'connected')
  return (
    <div className="glass-2 mb-5 flex flex-wrap items-center gap-3 rounded-[18px] px-4 py-3 text-sm">
      <Search className="size-[18px] text-link" />
      {stat ? (
        <span className="flex-1"><b className="text-heading">#{stat.tag}</b> · {formatNumber(stat.total)} bots on Janitor · the #1 has {formatNumber(stat.topChats)} chats{stat.topTitle && <> (“{stat.topTitle}”)</>}</span>
      ) : (
        <span className="flex-1 text-muted-foreground">How big is the tag <b className="text-heading">#{tag}</b> on Janitor?</span>
      )}
      <ActionButton size="sm" variant="secondary" disabled={!connected} action={async () => {
        const result = await attempt(() => api.sync.tag(tag, false))
        if (result) setStat(result)
      }}>Look it up →</ActionButton>
    </div>
  )
}

export const openBot = (from: BrowseBot): void => go({ name: 'discoverBot', id: from.id, from })
/** La piste n'arrive qu'avec la fiche complète, sauf si la liste la donne : une fois le bot ouvert, sa carte la connaît. */
const musicOf = (bot: BrowseBot): string | undefined => bot.music || queryClient.getQueryData<BrowseBot>(['browseBot', bot.id])?.music
const cardOf = (bot: BrowseBot): BotCardProps => ({
  title: bot.title, image: bot.avatarUrl, tokens: bot.tokens, chats: bot.chats, messages: bot.messageCount, description: bot.description, tags: bot.tags,
  music: musicOf(bot), onOpen: () => openBot(bot), creator: bot.creator, onCreator: () => void openCreator(bot), opens: bot.id
})
/** Carte d'un bot de Janitor, avec ses actions rares. */
export function JanitorCard({ bot }: { bot: BrowseBot; music?: string }): ReactNode {
  const connected = useConnected()
  const saved = useSaved((s) => s.saved.some((b) => b.id === bot.id))
  return (
    <BotCard {...cardOf(bot)}
      menu={<More label={`Actions for ${bot.title}`} items={[
        { label: 'Start RP Chat', icon: MessageCircle, disabled: !bot.online || !connected, run: () => startChat(bot.id) },
        { label: 'View creator', icon: UserRound, disabled: !bot.online || !connected, run: () => openCreator(bot) },
        { label: 'Export PNG', icon: Download, disabled: !bot.online || !connected, run: () => exportPng(bot) },
        { label: saved ? 'Unlike' : 'Like', icon: Heart, run: () => toggleSaved(bot) }
      ]} />} />
  )
}

/** La même, qui ne se redessine que si son bot change : au retour d'une page, la grille en a deux cents. */
const Kept = memo(JanitorCard)

/** Carte de l'onglet Liked : tout y est à un clic, puisque l'onglet en a déjà pris deux. */
function SavedCard({ bot }: { bot: BrowseBot }): ReactNode {
  const following = useFollowing().data?.some((c) => c.id === bot.creatorId || (c.name !== '' && c.name === bot.creator)) ?? false
  return (
    <li className="flex flex-col">
      <div className="flex-1"><BotCard {...cardOf(bot)} /></div>
      <div className="mt-2 flex items-center gap-1">
        <ActionButton size="sm" variant="secondary" className="flex-1" disabled={!bot.online} action={() => startChat(bot.id)}><MessageCircle />Chat</ActionButton>
        <ActionButton size="icon-sm" variant="ghost" disabled={!bot.online} aria-label={`${following ? 'Unfollow' : 'Follow'} the creator of ${bot.title}`} title={following ? 'Unfollow' : 'Follow'} action={async () => {
          const who = await creatorOf(bot)
          if (who) await setFollow(who, !following)
        }}>{following ? <UserCheck /> : <UserPlus />}</ActionButton>
        <ActionButton size="icon-sm" variant="ghost" disabled={!bot.online} aria-label={`Export PNG of ${bot.title}`} title="Export PNG" action={() => exportPng(bot)}><Download /></ActionButton>
        <Button size="icon-sm" variant="ghost" aria-label={`Unlike ${bot.title}`} title="Unlike" onClick={() => toggleSaved(bot)}><Heart className="fill-primary text-primary" /></Button>
      </div>
    </li>
  )
}

const unique = (bots: BrowseBot[]): BrowseBot[] => [...new Map([...bots].reverse().map((b) => [b.id, b])).values()].reverse()
const matches = (b: BrowseBot, q: string): boolean => `${b.title} ${b.creator} ${b.tags.join(' ')}`.toLowerCase().includes(q)
function arrange(bots: BrowseBot[], sort: Sort): BrowseBot[] {
  if (sort === 'rank') return bots
  return [...bots].sort((a, b) => sort === 'chats' ? (b.messageCount ?? b.chats ?? -1) - (a.messageCount ?? a.chats ?? -1)
    : sort === 'tokens' ? (a.tokens ?? Infinity) - (b.tokens ?? Infinity) : (b.bioImages ?? -1) - (a.bioImages ?? -1))
}

/** Liste de Janitor, page par page. at : heure de la dernière lecture. */
export function useBotList(query: Omit<BrowseQuery, 'page'>, enabled: boolean): { bots: BrowseBot[]; total: number | null; loading: boolean; error: string | null; more: boolean; at: number; next(): void; renew(): Promise<void> } {
  const connected = useConnected()
  const list = useInfiniteQuery({
    queryKey: ['browse', query], enabled: enabled && connected, initialPageParam: 1, staleTime: 10 * 60_000,
    queryFn: ({ pageParam }) => api.browse.bots({ ...query, page: pageParam }), getNextPageParam: (last, all) => (last.more ? all.length + 1 : undefined)
  })
  return {
    bots: unique((list.data?.pages ?? []).flatMap((p) => p.items)), total: list.data?.pages[0]?.total ?? null, loading: list.isFetching,
    error: list.error?.message ?? null, more: list.hasNextPage, at: list.dataUpdatedAt, next: () => void list.fetchNextPage(),
    // Une seule lecture, même si plusieurs pages sont affichées : ce que je regarde plus bas ne bouge pas.
    renew: async () => {
      if (list.isFetching) return
      if (!list.data) return void list.refetch()
      const first = await api.browse.bots({ ...query, page: 1 })
      queryClient.setQueryData<typeof list.data>(['browse', query], (old) => old && { ...old, pages: [first, ...old.pages.slice(1)] })
    }
  }
}
export function ShowMore({ loading, onClick }: { loading: boolean; onClick(): void }): ReactNode {
  return <div className="mt-6 flex justify-center"><Button variant="secondary" disabled={loading} onClick={onClick}>{loading && <Loader2 className="animate-spin" />}Show more</Button></div>
}

function CreatorResults({ search }: { search: string }): ReactNode {
  const connected = useConnected()
  const list = useInfiniteQuery({
    queryKey: ['creators', search], enabled: connected && search.length !== 1, initialPageParam: 1, staleTime: 10 * 60_000,
    queryFn: ({ pageParam }) => api.browse.creators(search, pageParam), getNextPageParam: (last, all) => (last.more ? all.length + 1 : undefined)
  })
  const items = (list.data?.pages ?? []).flatMap((p) => p.items)
  if (search.length === 1) return <Empty title="Type a creator’s name">For example @{search}…</Empty>
  if (!connected) return <Empty title="Sign in to see creators" action={<ActionButton action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton>} />
  if (list.isError) return <Empty title="The search didn’t go through">{list.error.message}</Empty>
  if (list.isPending) return <Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" aria-label="Loading" />
  if (items.length === 0) return <Empty title="No creator with this name">Check the spelling.</Empty>
  return (
    <>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,340px),1fr))] gap-4 small:gap-2.5">{items.map((c) => <CreatorCard key={c.id} creator={c} />)}</ul>
      {list.hasNextPage && <ShowMore loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} />}
    </>
  )
}

export function Discover({ tab, tabs }: { tab: 'explore' | 'creators' | 'saved'; tabs: ReactNode }): ReactNode {
  return tab === 'saved' ? <Saved tabs={tabs} /> : tab === 'creators' ? <CreatorsTab tabs={tabs} /> : <Explore tabs={tabs} />
}

function SearchBox({ value, onChange, label, placeholder }: { value: string; onChange(next: string): void; label: string; placeholder: string }): ReactNode {
  return (
    <label className="glass-2 flex h-11 min-w-[200px] flex-1 items-center max-[900px]:basis-[70%] gap-2.5 rounded-full px-4 focus-within:border-edge-strong">
      <Search className="size-[18px] text-muted-foreground" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label}
        className="h-full flex-1 bg-transparent text-[15px] text-heading outline-none placeholder:text-faint" />
    </label>
  )
}

function Saved({ tabs }: { tabs: ReactNode }): ReactNode {
  const saved = useSaved((s) => s.saved)
  const connected = useConnected()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('rank')
  const [reading, setReading] = useState(false)
  // Les favoris faits sur le site ou le téléphone arrivent ici tout seuls.
  useEffect(() => {
    if (!connected) return
    setReading(true)
    void attempt(readFavorites).finally(() => setReading(false))
  }, [connected])
  const q = query.trim().toLowerCase()
  const shown = arrange(saved.filter((b) => !q || matches(b, q)), sort)
  const small = useSmall()
  const bySort = <Choice label="Sort" showLabel={!small} className="small:w-full" value={sort} onChange={setSort} options={[['rank', 'Last liked'], ...SORTS.slice(1)]} />
  return (
    <Page compact jp="最新作" title="Liked" tabs={tabs} tools={{
      search: { value: query, onChange: setQuery, label: 'Search Liked', placeholder: 'Titles, creators or tags' },
      filter: { on: sort !== 'rank', label: 'Sort', body: <SheetField label="Sort">{bySort}</SheetField> },
      extra: reading && <Loader2 className="mx-2 size-4 animate-spin" aria-label="Reading" />
    }} intro={<>Your Janitor favorites, kept here too.{reading && <Loader2 className="ml-2 inline size-4 animate-spin" aria-label="Reading" />}</>}>
      {!small && <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox value={query} onChange={setQuery} label="Search Liked" placeholder="Search titles, creators or tags" />
        {bySort}
      </div>}
      {saved.length === 0 && !reading && <Empty title="Nothing liked yet">The heart on a bot’s page keeps it here and in your Janitor favorites.</Empty>}
      {saved.length > 0 && shown.length === 0 && <Empty title="No bot matches this search">Try another word.</Empty>}
      <ul className={CARD_GRID}>{shown.map((b) => <SavedCard key={b.id} bot={b} />)}</ul>
    </Page>
  )
}

/** Ce que je regardais reste en place quand je reviens d'une fiche. */
const last = { show: 'trending24' as Show, query: '', sort: 'rank' as Sort }
function Explore({ tabs }: { tabs: ReactNode }): ReactNode {
  const trending = useTrending()
  const connected = useConnected()
  const running = useUi((s) => s.setup.running || s.queue.length > 0)
  const [show, setShow] = useState(last.show)
  const [query, setQuery] = useState(last.query)
  const [sent, setSent] = useState(last.query.trim())
  const [sort, setSort] = useState(last.sort)
  useEffect(() => { Object.assign(last, { show, query, sort }) }, [show, query, sort])
  useEffect(() => {
    const timer = window.setTimeout(() => setSent(query.trim()), 600)
    return () => window.clearTimeout(timer)
  }, [query])

  const range = show === 'trending24' ? '24h' : show === 'trending' ? 'weekly' : null
  const notes = trending.data
  const kept = useMemo(() => (range ? (notes ?? []).filter((n) => n.range === range).map(fromNote) : []), [notes, range])
  const fetched = notes?.find((n) => n.range === (range ?? '24h'))?.fetchedAt
  const people = query.trim().startsWith('@')
  const typing = query.trim() !== ''
  const search = !people && sent.replace(/^#/, '').length > 1 ? sent : ''
  const list = useBotList({
    sort: search && !search.startsWith('#') && range ? 'relevance' : search && range ? 'popular' : show, ...(search.startsWith('#') ? { tag: search.slice(1) } : search ? { search } : {})
  }, !people && (search !== '' || !typing))
  const settled = typing && query.trim() === sent && search !== ''
  // La copie gardée ici ne sert qu'en attendant la liste du site, ou hors ligne.
  const now = !typing && list.bots.length > 0 ? list.bots : kept
  // Pendant la frappe, Trending répond tout de suite ; la réponse de Janitor le remplace.
  const q = query.trim().toLowerCase().replace(/^#/, '')
  const bots = arrange(settled && (list.bots.length > 0 || !list.loading) && !list.error ? list.bots : typing ? kept.filter((b) => matches(b, q)) : now, sort)
  const waiting = bots.length === 0 && (list.loading || (!typing && range !== null && trending.isPending))
  const lookup = /^#?[\w-]{3,21}$/.test(query.trim()) ? query.trim().replace(/^#/, '') : null

  // La liste suit le site : relue chaque minute et au retour dans l'app. Une liste neuve vient d'être lue par sa requête.
  useEveryMinute(`discover:${show}:${search}`, async () => { if (!list.loading && Date.now() - list.at > 20_000) await list.renew() }, !people && (!typing || settled))
  // La copie de plus de douze heures se refait toute seule.
  const stale = !fetched || Date.now() - Date.parse(fetched) > STALE_MS
  const ready = trending.isSuccess && connected && !running
  useEffect(() => { if (ready && stale) void keepTrending() }, [ready, stale])

  const small = useSmall()
  const byShow = <Choice label="Show" className="max-[900px]:order-2 small:w-full" value={show} onChange={setShow} options={SHOWS} />
  const bySort = !people && <Choice label="Sort" className="max-[900px]:order-2 small:w-full" showLabel={!small} value={sort} onChange={setSort} options={SORTS} />
  return (
    <Page compact jp="最新作" title="Discover" tabs={tabs} tools={{
      search: { value: query, onChange: setQuery, label: 'Search Janitor', placeholder: 'A name, #tag or @creator' },
      filter: { on: show !== 'trending24' || sort !== 'rank', body: <><SheetField label="Show">{byShow}</SheetField>{bySort && <SheetField label="Sort">{bySort}</SheetField>}</> }
    }}
      intro={people ? 'Creators on Janitor. Their page opens as they made it.' : settled && list.total !== null ? `${formatNumber(list.total)} bots found on Janitor.` : range === null ? 'Every bot on Janitor.' : list.at && list.bots.length > 0 ? `What’s trending on Janitor, updated at ${formatTime(list.at)}.` : fetched ? `What was trending on Janitor on ${formatDate(fetched)}.` : 'What’s trending on Janitor right now.'}>
      {!small && <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox value={query} onChange={setQuery} label="Search Janitor" placeholder="Search all of Janitor: a name, #tag or @creator" />
        {byShow}
        {bySort}
      </div>}
      {people ? <CreatorResults search={sent.replace(/^@/, '')} /> : (
        <>
          {lookup && <TagLookup key={lookup} tag={lookup} />}
          {trending.isError && range !== null && <Empty title="Trending couldn’t be loaded">{trending.error.message}</Empty>}
          {list.error && bots.length === 0 && <Empty title="Janitor didn’t answer">{list.error}</Empty>}
          {!connected && bots.length === 0 && !waiting && <Empty title="Sign in to browse Janitor" action={<ActionButton action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton>}>The app reads bots with your Janitor account.</Empty>}
          {connected && !typing && bots.length === 0 && !waiting && !list.error && trending.isSuccess && <Empty title="Reading Trending">The first bots show up here in a few seconds.</Empty>}
          {connected && settled && bots.length === 0 && !waiting && !list.error && <Empty title="No bot matches this search">Try another word.</Empty>}
          <ul className={CARD_GRID}>
            {bots.map((b) => <li key={b.id}><Kept bot={b} music={musicOf(b)} /></li>)}
            {waiting && Array.from({ length: 10 }, (_, i) => <li key={i}><BotCardSkeleton /></li>)}
          </ul>
          {connected && bots.length > 0 && !waiting && (list.more || list.loading) && <ShowMore loading={list.loading} onClick={list.next} />}
        </>
      )}
    </Page>
  )
}
