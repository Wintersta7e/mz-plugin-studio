import { useState, useEffect } from 'react'
import { Minus, Square, X, Maximize2 } from 'lucide-react'
import { Button } from '../ui/button'
import { usePluginStore, useProjectStore } from '../../stores'
import type { CommandId } from '../../lib/shortcuts'
import { MenuRow } from './MenuRow'

async function readMaximized(setIsMaximized: (isMaximized: boolean) => void): Promise<void> {
  setIsMaximized(await globalThis.api.window.isMaximized())
}

function handleMinimize(): void {
  globalThis.api.window.minimize()
}

function handleMaximize(): void {
  globalThis.api.window.maximize()
}

// Main asks about unsaved changes in any tab, as for Alt+F4 or the taskbar
function handleClose(): void {
  globalThis.api.window.close()
}

export function TitleBar({ onCommand }: { readonly onCommand: (id: CommandId) => void }) {
  const [isMaximized, setIsMaximized] = useState(false)
  const project = useProjectStore((s) => s.project)
  const hasPlugin = usePluginStore((s) => s.openPlugins.length > 0)
  const hasShownPlugin = usePluginStore((s) => s.activePluginId !== null)

  useEffect(() => {
    void readMaximized(setIsMaximized)
    return globalThis.api.window.onMaximizeChange(setIsMaximized)
  }, [])

  return (
    <div className="titlebar-drag-region flex h-10 items-center justify-between gap-2 border-b border-border bg-card px-2">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-primary/20">
          <span className="text-xs font-bold text-primary-text">MZ</span>
        </div>
        <span className="whitespace-nowrap text-sm font-medium text-foreground">Plugin Studio</span>
        <MenuRow
          onCommand={onCommand}
          context={{ hasPlugin, hasShownPlugin, hasProject: project !== null }}
        />
        {project && (
          <span className="truncate text-sm text-muted-foreground">- {project.gameTitle}</span>
        )}
      </div>

      <div className="flex shrink-0 titlebar-no-drag">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-10 rounded-none hover:bg-muted"
          onClick={handleMinimize}
          aria-label="Minimize window"
        >
          <Minus className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-10 rounded-none hover:bg-muted"
          onClick={handleMaximize}
          aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
        >
          {isMaximized ? <Square className="h-3.5 w-3.5" /> : <Maximize2 className="h-4 w-4" />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-10 rounded-none hover:bg-destructive hover:text-destructive-foreground"
          onClick={handleClose}
          aria-label="Close window"
          data-testid="title-bar-close"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  )
}
