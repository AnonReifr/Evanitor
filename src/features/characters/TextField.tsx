import type { ReactNode } from 'react'
import { Copy } from 'lucide-react'
import { copyText } from '@/lib/state'
import { formatNumber } from '@/lib/format'
import { useTokens } from '@/lib/tokens'
import { Writers } from '@/components/Together'
import { PicturesOf } from '@/components/RichText'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

/** Champ texte avec son nombre de tokens. Les images écrites ![](adresse) se voient juste dessous. */
export function TextField({ id, label, value, onChange, rows = 4, placeholder, single, required, optional, footer }: {
  id: string; label: string; value: string; onChange(value: string): void; rows?: number; placeholder?: string
  single?: boolean; required?: boolean; optional?: boolean; footer?: ReactNode
}): ReactNode {
  const tokens = useTokens(value)
  return (
    <div>
      <div className="mb-1.5 flex min-h-8 items-center gap-2">
        <label htmlFor={id} className="text-sm font-medium text-white">
          {label}
          {required && <span className="text-link"> *</span>}
          {optional && <span className="font-normal text-muted-foreground"> (optional)</span>}
        </label>
        <Writers field={id} />
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{tokens === null ? '…' : formatNumber(tokens)} tokens</span>
        {value.trim() !== '' && <Button variant="ghost" size="icon-sm" title="Copy" aria-label={`Copy: ${label}`} onClick={() => void copyText(value)}><Copy /></Button>}
      </div>
      {single ? (
        <Input id={id} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <>
          <Textarea id={id} value={value} placeholder={placeholder} rows={rows} onChange={(e) => onChange(e.target.value)} style={{ minHeight: `${Math.min(rows, 10) * 1.6}rem` }} className="max-h-[70vh] leading-relaxed" />
          <PicturesOf text={value} />
        </>
      )}
      {footer}
    </div>
  )
}
