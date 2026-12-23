// The question main asks when the window is closing while the page holds back its unload, which
// the renderer does while any open plugin has unsaved changes, and once when it could not write
// its own saved state.
import type { MessageBoxSyncOptions } from 'electron'

/**
@internal exported for tests
*/
export function closePromptOptions(): MessageBoxSyncOptions {
  return {
    type: 'warning',
    title: 'Unsaved changes',
    message:
      'Some open plugins have unsaved changes, or the app could not save its open tabs and settings. Save everything before closing?',
    buttons: ['Cancel', 'Save all and close', 'Close without saving'],
    defaultId: 0,
    cancelId: 0
  }
}

/**
Lets the unload go ahead, and so the window close, only when the user chooses to discard. Save all
and close keeps the window open and calls `saveAllAndClose`: the page saves, then closes the window
itself. Electron decides synchronously, hence a synchronous message box.
*/
export function handleWillPreventUnload(
  event: { preventDefault(): void },
  showBox: (options: MessageBoxSyncOptions) => number,
  saveAllAndClose: () => void
): void {
  const answer = showBox(closePromptOptions())
  if (answer === 1) saveAllAndClose()
  else if (answer === 2) event.preventDefault()
}
