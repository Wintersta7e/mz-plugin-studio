import { use, useCallback, useEffect, useRef, type RefCallback } from 'react'
import { PanelRightClose, PanelRightOpen } from 'lucide-react'
import { toggleCodePreview } from '../../lib/preview-toggle'
import { ariaKeysOf } from '../../lib/shortcuts'
import { ViewPresenceContext } from '../../lib/view-presence'
import { useUIStore } from '../../stores'
import { Button } from '../ui/button'

// Takes the focus the preview or its button held when it went, unless it is somewhere else by now.
// A button that is fading out with its plugin view leaves it to the one that follows.
function useHeldFocus(): RefCallback<HTMLButtonElement> {
  const buttonRef = useRef<HTMLButtonElement>(undefined)
  const isFocusOwed = useUIStore((s) => s.isPreviewFocusOwed)
  const isStaying = use(ViewPresenceContext)
  useEffect(() => {
    if (!isFocusOwed || !isStaying) return
    useUIStore.getState().clearPreviewFocus()
    // With its ring even after a mouse click: the app moved the focus, so it shows where to
    if (document.activeElement === document.body) buttonRef.current?.focus({ focusVisible: true })
  }, [isFocusOwed, isStaying])
  return useCallback((button) => {
    buttonRef.current = button ?? undefined
  }, [])
}

/**
The button that hides the code preview, in its header, or shows it again, in its place
*/
export function PreviewToggle() {
  const isCollapsed = useUIStore((s) => s.previewCollapsed)
  const holdButton = useHeldFocus()
  const label = isCollapsed ? 'Show code preview' : 'Hide code preview'
  const Icon = isCollapsed ? PanelRightOpen : PanelRightClose
  return (
    <Button
      ref={holdButton}
      variant="outline"
      size="sm"
      className="px-2"
      onClick={toggleCodePreview}
      aria-label={label}
      aria-expanded={!isCollapsed}
      aria-keyshortcuts={ariaKeysOf('toggle-preview')}
      title={label}
    >
      <Icon className="h-4 w-4" />
    </Button>
  )
}
