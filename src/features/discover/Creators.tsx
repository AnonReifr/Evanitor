import { useCallback, useRef, useState, type ReactNode } from 'react'
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query'
import { ArrowLeft, Loader2, UserRound } from 'lucide-react'
import type { BrowseBot, Creator, CreatorCustom } from '@shared/types'
import { compact } from '@rules/analysis'
import { api } from '@/platform/api'
import { attempt, go, goBack, useUi } from '@/lib/state'
import { setFollow, useConnected, useFollowing } from '@/lib/browse'
import { ActionButton, Choice, Empty, Page } from '@/components/common'
import { BigTitle } from '@/components/BigTitle'
import { PhoneHead } from '@/components/PhoneHead'
import { SheetField } from '@/components/Sheet'
import { useSmall } from '@/lib/screen'
import { BotCardSkeleton, CARD_GRID } from '@/components/BotCard'
import { WithPictures } from '@/components/RichText'
import { CreatorFrame } from './CreatorFrame'
import { Button } from '@/components/ui/button'
import { JanitorCard, ShowMore, useBotList } from './Discover'
import { FollowFace } from '@/components/Morph'

export function CreatorFace({ creator, className = 'size-14' }: { creator: Pick<Creator, 'avatarUrl'>; className?: string }): ReactNode {
  return <span className={`${className} grid shrink-0 place-items-center overflow-hidden rounded-full border-2 border-edge-strong bg-well`}>{creator.avatarUrl ? <img src={creator.avatarUrl} alt="" loading="lazy" className="size-full object-cover" /> : <UserRound className="size-1/2 text-faint" />}</span>
}
/** Même bouton partout. Désactivé tant que l'identifiant du créateur n'est pas lu. */
export function FollowButton({ creator, label, variant = 'secondary' }: { creator: Pick<Creator, 'id' | 'name'> & Partial<Creator>; label?: string; variant?: 'secondary' | 'default' }): ReactNode {
  const list = useFollowing()
  const on = list.data?.some((c) => c.id === creator.id) ?? false
  return <Button size="sm" className="px-2.5" variant={variant} disabled={!creator.id || !list.isSuccess} aria-pressed={on} aria-label={label ? `${on ? 'Unfollow' : 'Follow'} ${label}` : undefined} onClick={() => void setFollow(creator, !on)}><FollowFace on={on} /></Button>
}
export function CreatorCard({ creator }: { creator: Creator }): ReactNode {
  return (
    <li className="glass-2 flex items-center gap-3 rounded-[18px] p-3">
      <button type="button" onClick={() => go({ name: 'creator', id: creator.id, title: creator.name })} className="flex min-w-0 flex-1 items-center gap-3 rounded-[14px] text-left hover:bg-hover">
        <CreatorFace creator={creator} />
        <span className="min-w-0"><span className="block leading-snug font-semibold text-heading [overflow-wrap:anywhere]">@{creator.name}</span>{creator.followers !== null && <span className="text-sm text-faint">{compact(creator.followers)} followers</span>}</span>
      </button>
      <FollowButton creator={creator} label={creator.name} />
    </li>
  )
}

export function Following(): ReactNode {
  const connected = useConnected()
  const list = useFollowing()
  const latest = useBotList({ sort: 'latest', following: true }, (list.data?.length ?? 0) > 0)
  if (!connected) return <Page jp="応援" title="Following" back={goBack}><Empty title="Sign in to see who you follow" action={<ActionButton action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton>} /></Page>
  return (
    <Page jp="応援" title="Following" back={goBack} tools={{}} intro="The creators you follow on Janitor, and their newest bots.">
      {list.isError && <Empty title="Your creators couldn’t be read" action={<Button variant="secondary" onClick={() => void list.refetch()}>Try again</Button>}>{list.error.message}</Empty>}
      {list.isPending && <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading" />}
      {list.data?.length === 0 && <Empty title="You don’t follow anyone yet">The Follow button is on every bot’s page.</Empty>}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,340px),1fr))] gap-4 small:gap-2.5">{list.data?.map((c) => <CreatorCard key={c.id} creator={c} />)}</ul>
      {latest.bots.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-4 text-xl">Newest from them</h2>
          <ul className={CARD_GRID}>{latest.bots.map((b) => <li key={b.id}><JanitorCard bot={b} /></li>)}</ul>
          {(latest.more || latest.loading) && <ShowMore loading={latest.loading} onClick={latest.next} />}
        </section>
      )}
    </Page>
  )
}

export function CreatorPage({ id, title }: { id: string; title?: string }): ReactNode {
  const connected = useConnected()
  const profile = useQuery({ queryKey: ['creator', id], queryFn: () => api.browse.creator(id), staleTime: 10 * 60_000, enabled: connected })
  const custom = profile.data?.custom
  return custom ? <CustomPage creator={profile.data!} custom={custom} /> : <PlainPage id={id} title={title} profile={profile} />
}
type Order = 'latest' | 'popular'
const ORDERS = [['popular', 'Popular'], ['latest', 'Newest']] as const
const home = (): void => { if (!useUi.getState().back()) go({ name: 'discover', tab: 'explore' }) }
const Back = (): ReactNode => <Button variant="ghost" size="sm" onClick={() => go({ name: 'discover', tab: 'explore' })}><ArrowLeft />Discover</Button>

/** Le créateur a décoré sa page : elle s'affiche comme il l'a faite. Seule la barre du haut est à l'app. */
function CustomPage({ creator, custom }: { creator: Creator; custom: CreatorCustom }): ReactNode {
  const [sort, setSort] = useState<Order>('popular')
  const [page, setPage] = useState(1)
  const list = useQuery({ queryKey: ['creatorBots', creator.id, sort, page], queryFn: () => api.browse.bots({ sort, creatorId: creator.id, page }), staleTime: 10 * 60_000, placeholderData: keepPreviousData })
  const size = useRef(0)
  if (page === 1 && list.data && !list.isPlaceholderData) size.current = list.data.items.length
  const following = useFollowing().data?.some((c) => c.id === creator.id) ?? false
  const follow = useCallback(() => void setFollow(creator, !following), [creator, following])
  const small = useSmall()
  const bySort = <Choice label="Order of the bots" className="small:w-full" value={sort} onChange={(next) => { setSort(next); setPage(1) }} options={ORDERS} />
  return (
    <div className="flex h-full flex-col">
      {small ? <PhoneHead title={`@${creator.name}`} back={home} filter={{ on: sort !== 'popular', label: 'Order of the bots', body: <SheetField label="Sort">{bySort}</SheetField> }} main={<FollowButton creator={creator} />} /> : <div className="flex flex-wrap items-center gap-3 border-b border-edge px-4 py-2.5">
        <Back />
        <h1 className="min-w-0 truncate text-base font-semibold">@{creator.name}</h1>
        <FollowButton creator={creator} />
        <span className="flex-1" />
        {list.isFetching && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Reading" />}
        {bySort}
      </div>}
      {list.isPending ? <Loader2 className="mx-auto mt-20 size-6 animate-spin text-muted-foreground" aria-label="Loading" />
        : <CreatorFrame creator={creator} custom={custom} following={following} onFollow={follow} bots={list.data?.items ?? NONE} page={page} pages={size.current && list.data?.total ? Math.ceil(list.data.total / size.current) : 1} onPage={setPage} />}
    </div>
  )
}
const NONE: BrowseBot[] = []

function PlainPage({ id, title, profile }: { id: string; title?: string; profile: UseQueryResult<Creator> }): ReactNode {
  const [sort, setSort] = useState<Order>('popular')
  const bots = useBotList({ sort, creatorId: id }, true)
  const creator: Creator = profile.data ?? { id, name: title ?? '…', avatarUrl: null, followers: null, about: '' }
  const small = useSmall()
  return (
    <div className="h-full overflow-y-auto">
      {small && <PhoneHead title={`@${creator.name}`} back={home} main={<FollowButton creator={creator} />} />}
      <div className="mx-auto max-w-[1400px] px-8 py-6 max-[900px]:px-4 small:pt-1">
        {!small && <Back />}
        <header className="mt-4 mb-8 flex flex-wrap items-center gap-5 small:mt-0 small:mb-4 small:gap-3">
          <CreatorFace creator={creator} className="size-24 small:size-14" />
          <div className="min-w-0 flex-1">
            {!small && <BigTitle className="page-title text-[38px]">{`@${creator.name}`}</BigTitle>}
            <p className="mt-1 text-muted-foreground">{[creator.followers !== null && `${compact(creator.followers)} followers`, bots.total !== null && `${bots.total} ${bots.total === 1 ? 'bot' : 'bots'}`].filter(Boolean).join(' · ')}</p>
          </div>
          {!small && <FollowButton creator={creator} />}
        </header>
        {profile.isError && <Empty title="This profile couldn’t be read">{profile.error.message}</Empty>}
        {creator.about && <div className="glass-read mb-8 max-w-[80ch] rounded-[22px] p-5 whitespace-pre-line"><WithPictures text={creator.about} /></div>}
        <div className="mb-4 flex items-center justify-between"><h2 className="text-xl">Bots</h2><Choice label="Order of the bots" value={sort} onChange={setSort} options={ORDERS} /></div>
        {bots.error && <Empty title="These bots couldn’t be read">{bots.error}</Empty>}
        {!bots.loading && !bots.error && bots.bots.length === 0 && <p className="text-muted-foreground">No public bot.</p>}
        <ul className={CARD_GRID}>{bots.bots.map((b) => <li key={b.id}><JanitorCard bot={b} /></li>)}{bots.loading && bots.bots.length === 0 && Array.from({ length: 5 }, (_, i) => <li key={i}><BotCardSkeleton /></li>)}</ul>
        {bots.bots.length > 0 && (bots.more || bots.loading) && <ShowMore loading={bots.loading} onClick={bots.next} />}
      </div>
    </div>
  )
}
