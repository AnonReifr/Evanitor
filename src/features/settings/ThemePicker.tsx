import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { setTheme, useTheme } from '@/lib/theme'
import { THEMES, type Theme } from '@/lib/themes'
import { cn } from '@/lib/utils'

const CUT = 'polygon(0 0, calc(100% - 9px) 0, 100% 9px, 100% 100%, 9px 100%, 0 calc(100% - 9px))'
/** Une mini-app dans les couleurs du thème : fond, menu, titre et trois cartes. Ses formes sont celles du thème, même vue depuis un autre. */
function Mini({ look, photo, cut }: Pick<Theme, 'look' | 'photo' | 'cut'>): ReactNode {
  const { bg, panel, card, title, accent } = look
  return (
    <span aria-hidden className="mini block aspect-[16/10] w-full p-[4%]" style={{ background: photo ? `center / cover url(${photo})` : bg }}>
      <span className="flex size-full gap-[3%] p-[2.5%]">
        <span className="flex w-[10%] flex-col items-center justify-center gap-[7%]" style={cut ? { borderRight: `1px solid ${cut}` } : undefined}>
          {[0, 1, 2, 3].map((n) => <span key={n} className="aspect-square w-[55%]" style={{ background: n ? title : accent, opacity: n ? 0.45 : 1, borderRadius: cut ? 0 : 999 }} />)}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-[7%] p-[4%]" style={{ background: panel, borderRadius: cut ? 0 : 10 }}>
          <span className="flex items-center justify-between">
            <span className="h-2.5 w-[34%]" style={{ background: cut ? `linear-gradient(${title}, ${accent})` : title, borderRadius: cut ? 0 : 999 }} />
            <span className="h-3 w-[20%]" style={{ background: accent, borderRadius: cut ? 0 : 999, transform: cut && 'skewX(-14deg)' }} />
          </span>
          <span className="grid min-h-0 flex-1 grid-cols-3 gap-[4%]">
            {[0, 1, 2].map((n) => <span key={n} style={{ background: card, borderRadius: cut ? 0 : 6, clipPath: cut && CUT }} />)}
          </span>
        </span>
      </span>
    </span>
  )
}

/** Un toucher applique le thème tout de suite. */
export function ThemePicker(): ReactNode {
  const now = useTheme((t) => t.id)
  return (
    <div role="radiogroup" aria-label="Theme" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,260px),1fr))] gap-4">
      {THEMES.map(({ id, name, look, photo, cut }) => (
        <button key={id} type="button" role="radio" data-bare aria-checked={id === now} onClick={() => setTheme(id)}
          className={cn('overflow-hidden rounded-[20px] border-2 bg-card text-left', id === now ? 'border-primary' : 'border-edge hover:border-edge-strong')}>
          <Mini look={look} photo={photo} cut={cut} />
          <span className="flex h-12 items-center justify-between px-4 text-[15px] font-semibold text-heading">{name}{id === now && <Check aria-hidden className="size-5 text-link" />}</span>
        </button>
      ))}
    </div>
  )
}
