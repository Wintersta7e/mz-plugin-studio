// Every command of the app has two ways in, its key and its item in the menu row, and both do the
// same: each case runs one command both ways from the same state and compares what changed.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import {
  COMMAND_CATEGORIES,
  keyedCommands,
  SHORTCUTS,
  type ShortcutDefinition
} from '../../src/renderer/src/lib/shortcuts'
import {
  useHistoryStore,
  usePluginStore,
  useProjectStore,
  useSettingsStore,
  useUIStore
} from '../../src/renderer/src/stores'
import { createEmptyPlugin } from '../../src/renderer/src/types/plugin'
import { createFakeApi, sampleProject } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { LOAD_PREVIEW_TIMEOUT_MS, loadPreview } from './support/load-preview'
import { physicalKey } from './support/physical-key'
import { resetStores } from './support/reset-stores'

const row = (): HTMLElement => screen.getByRole('menubar')

/**
Opens the app on a project with two unsaved plugins, with an edit to undo and one to redo, zoomed
in, and on another editor tab than the one `command` shows; returns what takes the app away
*/
async function openApp({ id }: ShortcutDefinition): Promise<() => void> {
  resetStores()
  vi.stubGlobal('api', createFakeApi())
  const { unmount } = render(<App />)
  await act(async () => {
    await Promise.resolve()
  })
  act(() => {
    useProjectStore.getState().setProject(sampleProject())
    useSettingsStore.getState().setZoomFactor(1.25)
    useUIStore.getState().setActiveTab(id === 'tab-meta' ? 'parameters' : 'meta')
  })
  for (const name of ['Alpha', 'Beta']) {
    act(() => {
      usePluginStore.getState().openPlugin({ ...createEmptyPlugin(), id: name })
    })
    act(() => {
      usePluginStore.getState().updateMeta({ name })
    })
  }
  act(() => {
    const { push, undo } = useHistoryStore.getState()
    for (const author of ['First', 'Second', 'Third']) {
      usePluginStore.getState().updateMeta({ author })
      push(usePluginStore.getState().plugin)
    }
    const second = undo(usePluginStore.getState().plugin)
    if (second !== null) usePluginStore.getState().setPlugin(second, true)
  })
  return unmount
}

/**
What a command can change: the plugins, the view, the settings, what main was asked and what shows.
The writes of the saved state are left out: they follow changes by half a second on a clock of their
own, so whether one shows here tells how long the way took and not what the command did
*/
function appState(): string {
  const { openPlugins, activePluginId, dirtyByPluginId, plugin } = usePluginStore.getState()
  const { activeTab, previewCollapsed } = useUIStore.getState()
  const groups = Object.entries<object>({ ...globalThis.api }).filter(
    ([group]) => group !== 'storage'
  )
  const calls = groups.flatMap(([group, api]) => {
    const members: [string, unknown][] = Object.entries(api)
    return members.flatMap(([name, member]) => {
      if (!vi.isMockFunction(member)) return []
      const { calls: given }: { calls: unknown[] } = member.mock
      return given.map((call) => ({ name: `${group}.${name}`, call }))
    })
  })
  const state = {
    metas: openPlugins.map(({ meta }) => meta),
    shown: openPlugins.findIndex(({ id }) => id === activePluginId),
    unsaved: openPlugins.map(({ id }) => dirtyByPluginId[id] === true),
    author: plugin.meta.author,
    activeTab,
    previewCollapsed,
    zoomFactor: useSettingsStore.getState().zoomFactor,
    calls,
    dialogs: screen.queryAllByRole('dialog').map((dialog) => dialog.textContent),
    hasPluginBrowser: screen.queryByTestId('plugin-browser-panel') !== null
  }
  return JSON.stringify(state, undefined, 2)
}

interface Effect {
  after: string
  /**
  Whether the command changed anything, a new object in place of the plugin shown included
  */
  isChanged: boolean
  isPluginReplaced: boolean
}

/**
Runs `run` on a fresh app, takes the app away and gives what the command changed
*/
async function effectOf(
  command: ShortcutDefinition,
  run: () => void | Promise<void>
): Promise<Effect> {
  const closeApp = await openApp(command)
  const before = appState()
  const { plugin } = usePluginStore.getState()
  await run()
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  const after = appState()
  const isPluginReplaced = usePluginStore.getState().plugin !== plugin
  closeApp()
  return {
    after,
    isChanged: isPluginReplaced || after !== before,
    isPluginReplaced
  }
}

function pressKeyOf(key: string): void {
  fireEvent.keyDown(document.body, {
    code: physicalKey(key),
    ctrlKey: key.startsWith('ctrl+'),
    shiftKey: key.includes('shift+')
  })
}

async function chooseItemOf({ category, description }: ShortcutDefinition): Promise<void> {
  const user = userEvent.setup()
  await user.click(within(row()).getByRole('menuitem', { name: category }))
  await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: description }))
}

// Each case renders the whole app, which takes seconds on a cold start
describe('a command from its key and from its menu item', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(() => {
    // The build defines this; the status bar shows it.
    vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
  })

  afterEach(unstubGlobals)

  it('every command but the one that opens the menu row has one item in it', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createFakeApi())
    resetStores()
    const user = userEvent.setup()
    render(<App />)
    let itemCount = 0
    for (const category of COMMAND_CATEGORIES) {
      await user.click(within(row()).getByRole('menuitem', { name: category }))
      itemCount += within(screen.getByRole('menu')).getAllByRole('menuitem').length
      await user.keyboard('{Escape}')
    }
    process.stdout.write(
      `commands: entries ${String(SHORTCUTS.length)}, keyed ${String(keyedCommands().length)}, menu items ${String(itemCount)}\n`
    )

    expect(SHORTCUTS.length).toBeGreaterThan(0)
    expect(itemCount).toBe(SHORTCUTS.length - 1)
  })

  it.each(keyedCommands().filter(({ id }) => id !== 'open-menu'))(
    '$id does the same both ways',
    async (command) => {
      expect.hasAssertions()

      const byKey = await effectOf(command, () => {
        pressKeyOf(command.key)
      })
      const byItem = await effectOf(command, async () => chooseItemOf(command))

      // A command that changed nothing here would leave nothing to compare
      expect(byKey.isChanged).toBe(true)
      expect(byItem).toStrictEqual(byKey)
    }
  )
})
