import { useState, type CSSProperties, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Download, ExternalLink, Loader2, UserRound } from 'lucide-react'
import type { BrowseBot } from '@shared/types'
import { siteCount } from '@rules/analysis'
import { fillNames } from '@rules/chat'
import { thumb } from '@/platform'
import { api } from '@/platform/api'
import { useDoing } from '@/lib/doing'
import { attempt, go, useSettings, useUi } from '@/lib/state'
import { exportPng, openCreator, startChat, toggleSaved, useConnected, useSaved } from '@/lib/browse'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { BigTitle } from '@/components/BigTitle'
import { ActionButton, Empty, Mark, More } from '@/components/common'
import { PhoneHead } from '@/components/PhoneHead'
import { useSmall } from '@/lib/screen'
import { Comments } from '@/components/Comments'
import { CARD_GRID } from '@/components/BotCard'
import { MusicPlayer } from '@/components/MusicPlayer'
import { BioFrame } from './BioFrame'
import { Poster } from './Poster'
import { RichText, WithPictures } from '@/components/RichText'
import { Button } from '@/components/ui/button'
import { FollowButton } from './Creators'
import { JanitorCard, useBotList } from './Discover'
import { HeartIcon } from '@/components/Morph'

// ───────────── La fiche ─────────────
export function BotPage({ id, from }: { id: string; from?: BrowseBot }): ReactNode {
  const connected = useConnected()
  const online = from?.online ?? true
  const page = useQuery({ queryKey: ['browseBot', id], queryFn: () => api.browse.bot(id), staleTime: 10 * 60_000, enabled: connected && online })
  const saved = useSaved((s) => s.saved.some((b) => b.id === id))
  const link = useSettings().data?.pages.bot.replace('{param}', encodeURIComponent(id))
  const full = page.data
  const bot: BrowseBot | undefined = full ?? from
  useDoing(bot?.title)
  const others = useBotList({ sort: 'popular', creatorId: full?.creatorId ?? '' }, Boolean(full?.creatorId))
  const more = others.bots.filter((b) => b.id !== id).slice(0, 4)
  const small = useSmall()
  const [fill, setFill] = useState<string | null>(null)
  const back = (): void => { if (!useUi.getState().back()) go({ name: 'discover', tab: 'explore' }) }
  if (!bot) {
    return (
      <div className="p-8 small:p-0 small:px-4">
        {small && <div className="-mx-4"><PhoneHead title="" back={back} /></div>}
        {page.isError ? <Empty title="This character couldn’t be opened" action={<Button variant="secondary" onClick={() => void page.refetch()}>Try again</Button>}>{page.error.message}</Empty>
          : connected ? <Loader2 className="mx-auto mt-20 size-6 animate-spin text-muted-foreground" aria-label="Loading" /> : <Empty title="Sign in to open this character" action={<ActionButton action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton>} />}
      </div>
    )
  }
  const creator = { id: full?.creatorId ?? bot.creatorId, name: full?.creator || bot.creator }
  const stats: [string, string][] = [
    ['Chats', siteCount(bot.chats)], ['Messages', full ? siteCount(full.messages) : '–'], ['Tokens', bot.tokens === null ? '–' : formatNumber(bot.tokens)], ['Proxy', full ? full.allowProxy ? 'Allowed' : 'Not allowed' : '–']
  ]
  const actions = online && <More plain={small} label="Character actions" items={[
    { label: 'Export PNG', icon: Download, disabled: !connected, run: () => exportPng(bot) },
    { label: 'Open on Janitor', icon: ExternalLink, disabled: !link, run: () => go({ name: 'chats', tab: 'chats', url: link }) }
  ]} />
  return (
    <div className="h-full overflow-y-auto">
      {small && <PhoneHead title={bot.title} back={back} extra={actions} main={online && <FollowButton creator={creator} />} />}
      <div className="mx-auto max-w-[1400px] px-8 py-6 max-[900px]:px-4 small:pt-1">
        {!small && <div className="mb-6 flex flex-wrap items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => { if (useUi.getState().past.at(-1)?.name === 'discover') back(); else go({ name: 'discover', tab: 'explore' }) }}><ArrowLeft />Discover</Button>
          {online && <FollowButton creator={creator} />}
          <span className="flex-1" />
          {actions}
        </div>}

        <div className="grid grid-cols-[minmax(0,1fr)_320px] gap-8 max-[900px]:grid-cols-1 small:gap-4">
          <aside className="self-start min-[900px]:order-2 min-[900px]:sticky min-[900px]:top-0">
            <div className="bot-side glass-2 overflow-hidden rounded-[22px] p-2">
              <div className="bot-hero cut relative aspect-[4/5] overflow-hidden rounded-[16px] bg-well">
                {bot.avatarUrl ? <Poster src={bot.avatarUrl.replace(/width=\d+/, 'width=1200')} low={thumb(bot.avatarUrl, 600)} /> : <span className="grid size-full place-items-center text-7xl font-extrabold text-heading/20">{bot.title.charAt(0)}</span>}
                <button type="button" onClick={() => toggleSaved({ ...bot, creatorId: creator.id })} aria-pressed={saved} aria-label={saved ? 'Unlike' : 'Like'} className="bot-like glass-3 absolute top-3 right-3 grid size-10 place-items-center !rounded-full">
                  <HeartIcon on={saved} className="size-[18px]" />
                </button>
              </div>
              <Mark className="bot-mark" />
              {small ? <BigTitle as="p" className="bot-title px-2 pt-3 text-lg leading-snug font-bold text-heading">{bot.title}</BigTitle> : <BigTitle className="bot-title px-2 pt-4 text-2xl leading-tight font-extrabold tracking-[-0.03em]">{bot.title}</BigTitle>}
              {creator.name && (
                <button type="button" onClick={() => openCreator({ ...bot, creatorId: creator.id, creator: creator.name })} className="mx-1 mt-1 flex max-w-full items-center gap-2 rounded-full px-1 py-1 pr-3 text-left text-link hover:bg-hover"><UserRound className="size-4 shrink-0" /><span className="truncate">@{creator.name}</span></button>
              )}
              <dl className="bot-stats grid grid-cols-2 gap-2 p-2">
                {stats.map(([label, value]) => (
                  <div key={label} className="rounded-[14px] bg-tint/5 px-3 py-2">
                    <dt className="text-xs text-faint">{label}</dt>
                    <dd className="font-semibold text-heading tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              {full?.music && <div className="px-2 pt-1"><MusicPlayer track={full.music} /></div>}
              <div className="grid gap-2 p-2">
                <ActionButton size="lg" disabled={!online || !connected} action={() => startChat(id)}>Start RP Chat</ActionButton>
              </div>
            </div>
          </aside>

          <div className="min-w-0">
            {page.isError && <div className="mb-6"><Empty title="Janitor didn’t send the full page" action={<Button variant="secondary" onClick={() => void page.refetch()}>Try again</Button>}>{page.error.message}</Empty></div>}
            <section className="bio glass-read rounded-[22px] p-6 small:p-4" data-filled={fill !== null || undefined} style={fill ? { '--bio-fill': fill } as CSSProperties : undefined}>
              {full?.bioHtml ? <BioFrame html={full.bioHtml} onFill={setFill} /> : <div className="leading-relaxed whitespace-pre-line">{bot.description ? <WithPictures text={bot.description} /> : (page.isFetching ? 'Reading the page…' : 'No description.')}</div>}
              {bot.tags.length > 0 && <div className="bio-tags mt-4 flex flex-wrap gap-1.5">{bot.tags.map((t) => <span key={t} className="rounded-full border border-edge px-3 py-1 text-sm text-muted-foreground">{t}</span>)}</div>}
            </section>
            {full && full.greetings.length > 0 && (
              <details className="fold glass-2 mt-4 rounded-[22px] p-5"><summary className="cursor-pointer font-semibold text-heading">First message{full.greetings.length > 1 && ` (${full.greetings.length} versions)`}</summary>
                <div className="mt-3 space-y-4 leading-relaxed">{full.greetings.map((g, i) => <div key={i} className={cn(i > 0 && 'border-t border-edge pt-4')}><RichText text={fillNames(g, 'you', full.name)} /></div>)}</div>
              </details>
            )}
            {full?.definition && (
              <details className="fold glass-2 mt-4 rounded-[22px] p-5"><summary className="cursor-pointer font-semibold text-heading">Definition, shown by its creator</summary>
                <div className="mt-3 space-y-4">{([['Personality', full.definition.personality], ['Scenario', full.definition.scenario], ['Example dialogs', full.definition.examples]] as const).filter(([, t]) => t).map(([label, t]) => <div key={label}><p className="mb-1 text-sm text-faint">{label}</p><div className="whitespace-pre-wrap"><WithPictures text={t} /></div></div>)}</div>
              </details>
            )}
            {online && connected && <Comments characterId={id} ready={full !== undefined} owner={full?.mine ?? false} />}
            {more.length > 0 && (
              <section className="mt-10">
                <h2 className="mb-3 text-xl">More from @{creator.name}</h2>
                <div className={CARD_GRID}>{more.map((b) => <JanitorCard key={b.id} bot={b} />)}</div>
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
