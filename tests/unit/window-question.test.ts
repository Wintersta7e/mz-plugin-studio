// A question of main belongs to the app's window: the box gets that window as its parent, the one
// there is at the time of the question.
import type { MessageBoxOptions, MessageBoxReturnValue } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { askInWindow } from '../../src/main/window-question'

const OPTIONS: MessageBoxOptions = { message: 'Sure?', buttons: ['Yes', 'Cancel'] }
const ANSWER: MessageBoxReturnValue = { response: 1, checkboxChecked: false }

interface FakeWindow {
  name: string
}

const createDialog = () => ({
  showMessageBox: vi
    .fn<(window: FakeWindow, options: MessageBoxOptions) => Promise<MessageBoxReturnValue>>()
    .mockResolvedValue(ANSWER)
})

describe("question in the app's window", () => {
  it('gives the box the window as its parent, and answers what the user chose', async () => {
    expect.assertions(2)

    const dialog = createDialog()
    const windows: { main?: FakeWindow } = {}
    const ask = askInWindow(dialog, () => windows.main)
    windows.main = { name: 'main' }

    await expect(ask(OPTIONS)).resolves.toStrictEqual(ANSWER)
    expect(dialog.showMessageBox.mock.calls).toStrictEqual([[windows.main, OPTIONS]])
  })

  it('opens no box without a window', async () => {
    expect.assertions(2)

    const dialog = createDialog()

    await expect(askInWindow(dialog, () => undefined)(OPTIONS)).rejects.toThrow(
      'The app has no window to ask in'
    )
    expect(dialog.showMessageBox).not.toHaveBeenCalled()
  })
})
