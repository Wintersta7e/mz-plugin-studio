// Closing the window while the page holds back its unload: main asks, only the discard button lets
// the window close at once, and Save all and close leaves the closing to the page.
import type { MessageBoxSyncOptions } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { closePromptOptions, handleWillPreventUnload } from '../../src/main/close-prompt'

/**
The options the prompt was shown with, whether the unload went ahead, and how often the page was
told to save all and close, for `answer`.
*/
function closeAnswering(answer: (options: MessageBoxSyncOptions) => number) {
  const shown: MessageBoxSyncOptions[] = []
  const event = { preventDefault: vi.fn<() => void>() }
  const saveAllAndClose = vi.fn<() => void>()
  handleWillPreventUnload(
    event,
    (options) => {
      shown.push(options)
      return answer(options)
    },
    saveAllAndClose
  )
  return {
    shown,
    closed: event.preventDefault.mock.calls.length,
    told: saveAllAndClose.mock.calls.length
  }
}

describe('close prompt', () => {
  it('asks with Cancel as the Enter and Esc button', () => {
    const options = closePromptOptions()

    expect(options.defaultId).toBe(0)
    expect(options.cancelId).toBe(options.defaultId)
    expect(options.buttons?.[options.defaultId ?? -1]).toBe('Cancel')
    expect(options).toStrictEqual({
      type: 'warning',
      title: 'Unsaved changes',
      message:
        'Some open plugins have unsaved changes, or the app could not save its open tabs and settings. Save everything before closing?',
      buttons: ['Cancel', 'Save all and close', 'Close without saving'],
      defaultId: 0,
      cancelId: 0
    })

    process.stdout.write('unload prompt checked 1\n')
  })

  it('keeps the window open when the prompt is cancelled', () => {
    const { shown, closed, told } = closeAnswering((options) => options.cancelId ?? -1)

    expect(shown).toStrictEqual([closePromptOptions()])
    expect(closed).toBe(0)
    expect(told).toBe(0)
  })

  it('lets the window close when the user chooses to discard', () => {
    const { shown, closed, told } = closeAnswering(
      (options) => options.buttons?.indexOf('Close without saving') ?? -1
    )

    expect(shown).toHaveLength(1)
    expect(closed).toBe(1)
    expect(told).toBe(0)
  })

  it('save all and close tells the page once and keeps the window open meanwhile', () => {
    const { shown, closed, told } = closeAnswering(
      (options) => options.buttons?.indexOf('Save all and close') ?? -1
    )

    expect(shown).toHaveLength(1)
    expect(told).toBe(1)
    expect(closed).toBe(0)
  })
})
