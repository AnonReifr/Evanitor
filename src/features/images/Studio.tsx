import { useEffect, useState, type ReactNode } from 'react'
import { ChevronUp, ClipboardPaste, ExternalLink, KeyRound, LogIn, SlidersHorizontal } from 'lucide-react'
import type { StudioSite, StudioState } from '@shared/types'
import { SITES, siteOf } from '@rules/create'
import { api } from '@/platform/api'
import { attempt } from '@/lib/state'
import { cn } from '@/lib/utils'
import { MOBILE } from '@/platform'
import { PhoneHead } from '@/components/PhoneHead'
import { Sheet } from '@/components/Sheet'
import { useSmall } from '@/lib/screen'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Go, Prompt } from './Prompt'
import { Results, useFilters } from './Results'
import { Side } from './Side'
import { byPage, HERE, useCatalog, useComfy, useEngine, useGallery, wake } from './store'

const STATUS = { ready: ['Ready', 'bg-ok'], generating: ['Generating', 'bg-primary animate-pulse'], offline: ['Offline', 'bg-faint'] } as const
/** Éteint, un clic le démarre s'il est installé ici. */
function Status({ state }: { state: StudioState }): ReactNode {
  const site = siteOf(useEngine())
  if (site) {
    const { key } = state.online[site]
    const [label, dot] = byPage(state, site) ? ['Your account', 'bg-ok'] : key === 'none' ? ['No key', 'bg-faint'] : key === 'refused' ? ['Key refused', 'bg-destructive'] : state.groups.some((g) => g.engine === site && g.waiting > 0) ? STATUS.generating : STATUS.ready
    return <span role="status" aria-label={`${SITES[site].name}: ${label}`} className="glass-2 flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold text-heading max-[519px]:px-3"><span className={cn('size-2.5 rounded-full', dot)} />{label}</span>
  }
  const [label, dot] = STATUS[state.status], body = <><span className={cn('size-2.5 rounded-full', dot)} />{label}</>
  const look = 'glass-2 flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold text-heading max-[519px]:px-3'
  return state.status === 'offline' ? <button type="button" className={cn(look, 'hover:bg-hover')} title="Start ComfyUI" onClick={() => void wake()}>{body}</button> : <span role="status" aria-label={`ComfyUI: ${label}`} className={look}>{body}</span>
}
function Off(): ReactNode {
  const [busy, setBusy] = useState(false)
  return (
    <div role="alert" className="glass-2 mb-3 flex items-center gap-3 rounded-[16px] py-2 pr-2 pl-4 text-sm text-heading">
      <span className="min-w-0 flex-1">Start ComfyUI, then retry. Your prompt is safe.</span>
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => { setBusy(true); void wake().finally(() => setBusy(false)) }}>{busy ? 'Starting…' : 'Retry'}</Button>
    </div>
  )
}
/** Une seule fois : je me connecte dans l'app, sinon la clé vient du site par le presse-papiers. sheet : dans le panneau du bas, sur téléphone. */
function Key({ site, refused, sheet = false, onDone }: { site: StudioSite; refused: boolean; sheet?: boolean; onDone?(): void }): ReactNode {
  const { name, refused: why, keys } = SITES[site], account = HERE && site === 'pixai' && !refused
  const how = account ? 'No key needed: sign in once with your PixAI account. Generate then opens PixAI’s page here with everything written in; you click PixAI’s own button, with your own credits.' : SITES[site].how
  const [busy, setBusy] = useState(false)
  const size = sheet ? 'lg' : 'sm', inside = HERE && (site === 'tensor' || account)
  const paste = <Button size={size} variant={sheet ? 'default' : 'secondary'} disabled={busy} onClick={() => { setBusy(true); void attempt(async () => { await api.studio.pasteKey(site); return true }, `Your ${name} key works.`).then((ok) => { if (ok) onDone?.() }).finally(() => setBusy(false)) }}><ClipboardPaste />{busy ? 'Checking…' : 'Paste key'}</Button>
  const look = inside
    ? <Button size={size} variant="secondary" onClick={() => void attempt(() => api.studio.signIn(site))}><LogIn />Sign in with {name}</Button>
    : <Button size={size} variant="secondary" onClick={() => void attempt(() => api.app.openExternal(keys))}><ExternalLink />{site === 'tensor' ? `Sign in on ${name}` : `Open ${name}`}</Button>
  return (
    <section aria-label={account ? 'PixAI account' : `${name} key`} className={cn('text-sm text-muted-foreground', sheet ? 'px-3 pb-2' : 'glass-2 mb-3 rounded-[18px] p-4')}>
      <p className="font-semibold text-heading">{refused ? `${name} refused your key` : `Make images online with ${name}`}</p>
      <p className="mt-1">{refused ? why : `No graphics card needed. ${how}`}{site === 'tensor' && (inside ? ' The app picks up the key by itself.' : ' Copy it, then come back and paste it.')}</p>
      <div className={sheet ? 'mt-4 grid gap-2' : 'mt-3 flex flex-wrap gap-2'}>{look}{paste}</div>
    </section>
  )
}
const narrowNow = (): boolean => window.innerWidth < 1100
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(narrowNow)
  useEffect(() => {
    const read = (): void => setNarrow(narrowNow())
    window.addEventListener('resize', read)
    return () => window.removeEventListener('resize', read)
  }, [])
  return narrow
}

/** Studio → Create : réglages à gauche, prompt en haut, résultats dessous. */
export default function Studio({ tabs }: { tabs: ReactNode }): ReactNode {
  const state = useComfy(), { catalog, fresh } = useCatalog(), gallery = useGallery()
  const phone = useNarrow(), engine = useEngine(), site = siteOf(engine)
  const [sheet, setSheet] = useState(false)
  const last = gallery.data?.pages.flatMap((p) => p.groups).flatMap((g) => [...g.items].reverse()).find((i) => i.own && i.status === 'done')?.meta.seed ?? null
  // Rien de connu encore : ses listes viennent de lui, donc il démarre une première fois.
  const first = engine === 'comfy' && !catalog && !fresh && state.status === 'offline'
  useEffect(() => { if (first && !MOBILE) void wake() }, [first])
  const paged = byPage(state, site)
  const off = site ? state.online[site].key !== 'ok' && !(paged && state.online[site].account) && <Key key={site} site={site} refused={state.online[site].key === 'refused'} /> : engine === 'comfy' && state.status === 'offline' && <Off />
  const small = useSmall(), filter = useFilters(), [guide, setGuide] = useState(false)
  if (small) {
    const needsKey = site !== undefined && state.online[site].key !== 'ok' && !paged
    return (
      <div className="flex h-full flex-col">
        <Results state={state} className="px-4" top={<>
          <div className="-mx-4">{tabs}<div data-slide><PhoneHead title="Images" filter={filter} /></div></div>
          <div data-slide>{!needsKey && off}<Prompt c={catalog} phone status={!needsKey && <Status state={state} />} /></div>
        </>} />
        <div className="flex shrink-0 gap-2 px-4 pt-2 pb-1">
          <Button variant="secondary" size="icon" className="size-11 shrink-0" aria-label="Settings" onClick={() => setSheet(true)}><SlidersHorizontal /></Button>
          {needsKey ? <Button className="h-11 flex-1 text-base" onClick={() => setGuide(true)}><KeyRound />Add {SITES[site].name} key</Button> : <Go className="flex-1" disabled={Boolean(catalog?.missing.length)} />}
        </div>
        <Sheet heading open={sheet} onClose={() => setSheet(false)} title="Settings" className="studio-sheet is-list"><Side c={catalog} last={last} /></Sheet>
        {needsKey && <Sheet heading open={guide} onClose={() => setGuide(false)} title={`${SITES[site].name} key`}><Key sheet site={site} refused={state.online[site].key === 'refused'} onDone={() => setGuide(false)} /></Sheet>}
      </div>
    )
  }
  if (phone) return (
    <div className="flex h-full flex-col">
      <h1 className="sr-only">Create</h1>
      <Results state={state} className="px-3" top={<div className="pt-3"><div className="mb-3 overflow-x-auto [scrollbar-width:none]">{tabs}</div><div data-slide>{off}<Prompt c={catalog} phone status={<Status state={state} />} /></div></div>} />
      <div className="flex shrink-0 gap-2 border-t border-edge p-3">
        <Button variant="secondary" size="icon" className="size-11 shrink-0" aria-label="Settings" onClick={() => setSheet(true)}><SlidersHorizontal /></Button>
        <Go className="flex-1" disabled={Boolean(catalog?.missing.length)} />
      </div>
      <Dialog open={sheet} onOpenChange={setSheet}>
        <DialogContent showCloseButton={false} className="studio-sheet top-auto bottom-0 flex h-[84vh] max-w-none translate-y-0 flex-col gap-0 rounded-b-none p-0 sm:max-w-none">
          <DialogTitle className="sr-only">Settings</DialogTitle><DialogDescription className="sr-only">Model, LoRAs, format and seed</DialogDescription>
          <button type="button" aria-label="Close the settings" onClick={() => setSheet(false)} className="grid h-8 shrink-0 place-items-center text-faint"><ChevronUp className="size-5 rotate-180" /></button>
          <Side c={catalog} last={last} />
        </DialogContent>
      </Dialog>
    </div>
  )
  return (
    <div className="flex h-full min-h-0">
      <h1 className="sr-only">Create</h1>
      <aside data-slide aria-label="Generation settings" className="flex w-[440px] shrink-0 flex-col border-r border-edge"><Side c={catalog} last={last} /></aside>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 pb-0">
        <div className="flex items-center justify-between gap-3">{tabs}<Status state={state} /></div>
        <div data-slide>{off}<Prompt c={catalog} /></div>
        <Results state={state} className="-mr-2 pr-2 pb-4" />
      </div>
    </div>
  )
}
