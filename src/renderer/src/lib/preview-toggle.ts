import { usePluginStore, useProjectStore, useToastStore, useUIStore } from '../stores'
import { NOTICE_MS } from '../stores/toast-store'

const WITHOUT_ROOM =
  'This window has no room for the code preview. Close a side panel, make the window wider or zoom out first.'
const BESIDE_EDITOR =
  'The code preview shows beside the editor. Click Editor to go back there first.'

/**
Marks what takes the code preview's place beside the editor: the divider and the preview, or the
button that shows them again
*/
export const PREVIEW_PLACE = { 'data-preview-place': '' }
const IN_PREVIEW_PLACE = '[data-preview-place]'

/**
Whether the code preview's place holds the focus
*/
export function isPreviewFocused(): boolean {
  return !!document.activeElement?.closest(IN_PREVIEW_PLACE)
}

// Why neither the preview nor its button is on screen; undefined when one of them is
function refusal(): string | undefined {
  const { project } = useProjectStore.getState()
  if (project !== null && useUIStore.getState().mainView === 'analysis') return BESIDE_EDITOR
  // The stylesheet hides either of them where the window has no room for the preview
  const place = document.querySelector(IN_PREVIEW_PLACE)
  return place?.checkVisibility() === false ? WITHOUT_ROOM : undefined
}

/**
Shows or hides the code preview, from its buttons, its key and its menu item alike. Where the user
could not see that happen, it says why and leaves the saved choice alone.
*/
export function toggleCodePreview(): void {
  if (usePluginStore.getState().openPlugins.length === 0) return
  const message = refusal()
  if (message === undefined) {
    useUIStore.getState().togglePreview(isPreviewFocused())
    return
  }
  const { toasts, addToast } = useToastStore.getState()
  if (toasts.some((toast) => toast.message === message)) return
  addToast({ type: 'info', message, duration: NOTICE_MS })
}
