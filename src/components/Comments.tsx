import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { ArrowDownWideNarrow, Loader2, Pin, PinOff, ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react'
import type { Review, ReviewSort } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, go, queryClient, removeLater, useHidden } from '@/lib/state'
import { splitComment } from '@rules/comments'
import { formatDate, shortDate } from '@/lib/format'
import { useSmall } from '@/lib/screen'
import { cn } from '@/lib/utils'
import { AppSelect } from './AppSelect'
import { ActionButton, Choice, Empty, More } from './common'
import { Gif, withEmojis } from './Gif'
import { CreatorFace } from '@/features/discover/Creators'
import { RichText } from './RichText'
import { Button } from './ui/button'
import { Textarea } from './ui/textarea'
import { HeartIcon } from './Morph'

/** Le texte, ses emojis, puis son GIF. Le code du GIF ne s'affiche jamais. */
function Said({ review }: { review: Review }): ReactNode {
  const { text, gif } = splitComment(review.text)
  return <>{text && <RichText text={text} plain={withEmojis} />}{gif && <Gif gif={gif} />}</>
}
const FIRST = 2
function Comment({ review, owner, isReply = false, onRemoved }: { review: Review; owner: boolean; isReply?: boolean; onRemoved(): unknown }): ReactNode {
  const [liked, setLiked] = useState(review.liked)
  const [text, setText] = useState('')
  const replies = useQuery({ queryKey: ['replies', review.id], queryFn: () => api.browse.replies(review.id), enabled: !isReply && review.replies > 0, staleTime: 10 * 60_000 })
  const hidden = useHidden()
  const likes = review.likes + Number(liked) - Number(review.liked)
  const small = useSmall()
  const [replying, setReplying] = useState(false), [every, setEvery] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => { if (replying) field.current?.focus() }, [replying])
  const like = (): void => {
    setLiked(!liked)
    void attempt(async () => { await api.browse.likeReview(review.id, isReply); return true }).then((ok) => { if (!ok) setLiked(liked) })
  }
  const pin = (): Promise<unknown> => attempt(async () => { await api.browse.pinReview(review.id, !review.pinned); await onRemoved() }, review.pinned ? 'Comment unpinned.' : 'Comment pinned at the top.')
  const remove = (): void => removeLater([`review:${review.id}`], 'Comment deleted.', async () => { await api.browse.removeReview(review.id, isReply); await onRemoved() })
  const reply = (e: React.FormEvent): void => {
    e.preventDefault()
    const said = text.trim()
    if (!said) return
    setText('')
    void attempt(async () => { await api.browse.postReply(review.id, said); return true }, 'Reply posted on Janitor.').then((ok) => {
      if (!ok) return setText(said)
      setReplying(false)
      setEvery(true)
      void queryClient.fetchQuery({ queryKey: ['replies', review.id], queryFn: () => api.browse.replies(review.id) }).catch(() => undefined)
    })
  }
  const answers = (replies.data ?? []).filter((r) => !hidden.has(`review:${r.id}`))
  const answer = (r: Review): ReactNode => <Comment key={r.id} review={r} owner={owner} isReply onRemoved={() => replies.refetch()} />
  const visit = (): void => go({ name: 'creator', id: review.userId, title: review.userName })
  if (small) return (
    <li className={cn('comment', isReply ? 'pt-2.5' : 'py-3')}>
      <div className="flex min-h-8 items-center gap-2 text-sm">
        <button type="button" data-bare onClick={visit} className="relative flex min-w-0 items-center gap-2 font-semibold text-heading after:absolute after:-inset-2 after:content-['']"><CreatorFace creator={review} className="size-8" /><span className="truncate">@{review.userName}</span></button>
        {review.positive !== null && (review.positive ? <ThumbsUp className="size-3.5 shrink-0 text-heading" aria-label="Recommends it" /> : <ThumbsDown className="size-3.5 shrink-0 text-faint" aria-label="Doesn’t recommend it" />)}
        <span className="shrink-0 text-xs text-faint">{shortDate(review.at)}</span>
        {owner && !isReply ? <ActionButton size="icon-sm" variant="ghost" className="-my-1 ml-auto" aria-label={review.pinned ? 'Unpin the comment' : 'Pin the comment'} action={pin}><Pin className={cn('size-4', review.pinned ? 'fill-primary text-primary' : 'text-faint')} /></ActionButton>
          : review.pinned && <Pin className="size-3.5 shrink-0 fill-primary text-primary" aria-label="Pinned" />}
      </div>
      <div className="mt-1 text-[15px] leading-normal break-words"><Said review={review} /></div>
      <div className="mt-0.5 -ml-2.5 flex items-center text-[13px] text-muted-foreground">
        <Button size="sm" variant="ghost" className="gap-1.5 px-2.5 text-[13px]" aria-pressed={liked} aria-label={`Like the comment of ${review.userName}`} onClick={like}><HeartIcon on={liked} className="size-4" />{likes}</Button>
        {!isReply && <Button size="sm" variant="ghost" className="px-2.5 text-[13px]" aria-expanded={replying} aria-label={`Reply to ${review.userName}`} onClick={() => setReplying(!replying)}>Reply</Button>}
        {(review.mine || owner) && <More plain className="ml-auto text-faint" label={`Actions for the comment of ${review.userName}`} items={[{ label: 'Delete', icon: Trash2, danger: true, run: remove }]} />}
      </div>
      {!isReply && <>
        {replying && (
          <form className="mt-1 flex gap-2" onSubmit={reply}>
            <input ref={field} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a reply…" aria-label={`Your reply to ${review.userName}`} className="glass-2 h-10 min-w-0 flex-1 rounded-full px-4 text-base outline-none placeholder:text-faint" />
            <Button type="submit" variant="secondary" disabled={!text.trim()}>Send</Button>
          </form>
        )}
        {answers.length > 0 && <ul className="pl-6">{(every ? answers : answers.slice(0, FIRST)).map(answer)}</ul>}
        {answers.length > FIRST && !every && <Button size="sm" variant="ghost" className="ml-3.5 px-2.5 text-[13px] text-link" onClick={() => setEvery(true)}>View {answers.length} replies</Button>}
      </>}
    </li>
  )
  return (
    <li className={cn('comment', !isReply && 'glass-2 rounded-[18px] p-4')}>
      <div className="flex items-center gap-2.5 text-sm">
        <button type="button" onClick={() => go({ name: 'creator', id: review.userId, title: review.userName })} className="flex min-w-0 items-center gap-2.5 rounded-full pr-2 font-semibold text-heading hover:bg-hover"><CreatorFace creator={review} className="size-8" /><span className="truncate">@{review.userName}</span></button>
        {review.positive !== null && (review.positive ? <ThumbsUp className="size-4 text-heading" aria-label="Recommends it" /> : <ThumbsDown className="size-4 text-faint" aria-label="Doesn’t recommend it" />)}
        <span className="text-faint">{review.at && formatDate(review.at)}{review.pinned && ' · pinned'}</span>
      </div>
      <div className="mt-1.5 break-words"><Said review={review} /></div>
      <div className="mt-1 flex items-center gap-1">
        <Button size="sm" variant="ghost" aria-pressed={liked} aria-label={`Like the comment of ${review.userName}`} onClick={like}><HeartIcon on={liked} />{likes}</Button>
        {owner && !isReply && <ActionButton size="icon-sm" variant="ghost" aria-label={review.pinned ? 'Unpin the comment' : 'Pin the comment'} title={review.pinned ? 'Unpin' : 'Pin'} action={pin}>{review.pinned ? <PinOff /> : <Pin />}</ActionButton>}
        {(review.mine || owner) && <Button size="icon-sm" variant="ghost" className="hover:text-destructive" aria-label={review.mine ? 'Delete my comment' : `Delete the comment of ${review.userName}`} title="Delete" onClick={remove}><Trash2 /></Button>}
      </div>
      {!isReply && (
        <>
          {replies.isFetching && !replies.data && <Loader2 className="mt-2 size-4 animate-spin text-muted-foreground" aria-label="Reading replies" />}
          {answers.length > 0 && <ul className="mt-3 space-y-3 border-l border-edge pl-4">{answers.map(answer)}</ul>}
          <form className="mt-3 flex gap-2" onSubmit={reply}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a reply" aria-label={`Reply to ${review.userName}`} className="glass-2 h-9 min-w-0 flex-1 rounded-full px-4 text-sm outline-none placeholder:text-faint" />
            <Button type="submit" size="sm" variant="secondary" disabled={!text.trim()}>Reply</Button>
          </form>
        </>
      )}
    </li>
  )
}

const ORDERS = [['likes', 'Most liked'], ['latest', 'Latest'], ['oldest', 'Oldest']] as const
/** Les commentaires d'un bot sur Janitor. Sur les miens, je peux épingler et supprimer n'importe lequel. */
export function Comments({ characterId, ready, owner }: { characterId: string; ready: boolean; owner: boolean }): ReactNode {
  const [sort, setSort] = useState<ReviewSort>('likes')
  const [text, setText] = useState('')
  const [positive, setPositive] = useState(true)
  const list = useInfiniteQuery({
    queryKey: ['reviews', characterId, sort], enabled: ready, initialPageParam: 1, staleTime: 5 * 60_000,
    queryFn: ({ pageParam }) => api.browse.reviews(characterId, sort, pageParam), getNextPageParam: (last, all) => (last.more ? all.length + 1 : undefined)
  })
  const hidden = useHidden()
  const small = useSmall()
  const [writing, setWriting] = useState(false)
  const open = !small || writing || text !== ''
  const reload = (): Promise<void> => queryClient.resetQueries({ queryKey: ['reviews', characterId] })
  const items = [...new Map((list.data?.pages ?? []).flatMap((p) => p.items).map((r) => [r.id, r])).values()].filter((r) => !hidden.has(`review:${r.id}`)).sort((a, b) => Number(b.pinned) - Number(a.pinned))
  return (
    <section className="mt-8 small:mt-6">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-xl small:text-lg">Comments</h2>
        {/* Au téléphone, trier est une icône, comme en haut des pages. */}
        {small
          ? <AppSelect label="Order of the comments" className="ml-auto grid size-10 place-items-center text-muted-foreground" face={<ArrowDownWideNarrow className="size-5" />} value={sort} onChange={setSort} options={ORDERS} />
          : <Choice label="Order of the comments" className="ml-auto" value={sort} onChange={setSort} options={ORDERS} />}
      </div>
      <form data-writing className="mb-4 small:mb-1" onSubmit={(e) => {
        e.preventDefault()
        const comment = text.trim()
        if (!comment) return
        setText('')
        void attempt(async () => { await api.browse.postReview(characterId, comment, positive); return true }, 'Comment posted on Janitor.').then((ok) => { if (!ok) return setText(comment); setWriting(false); void reload() })
      }}>
        <Textarea value={text} onChange={(e) => setText(e.target.value)} onFocus={() => setWriting(true)} rows={open ? 2 : 1} maxLength={2048} placeholder={small ? 'Write a comment…' : 'Write a comment. It’s public on Janitor.'} aria-label="Write a comment" className={cn(!open && 'min-h-11 rounded-full py-2.5')} />
        {open && <div className="mt-2 flex items-center justify-end gap-1">
          <Button type="button" size="icon-sm" variant="ghost" aria-pressed={positive} aria-label="I recommend it" title="I recommend it" onClick={() => setPositive(true)}><ThumbsUp className={cn(positive && 'fill-heading text-heading')} /></Button>
          <Button type="button" size="icon-sm" variant="ghost" aria-pressed={!positive} aria-label="I don’t recommend it" title="I don’t recommend it" onClick={() => setPositive(false)}><ThumbsDown className={cn(!positive && 'fill-heading text-heading')} /></Button>
          <Button type="submit" size="sm" variant="secondary" disabled={!ready || !text.trim()}>Comment</Button>
        </div>}
      </form>
      {list.isError && <Empty title="The comments couldn’t be read" action={<Button variant="secondary" onClick={() => void list.refetch()}>Try again</Button>}>{list.error.message}</Empty>}
      {ready && list.isPending && <Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" aria-label="Reading comments" />}
      {list.isSuccess && items.length === 0 && <p className="glass-2 rounded-[18px] px-4 py-6 text-center text-sm text-muted-foreground">No comments yet.</p>}
      <ul aria-label="Comments" className={small ? 'comments divide-y divide-edge' : 'comments space-y-2'}>{items.map((r) => <Comment key={r.id} review={r} owner={owner} onRemoved={reload} />)}</ul>
      {list.hasNextPage && <div className="mt-4 flex justify-center"><Button variant="secondary" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage && <Loader2 className="animate-spin" />}Show more comments</Button></div>}
    </section>
  )
}
