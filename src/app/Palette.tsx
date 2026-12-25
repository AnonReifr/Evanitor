import type { ReactNode } from 'react'
import { api } from '@/platform/api'
import { attempt, BOT_TOOLS, createBot, go, saveNow, useBots, useLorebooks, useTrending, useUi, type View } from '@/lib/state'
import { fromNote } from '@/lib/browse'
import { TOOL_LABEL } from '@/features/characters/tools'
import { openBot } from '@/features/discover/Discover'
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command'

const SCREENS: [string, View][] = [
  ['Discover', { name: 'discover', tab: 'explore' }], ['Creators', { name: 'discover', tab: 'creators' }], ['Liked bots', { name: 'discover', tab: 'saved' }], ['Chats', { name: 'chats', tab: 'chats' }], ['Personas', { name: 'chats', tab: 'personas' }],
  ['My Characters', { name: 'bots' }],
  ['My Lorebooks', { name: 'studio', tab: 'lorebooks' }], ['Create images', { name: 'studio', tab: 'create' }], ['Gallery', { name: 'studio', tab: 'gallery' }], ['PhotoCraft', { name: 'studio', tab: 'photocraft' }],
  ['Notifications', { name: 'notifications' }], ['Following', { name: 'following' }], ['Settings', { name: 'settings' }]
]

/** Recherche globale, Ctrl+K : bots, lorebooks, Trending, écrans et actions. */
export function Palette(): ReactNode {
  const open = useUi((s) => s.palette)
  const setPalette = useUi((s) => s.setPalette)
  const view = useUi((s) => s.view)
  const bots = useBots()
  const lorebooks = useLorebooks()
  const trending = useTrending()
  const run = (action: () => unknown) => (): void => {
    setPalette(false)
    void action()
  }
  const seen = new Set<string>()
  const trend = (trending.data ?? []).filter((t) => !seen.has(t.url || t.id) && seen.add(t.url || t.id))
  return (
    <CommandDialog open={open} onOpenChange={setPalette} title="Search" description="Search a bot, a screen or an action.">
      <CommandInput placeholder="A bot, a screen, an action…" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        {view.name === 'bot' && (
          <CommandGroup heading="Open bot">
            {BOT_TOOLS.map((tool) => <CommandItem key={tool} onSelect={run(() => go({ name: 'bot', id: view.id, tool }))}>{TOOL_LABEL[tool]}</CommandItem>)}
            <CommandItem onSelect={run(saveNow)}>Keep a version<CommandShortcut>Ctrl S</CommandShortcut></CommandItem>
          </CommandGroup>
        )}
        <CommandGroup heading="Actions">
          <CommandItem onSelect={run(createBot)}>Create Character</CommandItem>
          <CommandItem onSelect={run(() => go({ name: 'studio', tab: 'create' }))}>New image<CommandShortcut>Ctrl N</CommandShortcut></CommandItem>
          <CommandItem onSelect={run(() => attempt(() => api.janitor.openPage('myCharacters', '')))}>Open My Characters on Janitor</CommandItem>
          <CommandItem onSelect={run(() => attempt(() => api.janitor.openPage('media', '')))}>Open the Media Library on Janitor</CommandItem>
          <CommandItem onSelect={run(() => attempt(() => api.backup.create(), (p) => `Backup saved: ${p}`))}>Back up everything</CommandItem>
        </CommandGroup>
        <CommandGroup heading="Screens">
          {SCREENS.map(([label, target]) => <CommandItem key={label} onSelect={run(() => go(target))}>{label}</CommandItem>)}
        </CommandGroup>
        <CommandGroup heading="My Characters">
          {bots.data?.map((b) => <CommandItem key={b.id} value={`${b.title} ${b.chatName} ${b.id}`} onSelect={run(() => go({ name: 'bot', id: b.id }))}>{b.title || 'Untitled'}</CommandItem>)}
        </CommandGroup>
        {(lorebooks.data?.length ?? 0) > 0 && (
          <CommandGroup heading="My Lorebooks">
            {lorebooks.data!.map((l) => <CommandItem key={l.id} value={`lorebook ${l.name} ${l.id}`} onSelect={run(() => go({ name: 'lorebook', id: l.id }))}>{l.name || 'Untitled'}</CommandItem>)}
          </CommandGroup>
        )}
        {trend.length > 0 && (
          <CommandGroup heading="Trending">
            {trend.slice(0, 40).map((t) => <CommandItem key={t.id} value={`trending ${t.title} ${t.creator} ${t.id}`} onSelect={run(() => openBot(fromNote(t)))}>{t.title}{t.creator && <span className="ml-2 text-faint">@{t.creator}</span>}</CommandItem>)}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  )
}
