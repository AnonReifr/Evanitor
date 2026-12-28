import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query'
import { Check, Loader2 } from 'lucide-react'
import type { BrowseBot, BrowsePage, Creator, CreatorBot } from '@shared/types'
import { siteCount } from '@rules/analysis'
import { api } from '@/platform/api'
import { attempt, go, queryClient, useUi } from '@/lib/state'
import { setFollow, useConnected, useFollowing } from '@/lib/browse'
import { cn } from '@/lib/utils'
import { ActionButton, Empty, Page } from '@/components/common'
import { PullToRefresh } from '@/components/PullToRefresh'
import { Button } from '@/components/ui/button'
import { openBot } from './Discover'
import { FollowFace } from '@/components/Morph'

/** Janitor refait sa liste une fois par jour : la première page se garde ici quatre heures, même app fermée. */
const KEEP_MS = 4 * 3_600_000
const KEY = 'jcs.discover.creators'
type Listing = BrowsePage<Creator>
interface Kept { who: string; at: number; first: Listing }
function readKept(who: string): Kept | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Kept | null
    return kept?.who === who && Array.isArray(kept.first.items) ? kept : null
  } catch {
    return null
  }
}

function Picture({ src, name, className }: { src: string | null; name: string; className: string }): ReactNode {
  const [broken, setBroken] = useState(false)
  if (src && !broken) return <img src={src} alt="" loading="lazy" draggable={false} className={className} onError={() => setBroken(true)} />
  return <span aria-hidden className={cn(className, 'cr-blank')}>{name.charAt(0).toUpperCase()}</span>
}

/** Ce que la liste sait déjà d'un bot : sa page s'ouvre avec, sans attendre Janitor. */
const known = (bot: CreatorBot, creator: Creator): BrowseBot => ({
  id: bot.id, title: bot.name, avatarUrl: bot.avatarUrl, tokens: null, chats: bot.chats, messageCount: bot.messages, description: '', tags: [],
  creator: creator.name, creatorId: creator.id, bioImages: null, online: true
})
function Bot({ bot, creator }: { bot: CreatorBot; creator: Creator }): ReactNode {
  return (
    <button type="button" data-bare data-opens={bot.id} className="cr-bot" title={bot.name} aria-label={`Open ${bot.name}`} onClick={() => openBot(known(bot, creator))}>
      <Picture src={bot.avatarUrl} name={bot.name} className="cr-pic" />
      <span className="cr-over">
        {bot.messages !== null && <span className="cr-stat" title="Messages">{siteCount(bot.messages)}</span>}
        <b>{bot.name}</b>
      </span>
    </button>
  )
}

function Card({ creator }: { creator: Creator }): ReactNode {
  const following = useFollowing()
  const on = following.data?.some((c) => c.id === creator.id) ?? false
  const open = (): void => go({ name: 'creator', id: creator.id, title: creator.name })
  const facts = [
    creator.followers !== null && `${siteCount(creator.followers)} ${creator.followers === 1 ? 'follower' : 'followers'}`,
    typeof creator.bots === 'number' && `${siteCount(creator.bots)} ${creator.bots === 1 ? 'bot' : 'bots'}`
  ].filter(Boolean).join(' · ')
  return (
    <li className="cr-card cut">
      <div className="cr-head">
        <button type="button" data-bare className="cr-face" aria-label={`Open the page of ${creator.name}`} onClick={open}><Picture src={creator.avatarUrl} name={creator.name} className="cr-ava" /></button>
        <div className="cr-info">
          <button type="button" data-bare className="cr-name" title={`@${creator.name}`} onClick={open}>
            <span>@{creator.name}</span>{creator.verified && <Check role="img" aria-label="Verified" className="size-4 shrink-0 stroke-3 text-primary" />}
          </button>
          <p className="cr-meta">{facts}</p>
        </div>
        <button type="button" className={cn('cr-follow', on && 'on')} disabled={!following.isSuccess} aria-pressed={on} aria-label={`${on ? 'Unfollow' : 'Follow'} ${creator.name}`} onClick={() => void setFollow(creator, !on)}><FollowFace plain on={on} /></button>
      </div>
      <div className="cr-bots">{creator.top?.map((b) => <Bot key={b.id} bot={b} creator={creator} />)}</div>
    </li>
  )
}
/** Une carte grise, à la taille exacte de celle qui la remplacera. */
const Grey = (): ReactNode => (
  <li aria-hidden className="cr-card cut animate-pulse">
    <div className="cr-head"><span className="cr-ava cr-blank" /><div className="cr-info grid gap-2"><span className="h-3.5 w-32 rounded-full bg-tint/10" /><span className="h-3 w-40 rounded-full bg-tint/5" /></div></div>
    <div className="cr-bots">{[0, 1, 2].map((i) => <span key={i} className="cr-bot" />)}</div>
  </li>
)

/** Les créateurs que Janitor me propose, chacun avec ses trois bots les plus joués. */
export function CreatorsTab({ tabs }: { tabs: ReactNode }): ReactNode {
  const connected = useConnected()
  const who = useUi((s) => s.auth.username)
  const [kept] = useState(() => readKept(who))
  const key = ['creatorsTab', who]
  const readFirst = useCallback(async (): Promise<Listing> => {
    const first = await api.browse.creators('', 1)
    localStorage.setItem(KEY, JSON.stringify({ who, at: Date.now(), first } satisfies Kept))
    return first
  }, [who])
  const list = useInfiniteQuery({
    queryKey: key, enabled: connected, staleTime: Infinity, gcTime: KEEP_MS, initialPageParam: 1,
    initialData: kept ? { pages: [kept.first], pageParams: [1] } : undefined,
    queryFn: ({ pageParam }) => (pageParam === 1 ? readFirst() : api.browse.creators('', pageParam)),
    getNextPageParam: (last, all) => (last.more ? all.length + 1 : undefined)
  })
  /** Une seule lecture : la liste repart de sa première page. */
  const renew = async (): Promise<void> => {
    const first = await attempt(readFirst)
    if (first) queryClient.setQueryData<InfiniteData<Listing, number>>(key, { pages: [first], pageParams: [1] })
  }
  useEffect(() => { if (connected && Date.now() - (readKept(who)?.at ?? Date.now()) > KEEP_MS) void renew() }, [connected, who]) // eslint-disable-line react-hooks/exhaustive-deps

  const creators = [...new Map([...(list.data?.pages ?? [])].flatMap((p) => p.items).reverse().map((c) => [c.id, c])).values()].reverse()
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = list
  /** Un état, pas une simple référence : la page change de forme avec la largeur, et ce repère avec elle. */
  const [end, setEnd] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!end || !hasNextPage || isFetching || isFetchNextPageError) return
    const eye = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) void fetchNextPage() }, { rootMargin: '600px' })
    eye.observe(end)
    return () => eye.disconnect()
  }, [end, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage])

  const body = !connected ? <Empty title="Sign in to see creators" action={<ActionButton action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton>} />
    : list.isPending ? <ul className="cr-grid" aria-label="Loading">{[0, 1, 2, 3].map((i) => <Grey key={i} />)}</ul>
      : list.isError && creators.length === 0 ? <Empty title="Janitor didn’t answer" action={<Button variant="secondary" onClick={() => void list.refetch()}>Try again</Button>}>{list.error.message}</Empty>
        : creators.length === 0 ? <Empty title="Follow a few creators to get suggestions." action={<Button variant="secondary" onClick={() => go({ name: 'discover', tab: 'explore' })}>Explore</Button>} />
          : (
            <>
              <ul className="cr-grid">{creators.map((c) => <Card key={c.id} creator={c} />)}</ul>
              <div ref={setEnd} className="mt-6 flex min-h-6 justify-center">
                {isFetchNextPageError ? <Button variant="secondary" onClick={() => void fetchNextPage()}>Try again</Button> : list.isFetchingNextPage && <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading more creators" />}
              </div>
            </>
          )
  return <Page compact jp="作者" title="Creators" tabs={tabs} tools={{}} intro="Picked from who you follow. Updated daily."><PullToRefresh onRefresh={renew} on={connected}>{body}</PullToRefresh></Page>
}
