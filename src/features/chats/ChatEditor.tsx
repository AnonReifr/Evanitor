import { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { INLINE } from '@/components/RichText'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

const kindOf = (part: string): string => (part.startsWith('**') ? 'bold' : part.startsWith('*') || part.startsWith('_') ? 'italic' : part.startsWith('`') ? 'code' : part.startsWith('![') ? 'image' : 'dialogue')
/** Zone de modification d'un message. colorful : le même texte, coloré, est posé juste derrière la zone transparente. */
export function ChatEditor({ colorful, value, className, ...props }: Omit<ComponentProps<'textarea'>, 'value'> & { colorful: boolean; value: string }): ReactNode {
  const behind = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => { if (behind.current && box.current) behind.current.scrollTop = box.current.scrollTop })
  return (
    <div className={cn('chat-edit relative', colorful && 'chat-edit-colorful rounded-[18px] bg-card', className)}>
      {colorful && (
        <div ref={behind} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden border border-transparent px-4 py-2.5 break-words whitespace-pre-wrap">
          {value.split(INLINE).map((part, i) => (i % 2 ? <span key={i} className={`chat-${kindOf(part)}`}>{part}</span> : part))}{'\n'}
        </div>
      )}
      <Textarea ref={box} value={value} {...props} className="relative" onScroll={(e) => { if (behind.current) behind.current.scrollTop = e.currentTarget.scrollTop }} />
    </div>
  )
}
