import { memo, useMemo, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react'
import { newId } from '@rules/id'
import type { BioBlock, BioBlockType, BioDoc } from '@shared/types'
import { countImages, IMAGE_GOAL, validateBio } from '@rules/bio'
import { stopsPosting } from '@rules/lint'
import { themeById, THEMES } from '@rules/bioThemes'
import { offerUndo, useBot, useBotPart, useBots, useEditor } from '@/lib/state'
import { AddChoice, Choice, Issue, WhenSeen } from '@/components/common'
import { TextField } from './TextField'
import { ColourField } from '@/components/Pickers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { BioPreview } from './BioPreview'
import { useBioHtml } from './useBioHtml'

const BLOCK_LABEL: Record<BioBlockType, string> = {
  top: 'Top image', about: 'About (16:9 image)', text: 'Text', quote: 'Quote', scenarios: 'Scenario cards', gallery: 'Gallery',
  info: 'Tokens and first message', discord: 'Discord servers', divider: 'Animated divider', html: 'Free HTML'
}
function makeBlock(type: BioBlockType): BioBlock {
  const id = newId()
  switch (type) {
    case 'about': case 'text': case 'discord': return { id, type, title: '', body: '' }
    case 'quote': return { id, type, body: '' }
    case 'scenarios': case 'info': return { id, type, title: '' }
    case 'gallery': return { id, type, title: '', columns: 2 }
    case 'html': return { id, type, html: '' }
    case 'top': case 'divider': return { id, type }
  }
}

function BlockCard({ block, index, count, onChange, onMove, onRemove }: { block: BioBlock; index: number; count: number; onChange(b: BioBlock): void; onMove(by: number): void; onRemove(): void }): ReactNode {
  const name = BLOCK_LABEL[block.type]
  return (
    <li className="glass-2 rounded-[18px] p-3">
      <div className="flex items-center gap-1">
        <h3 className="flex-1 text-[15px] text-white">{name}</h3>
        {block.type === 'gallery' && <Choice label="Gallery columns" value={block.columns === 1 ? '1' : '2'} onChange={(v) => onChange({ ...block, columns: v === '1' ? 1 : 2 })} options={[['1', 'One column'], ['2', 'Two columns']]} />}
        {block.type === 'top' ? <span className="text-xs text-muted-foreground">Always first</span> : <>
          <Button variant="ghost" size="icon-xs" aria-label={`Move ${name} up`} disabled={index <= 1} onClick={() => onMove(-1)}><ArrowUp /></Button>
          <Button variant="ghost" size="icon-xs" aria-label={`Move ${name} down`} disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown /></Button>
          <Button variant="ghost" size="icon-xs" aria-label={`Remove ${name}`} onClick={onRemove}><Trash2 /></Button>
        </>}
      </div>
      <div className="mt-2 grid gap-2 empty:hidden">
        {'title' in block && <Input aria-label={`Title, ${name}`} placeholder="Title (optional)" value={block.title} onChange={(e) => onChange({ ...block, title: e.target.value })} />}
        {'body' in block && <TextField id={`block-${block.id}`} label="Text" rows={block.type === 'quote' ? 2 : 4} value={block.body} onChange={(body) => onChange({ ...block, body })} />}
        {block.type === 'html' && <Textarea aria-label="HTML code" rows={6} className="font-mono text-[13px]" value={block.html} onChange={(e) => onChange({ ...block, html: e.target.value })} />}
        {block.type === 'scenarios' && <p className="text-sm text-muted-foreground">One card per initial message of the character.</p>}
      </div>
    </li>
  )
}

/** Les blocs et leur thème, dans la fiche. */
function Blocks({ bio, set }: { bio: BioDoc; set(next: Partial<BioDoc>): void }): ReactNode {
  const bot = useBot()
  const bots = useBots().data ?? []
  const usedBy = (theme: string): string => bots.filter((b) => b.id !== bot.id && b.bio.manualHtml === null && b.bio.theme === theme && b.status !== 'idee').map((b) => b.chatName || b.title).slice(0, 2).join(', ')
  const theme = themeById(bio.theme)
  const used = usedBy(bio.theme)
  const latest = (): BioDoc => useEditor.getState().bot?.bio ?? bio
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Choice label="Theme" showLabel value={bio.theme} onChange={(id) => set({ theme: id, accent: null })} options={THEMES.map((t) => [t.id, t.name] as const)} />
        <span className="glass-2 flex h-9 items-center gap-2 rounded-full pr-1.5 pl-4 text-sm text-muted-foreground">Accent<ColourField label="Accent" className="size-6" value={bio.accent ?? theme.accent} onChange={(accent) => set({ accent })} /></span>
        {bio.accent && <Button size="sm" variant="ghost" onClick={() => set({ accent: null })}>Theme colour</Button>}
      </div>
      <p className="mt-1.5 text-sm text-muted-foreground">{theme.description}{used && <span className="text-link"> Already used by {used}.</span>}</p>
      <ol className="mt-3 grid gap-2">
        {bio.blocks.map((block, i) => (
          <BlockCard key={block.id} block={block} index={i} count={bio.blocks.length} onChange={(b) => set({ blocks: bio.blocks.map((x) => (x.id === b.id ? b : x)) })}
            onMove={(by) => {
              const next = bio.blocks.filter((b) => b.id !== block.id)
              next.splice(i + by, 0, block)
              set({ blocks: next })
            }}
            onRemove={() => {
              set({ blocks: bio.blocks.filter((b) => b.id !== block.id) })
              offerUndo(`“${BLOCK_LABEL[block.type]}” removed from the bio.`, () => {
                if (useEditor.getState().bot?.id === bot.id) useEditor.getState().patch({ bio: { ...latest(), blocks: latest().blocks.toSpliced(i, 0, block) } })
              })
            }} />
        ))}
      </ol>
      <AddChoice label="Add a block" className="mt-3" options={(Object.keys(BLOCK_LABEL) as BioBlockType[]).filter((t) => t !== 'top').map((t) => [t, BLOCK_LABEL[t]] as const)} onPick={(t) => set({ blocks: [...bio.blocks, makeBlock(t as BioBlockType)] })} />
    </div>
  )
}

/** La bio, écrite en texte ou HTML, ou montée avec des blocs. L'aperçu suit la frappe. */
export const BioField = memo(function BioField(): ReactNode {
  const bot = useBotPart((b) => ({ id: b.id, bio: b.bio }))
  const patch = useEditor((s) => s.patch)
  const local = useBioHtml(true)
  const final = useBioHtml(false)
  const bio = bot.bio
  const built = bio.manualHtml === null
  const set = (next: Partial<BioDoc>): void => patch({ bio: { ...bio, ...next } })
  const issues = useMemo(() => (final.html.trim() ? validateBio(final.html).filter((i) => !(built && i.code === 'top-missing')) : []), [final.html, built])
  const count = countImages(local.html)
  const change = (mode: 'text' | 'blocks'): void => {
    const before = bio
    set({ manualHtml: mode === 'blocks' ? null : final.html })
    offerUndo(mode === 'blocks' ? 'The bio is now made of blocks.' : 'The blocks became HTML.', () => {
      if (useEditor.getState().bot?.id === bot.id) useEditor.getState().patch({ bio: before })
    })
  }
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-sm font-medium text-white">Bio</h2>
        <span className="text-xs text-faint">{count} images, goal {IMAGE_GOAL.min} to {IMAGE_GOAL.max}</span>
        <Choice label="Write the bio with" className="ml-auto" value={built ? 'blocks' : 'text'} onChange={change} options={[['text', 'Text or HTML'], ['blocks', 'Blocks']]} />
      </div>
      {built ? <Blocks bio={bio} set={set} />
        : <TextField id="bio" label="Text or HTML" optional rows={9} value={bio.manualHtml ?? ''} onChange={(manualHtml) => set({ manualHtml })} placeholder="What people read on the character’s page. HTML works." />}
      {(built || final.html.trim()) && <WhenSeen className="mt-3 h-[420px] overflow-hidden rounded-[18px] border border-edge"><BioPreview html={built ? local.html : final.html} /></WhenSeen>}
      <ul className="mt-1">
        {issues.map((i) => <Issue key={i.code + i.message} level={i.level === 'error' && !stopsPosting(i) ? 'warning' : i.level}>{i.message}</Issue>)}
        {built && final.missing.length > 0 && <Issue level="info">Not on Janitor yet: {final.missing.slice(0, 4).join(', ')}{final.missing.length > 4 && ` and ${final.missing.length - 4} more`}. Accepted images are uploaded when you save.</Issue>}
      </ul>
    </div>
  )
})
