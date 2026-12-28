import { useEffect, type ReactNode } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { CheckCheck, Loader2 } from 'lucide-react'
import type { JanitorNotice } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, go, goBack, queryClient, useUi } from '@/lib/state'
import { useConnected } from '@/lib/browse'
import { groupNotices, type NoticeGroup } from '@rules/comments'
import { formatDate, shortDate } from '@/lib/format'
import { useSmall } from '@/lib/screen'
import { cn } from '@/lib/utils'
import { ActionButton, Empty, Page } from '@/components/common'
import { Button } from '@/components/ui/button'
import { CreatorFace } from '@/features/discover/Creators'

/** Ouvre dans l'app ce que la notification désigne ; une page sans équivalent s'ouvre telle quelle. */
function follow(notice: JanitorNotice): void {
  if (!notice.url) return
  const { pathname } = new URL(notice.url)
  const id = /[0-9a-f]{8}-[0-9a-f-]{27}/i.exec(pathname)?.[0]
  if (id && /^\/characters\//.test(pathname)) go({ name: 'discoverBot', id })
  else if (id && /^\/profiles\//.test(pathname)) go({ name: 'creator', id })
  else go({ name: 'chats', tab: 'chats', url: notice.url })
}

function useNotices(on: boolean) {
  const list = useInfiniteQuery({
    queryKey: ['notices'], enabled: on, initialPageParam: 1, refetchOnMount: 'always',
    queryFn: ({ pageParam }) => api.browse.notices(pageParam), getNextPageParam: (last, all) => (last.more ? all.length + 1 : undefined)
  })
  const items = [...new Map((list.data?.pages ?? []).flatMap((p) => p.items).map((n) => [n.id, n])).values()]
  /** Sans identifiant : toutes. */
  const mark = (ids?: string[]): void => { queryClient.setQueryData<typeof list.data>(['notices'], (data) => data && { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n)) })) }) }
  const markAll = async (): Promise<void> => { if (await attempt(async () => { await api.browse.readNotice(''); return true })) mark() }
  const visit = (notice: JanitorNotice, ids: string[]): void => {
    const fresh = items.filter((n) => ids.includes(n.id) && !n.read).map((n) => n.id)
    mark(fresh)
    for (const id of fresh) void attempt(() => api.browse.readNotice(id))
    follow(notice)
  }
  return { list, items, unread: items.some((n) => !n.read), markAll, visit }
}
/** Une ligne : l'avatar, une seule phrase, la date. */
function Line({ notice: n, onOpen }: { notice: NoticeGroup; onOpen(): void }): ReactNode {
  return (
    <li>
      <button type="button" className="flex min-h-15 w-full items-center gap-3 py-2.5 text-left" onClick={onOpen}>
        <span className="relative shrink-0"><CreatorFace creator={n} className="size-10" />{!n.read && <span className="absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-app bg-primary" aria-label="New" role="img" />}</span>
        <span className="min-w-0 flex-1"><span className={cn('line-clamp-2 text-[15px] leading-snug [overflow-wrap:anywhere]', n.read ? 'text-muted-foreground' : 'text-foreground')}>{n.line.before}{n.line.name && <b className="font-semibold text-heading">{n.line.name}</b>}{n.line.after}</span></span>
        <span className="shrink-0 self-start pt-1 text-xs text-faint tabular-nums">{shortDate(n.at)}{n.ids.length > 1 && <span className="block text-right">×{n.ids.length}</span>}</span>
      </button>
    </li>
  )
}

function FromJanitor({ notices: { list, items, unread, markAll, visit } }: { notices: ReturnType<typeof useNotices> }): ReactNode {
  const small = useSmall()
  return (
    <section className="mb-10 small:mb-6">
      {!small && <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-xl">On Janitor</h2>
        {unread && <ActionButton size="sm" variant="secondary" action={markAll}><CheckCheck />Mark all as read</ActionButton>}
      </div>}
      {list.isError && <Empty title="Your notifications couldn’t be read" action={<Button variant="secondary" onClick={() => void list.refetch()}>Try again</Button>}>{list.error.message}</Empty>}
      {list.isPending && <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading" />}
      {list.isSuccess && items.length === 0 && <p className="text-muted-foreground">Nothing new on Janitor.</p>}
      {items.length > 0 && small && <ul aria-label="On Janitor" className="divide-y divide-edge">{groupNotices(items).map((n) => <Line key={n.id} notice={n} onOpen={() => visit(n, n.ids)} />)}</ul>}
      {items.length > 0 && !small && (
        <ul className="glass-2 divide-y divide-edge overflow-hidden rounded-[22px]">
          {items.map((n) => (
            <li key={n.id}>
              <button type="button" className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-hover" onClick={() => visit(n, [n.id])}>
                <span className={cn('size-2 shrink-0 rounded-full', n.read ? 'bg-tint/15' : 'bg-primary')} aria-label={n.read ? 'Read' : 'New'} />
                <CreatorFace creator={n} className="size-10" />
                <span className="min-w-0 flex-1"><span className={cn('block', !n.read && 'font-semibold text-heading')}>{n.title}</span>{n.body && <span className="line-clamp-2 block text-sm text-muted-foreground">{n.body}</span>}</span>
                <span className="shrink-0 text-xs text-faint">{n.at && formatDate(n.at)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && <div className="mt-4 flex justify-center"><Button variant="secondary" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Show more</Button></div>}
    </section>
  )
}

export function Notifications(): ReactNode {
  const connected = useConnected()
  const notices = useUi((s) => s.notices)
  const queue = useUi((s) => s.queue)
  const setup = useUi((s) => s.setup)
  // Tout ce qui arrive pendant que la page est ouverte est lu aussi.
  useEffect(() => useUi.setState({ unread: 0 }), [notices])
  const small = useSmall()
  const janitor = useNotices(connected)
  return (
    <Page jp="通知" title="Notifications" back={goBack} tools={{ extra: janitor.unread && <ActionButton variant="ghost" size="icon" aria-label="Mark all as read" action={janitor.markAll}><CheckCheck /></ActionButton> }}>
      <div className="max-w-3xl">
        {(setup.running || queue.length > 0) && (
          <p role="status" className="glass-2 mb-4 flex items-center gap-2 rounded-[18px] px-4 py-3 text-sm">
            <Loader2 className="size-4 animate-spin text-link" />{setup.running ? `Reading your account: ${setup.step}` : `${queue.length} request${queue.length === 1 ? '' : 's'} to Janitor in progress.`}
          </p>
        )}
        {connected && <FromJanitor notices={janitor} />}
        <h2 className="mb-3 text-xl small:mb-1 small:text-base">In this app</h2>
        {notices.length === 0 ? <Empty title="No notifications yet">What the app does in the background shows up here.</Empty> : (
          <ol className="glass-2 divide-y divide-edge rounded-[22px] small:rounded-none small:border-0 small:bg-transparent small:shadow-none">
            {notices.map((n) => (
              <li key={n.id} className="flex items-baseline gap-3 px-5 py-3 small:px-0 small:text-[15px]">
                <span className={cn('size-2 shrink-0 rounded-full', n.level === 'success' ? 'bg-heading' : 'bg-primary')} />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{n.message}</span>
                <span className="shrink-0 text-xs text-faint tabular-nums">{small ? shortDate(new Date(n.at).toISOString()) : new Date(n.at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Page>
  )
}
