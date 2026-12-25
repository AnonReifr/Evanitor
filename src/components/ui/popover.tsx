import type { ComponentProps, ReactNode } from 'react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { cn } from '@/lib/utils'

export const Popover = PopoverPrimitive.Root
export const PopoverTrigger = PopoverPrimitive.Trigger
export function PopoverContent({ className, sideOffset = 8, ...props }: ComponentProps<typeof PopoverPrimitive.Content>): ReactNode {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content sideOffset={sideOffset} collisionPadding={12} className={cn('glass-3 z-50 w-80 rounded-[18px] p-4 outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0', className)} {...props} />
    </PopoverPrimitive.Portal>
  )
}
