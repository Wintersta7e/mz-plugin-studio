import type { ReactElement } from 'react'
import { cn } from '../../lib/utilities'

// The outline of a few lines of code, as both views it stands in for show code
const LINE_WIDTHS = ['w-1/3', 'w-2/3', 'w-1/2', 'w-3/4', 'w-2/5']

/**
Fills the place of a view while its code loads
*/
export function HostSkeleton(): ReactElement {
  return (
    <div aria-busy="true" className="flex h-full w-full flex-col gap-3 p-4">
      {LINE_WIDTHS.map((width) => (
        <div key={width} className={cn('shimmer h-4 rounded-sm bg-muted', width)} />
      ))}
    </div>
  )
}
