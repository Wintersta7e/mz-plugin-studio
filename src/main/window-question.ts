// Native message boxes that belong to the app's window. One without a parent can end up behind the
// app, which then waits for an answer nobody can see is wanted.
import type { MessageBoxOptions, MessageBoxReturnValue } from 'electron'

/**
The part of Electron's dialog a question needs
*/
interface BoxPort<Window> {
  showMessageBox: (window: Window, options: MessageBoxOptions) => Promise<MessageBoxReturnValue>
}

/**
Answers a function that asks in the window `getWindow` gives, and rejects while there is none
*/
export function askInWindow<Window>(
  dialog: BoxPort<Window>,
  getWindow: () => Window | undefined
): (options: MessageBoxOptions) => Promise<MessageBoxReturnValue> {
  return async (options) => {
    const window = getWindow()
    if (window === undefined) throw new Error('The app has no window to ask in')
    return dialog.showMessageBox(window, options)
  }
}
