import type * as React from 'react'
import * as ScrollAreaPrimitive from '@radix-ui/react-scroll-area'
import { cn } from '@/lib/utilities'

function ScrollBar({
  className,
  orientation = 'vertical',
  ...props
}: Readonly<React.ComponentProps<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>>) {
  return (
    <ScrollAreaPrimitive.ScrollAreaScrollbar
      orientation={orientation}
      className={cn(
        'flex touch-none select-none transition-colors',
        orientation === 'vertical' && 'h-full w-2.5 border-l border-l-transparent p-px',
        orientation === 'horizontal' && 'h-2.5 flex-col border-t border-t-transparent p-px',
        className
      )}
      {...props}
    >
      <ScrollAreaPrimitive.ScrollAreaThumb className="relative flex-1 rounded-full bg-border" />
    </ScrollAreaPrimitive.ScrollAreaScrollbar>
  )
}

function ScrollArea({
  className,
  children,
  viewportRef,
  ...props
}: Readonly<
  React.ComponentProps<typeof ScrollAreaPrimitive.Root> & {
    /**
    The element that scrolls, for a list that mounts only the rows in its view
    */
    viewportRef?: React.Ref<HTMLDivElement>
  }
>) {
  return (
    <ScrollAreaPrimitive.Root className={cn('relative overflow-hidden', className)} {...props}>
      <ScrollAreaPrimitive.Viewport ref={viewportRef} className="h-full w-full rounded-[inherit]">
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  )
}

export { ScrollArea }
