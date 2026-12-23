// Saving a text to a file the user picks: what is written, what is answered, and what is shown
// when it goes wrong.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exportText } from '../../src/renderer/src/lib/export-text'
import { NOTICE_MS, useToastStore } from '../../src/renderer/src/stores/toast-store'
import { createFakeApi } from '../helpers/fake-api'

type Api = Window['api']

const TEXT = '{"kept":"byte for byte"}\r\n'
const FILE = {
  text: TEXT,
  defaultPath: 'notes.json',
  filters: [{ name: 'JSON', extensions: ['json'] }]
}
const CHOSEN = 'out/notes.json'

const asked = vi.fn<Api['dialog']['saveFile']>()
const written = vi.fn<Api['plugin']['saveToPath']>()

const shown = () =>
  useToastStore
    .getState()
    .toasts.map(({ type, message, duration }) => ({ type, message, duration }))

describe('export of a text to a file', () => {
  beforeEach(() => {
    useToastStore.getState().dismissAll()
    asked.mockReset().mockResolvedValue(CHOSEN)
    written.mockReset().mockResolvedValue({ success: true, path: CHOSEN, sha256: '' })
    vi.stubGlobal(
      'api',
      createFakeApi({ dialog: { saveFile: asked }, plugin: { saveToPath: written } })
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('writes the text as it is to the chosen file and answers its path', async () => {
    expect.hasAssertions()

    await expect(exportText(FILE)).resolves.toBe(CHOSEN)
    expect(asked).toHaveBeenCalledWith({ defaultPath: 'notes.json', filters: FILE.filters })
    // No check of the file it replaces: the save dialog asked about that
    expect(written.mock.calls).toStrictEqual([[CHOSEN, TEXT]])
    expect(shown()).toStrictEqual([])
  })

  it.each([
    ['is cancelled', () => asked.mockResolvedValue(null)],
    ['answers no path', () => asked.mockResolvedValue('')]
  ])('writes and shows nothing when the dialog %s', async (_how, answer) => {
    expect.hasAssertions()

    answer()

    await expect(exportText(FILE)).resolves.toBeUndefined()
    expect(written).not.toHaveBeenCalled()
    expect(shown()).toStrictEqual([])
  })

  it.each([
    ['the write fails', () => written.mockRejectedValue(new Error('disk full'))],
    ['the dialog cannot open', () => asked.mockRejectedValue(new Error('disk full'))]
  ])('answers nothing and says why when %s', async (_when, breakIt) => {
    expect.hasAssertions()

    breakIt()

    await expect(exportText(FILE)).resolves.toBeUndefined()
    expect(shown()).toStrictEqual([
      { type: 'error', message: 'Export failed: disk full', duration: NOTICE_MS }
    ])
  })
})
