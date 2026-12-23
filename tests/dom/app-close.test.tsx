// Closing the window: the app holds back the page's unload while any open tab has unsaved
// changes, which is what makes Electron ask before the window closes.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import { usePluginStore, useProjectStore, useSettingsStore } from '../../src/renderer/src/stores'
import { createEmptyPlugin } from '../../src/renderer/src/types/plugin'
import type { MessageDialogOptions, SaveResult } from '../../src/shared/ipc-types'
import { createFakeApi, type FakeApiOverrides, sampleProject } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { LOAD_PREVIEW_TIMEOUT_MS, loadPreview } from './support/load-preview'
import { diffShown } from './support/preview'
import { resetStores } from './support/reset-stores'

// Opens a tab and makes it active; a `name` typed into it leaves it unsaved.
function openTab(name?: string): string {
  const plugin = createEmptyPlugin()
  act(() => {
    usePluginStore.getState().openPlugin(plugin)
    if (name !== undefined) usePluginStore.getState().updateMeta({ name })
  })
  return plugin.id
}

// Whether the app held back an unload of the page.
function isUnloadHeldBack(): boolean {
  const event = new Event('beforeunload', { cancelable: true })
  globalThis.dispatchEvent(event)
  return event.defaultPrevented
}

// What the page listens with for the user's choice of Save all and close
const saveAllAndCloseListeners = new Set<() => void>()

function onSaveAllAndClose(listener: () => void): () => void {
  saveAllAndCloseListeners.add(listener)
  return () => {
    saveAllAndCloseListeners.delete(listener)
  }
}

// Stubs the app's `api`, whose main can send that choice
function stubApi(overrides: FakeApiOverrides = {}): void {
  vi.stubGlobal('api', createFakeApi({ ...overrides, window: { onSaveAllAndClose } }))
}

// Has main tell the page that the user chose Save all and close
function chooseSaveAllAndClose(): void {
  act(() => {
    for (const listener of saveAllAndCloseListeners) listener()
  })
}

// Main's answer to a save of `filename` into the project that wrote it.
const written = (filename: string): SaveResult => ({
  success: true,
  path: `/project/js/plugins/${filename}`,
  sha256: 'a1'
})

// Main's answer to a save of Beta.js whose file changed on disk since the tab last read it.
const BETA_CHANGED_ON_DISK = {
  success: false,
  conflict: 'changed-on-disk',
  path: '/project/js/plugins/Beta.js',
  diskSha256: 'd2'
} satisfies SaveResult

// The app on the project with two unsaved tabs, Alpha then Beta; Save All writes them one after
// another in tab order, and main answers the two saves with `alpha` and `beta`
function renderUnsavedPair(alpha: SaveResult | Promise<SaveResult>, beta: SaveResult): void {
  const save = vi
    .fn<Window['api']['plugin']['save']>()
    .mockImplementationOnce(async () => alpha)
    .mockResolvedValueOnce(beta)
  stubApi({ plugin: { save } })
  act(() => {
    useProjectStore.getState().setProject(sampleProject('/project'))
  })
  openTab('Alpha')
  openTab('Beta')
  render(<App />)
}

// A tab-close question answered Cancel, then Close Without Saving, then Cancel to any other
const cancelThenClose = (): Mock<Window['api']['dialog']['message']> =>
  vi
    .fn<Window['api']['dialog']['message']>()
    .mockResolvedValue(0)
    .mockResolvedValueOnce(0)
    .mockResolvedValueOnce(1)

// Main makes Cancel the default and the Escape answer; the sidebar passes neither
function expectCancelLeftToMain(options: MessageDialogOptions | undefined): void {
  expect(options?.buttons).toContain('Cancel')
  expect(options).not.toHaveProperty('defaultId')
  expect(options).not.toHaveProperty('cancelId')
}

function setUp(): void {
  resetStores()
  // The build defines this; the status bar shows it.
  vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
  stubApi()
}

function tearDown(): void {
  vi.restoreAllMocks()
  unstubGlobals()
}

// Each case renders the whole app, which takes seconds on a cold start
describe('closing the window', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)
  beforeEach(setUp)
  afterEach(tearDown)

  it('closing the window with only a background tab unsaved is held back', () => {
    const background = openTab('Edited')
    openTab()
    render(<App />)

    expect(usePluginStore.getState().dirtyByPluginId[background]).toBe(true)
    expect(usePluginStore.getState().isDirty).toBe(false)
    expect(isUnloadHeldBack()).toBe(true)
  })

  it('closing the window with no unsaved tab goes ahead', () => {
    openTab()
    render(<App />)

    expect(isUnloadHeldBack()).toBe(false)
  })

  it('closing the window with only the active tab unsaved is held back', () => {
    openTab()
    openTab('Edited')
    render(<App />)

    expect(screen.getByText('(modified)')).toBeInTheDocument()
    expect(isUnloadHeldBack()).toBe(true)
  })

  it('after Save All writes every unsaved tab, closing the window goes ahead', async () => {
    expect.assertions(2)

    const user = userEvent.setup()
    renderUnsavedPair(written('Alpha.js'), written('Beta.js'))

    expect(isUnloadHeldBack()).toBe(true)

    await user.keyboard('{Control>}{Shift>}S{/Shift}{/Control}')
    await screen.findByText('2 plugins saved')

    expect(isUnloadHeldBack()).toBe(false)
  })

  it('after Save All skips a tab, closing the window is still held back', async () => {
    expect.assertions(2)

    const user = userEvent.setup()
    renderUnsavedPair(written('Alpha.js'), BETA_CHANGED_ON_DISK)
    await user.keyboard('{Control>}{Shift>}S{/Shift}{/Control}')
    await screen.findByText('Saved 1. Not saved, changed on disk: Beta.')

    expect(globalThis.api.dialog.message).not.toHaveBeenCalled()
    expect(isUnloadHeldBack()).toBe(true)
  })

  it('the close button with a background tab unsaved asks main to close and prompts nothing itself', async () => {
    expect.assertions(2)

    const user = userEvent.setup()
    openTab('Edited')
    openTab()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Close window' }))

    expect(globalThis.api.window.close).toHaveBeenCalledTimes(1)
    expect(globalThis.api.dialog.message).not.toHaveBeenCalled()
  })

  it('closing an unsaved tab asks first; Cancel keeps it and the window held back, Close Without Saving lets the window close', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    const message = cancelThenClose()
    vi.stubGlobal('api', createFakeApi({ dialog: { message } }))
    openTab('Beta')
    openTab()
    render(<App />)

    await user.click(screen.getByRole('button', { name: 'Close Beta' }))
    await waitFor(() => {
      expect(message).toHaveBeenCalledTimes(1)
    })
    expectCancelLeftToMain(message.mock.calls.at(0)?.[0])

    expect(screen.getByRole('button', { name: 'Close Beta' })).toBeInTheDocument()
    expect(isUnloadHeldBack()).toBe(true)

    await user.click(screen.getByRole('button', { name: 'Close Beta' }))
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Close Beta' })).not.toBeInTheDocument()
    })

    expect(isUnloadHeldBack()).toBe(false)
  })
})

describe('save all and close', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)
  beforeEach(setUp)
  afterEach(tearDown)

  it('writes every unsaved tab, then closes the window once', async () => {
    expect.assertions(3)

    renderUnsavedPair(written('Alpha.js'), written('Beta.js'))
    chooseSaveAllAndClose()
    await waitFor(() => {
      if (vi.mocked(globalThis.api.window.close).mock.calls.length === 0) throw new Error('open')
    })

    expect(globalThis.api.plugin.save).toHaveBeenCalledTimes(2)
    expect(globalThis.api.window.close).toHaveBeenCalledTimes(1)
    expect(isUnloadHeldBack()).toBe(false)
  })

  it('keeps the window open while a tab is unsaved, and names the tab', async () => {
    expect.assertions(2)

    renderUnsavedPair(written('Alpha.js'), BETA_CHANGED_ON_DISK)
    chooseSaveAllAndClose()
    await screen.findByText(
      'Saved 1. Not saved, changed on disk: Beta. The window stayed open, because this plugin is still unsaved: Beta.'
    )

    expect(globalThis.api.window.close).not.toHaveBeenCalled()
    expect(isUnloadHeldBack()).toBe(true)
  })

  it('names a tab edited while it was being saved, and one with no name', async () => {
    expect.assertions(1)

    const alpha = Promise.withResolvers<SaveResult>()
    renderUnsavedPair(alpha.promise, written('Beta.js'))
    openTab('')
    chooseSaveAllAndClose()
    await waitFor(() => {
      if (vi.mocked(globalThis.api.plugin.save).mock.calls.length === 0) throw new Error('no save')
    })
    act(() => {
      const [first] = usePluginStore.getState().openPlugins
      usePluginStore.getState().setActivePlugin(first?.id ?? '')
      usePluginStore.getState().updateMeta({ description: 'typed during the save' })
    })
    alpha.resolve(written('Alpha.js'))
    await screen.findByText(
      /The window stayed open, because these plugins are still unsaved: Alpha, Untitled\.$/
    )

    expect(globalThis.api.window.close).not.toHaveBeenCalled()
  })

  it('during a save starts no second one and says to close again', async () => {
    expect.assertions(3)

    const user = userEvent.setup()
    const alpha = Promise.withResolvers<SaveResult>()
    renderUnsavedPair(alpha.promise, written('Beta.js'))
    await user.keyboard('{Control>}{Shift>}S{/Shift}{/Control}')
    chooseSaveAllAndClose()
    await screen.findByText(
      'A save is still running, so the window stayed open. Close it again when the save has finished.'
    )

    expect(globalThis.api.plugin.save).toHaveBeenCalledTimes(1)

    alpha.resolve(written('Alpha.js'))
    await screen.findByText('2 plugins saved')

    expect(globalThis.api.plugin.save).toHaveBeenCalledTimes(2)
    expect(globalThis.api.window.close).not.toHaveBeenCalled()
  })

  it('with no tab unsaved says why the window stays when the app cannot save its own state, and the next close goes ahead', async () => {
    expect.assertions(2)

    openTab()
    render(<App />)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    act(() => {
      useSettingsStore.getState().setTheme('light')
    })
    chooseSaveAllAndClose()
    await screen.findByText(
      'The window stayed open: your plugin files are saved, but the app could not save its open tabs and settings for the next start. Close the window again to close it anyway.'
    )

    expect(globalThis.api.window.close).not.toHaveBeenCalled()
    expect(isUnloadHeldBack()).toBe(false)
  })
})

describe('save all and close: show diff from the overwrite prompt', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)
  beforeEach(setUp)
  afterEach(tearDown)

  it('keeps the window open for the diff the user asked for, and names every unsaved tab', async () => {
    expect.assertions(3)

    const saveToPath = vi
      .fn<Window['api']['plugin']['saveToPath']>()
      .mockResolvedValue({ ...BETA_CHANGED_ON_DISK, diskText: '// changed elsewhere' })
    const saveFile = vi
      .fn<Window['api']['dialog']['saveFile']>()
      .mockResolvedValue('/elsewhere/Beta.js')
    const message = vi.fn<Window['api']['dialog']['message']>().mockResolvedValue(2)
    stubApi({ plugin: { saveToPath }, dialog: { saveFile, message } })
    openTab('Beta')
    openTab('Gamma')
    render(<App />)
    chooseSaveAllAndClose()
    await screen.findByText(
      'Saved 0. Not saved, you chose Show Diff: Beta. Save All stopped to show the diff and did not try: Gamma. The window stayed open, because these plugins are still unsaved: Beta, Gamma.'
    )

    await expect(diffShown()).resolves.toHaveValue('// changed elsewhere')
    expect(saveToPath).toHaveBeenCalledTimes(1)
    expect(globalThis.api.window.close).not.toHaveBeenCalled()
  })
})
