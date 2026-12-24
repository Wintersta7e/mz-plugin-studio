// Opening a project from the keyboard (Ctrl+O): a folder that cannot be opened shows a message
// naming the folder and the reason, and leaves the project store's error set; Cancel in the
// confirm before a project opens shows nothing. A project that opens offers to reload the imported tabs whose file text is not loaded in one action.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import App from '../../src/renderer/src/App'
import { PluginParser } from '../../src/main/services/plugin-parser'
import * as generator from '../../src/renderer/src/lib/generator'
import { MCP_COPY } from '../../src/renderer/src/lib/mcp-copy'
import {
  usePluginStore,
  useProjectStore,
  useToastStore,
  useUIStore
} from '../../src/renderer/src/stores'
import { createEmptyPlugin, type PluginDefinition } from '../../src/renderer/src/types/plugin'
import { IPC_CHANNELS, PROJECT_OPEN_CANCELLED, accessDenied } from '../../src/shared/ipc-types'
import { createFakeApi, sampleProject, type FakeApiOverrides } from '../helpers/fake-api'
import { fixturePath } from '../helpers/fixture-project'
import { unstubGlobals } from './support/load-persisted'
import { LOAD_PREVIEW_TIMEOUT_MS, loadPreview } from './support/load-preview'
import { createMainApi, viaIpc } from './support/main-api'
import { resetStores } from './support/reset-stores'

type ProjectApi = Window['api']['project']
type OpenFolder = Window['api']['dialog']['openFolder']

// Each case renders the whole app, which takes seconds on a cold start
const APP_TIMEOUT = { timeout: 30_000 }

const FOLDER = '/fixture/not-a-project'

const setUp = (): void => {
  resetStores()
  // The build defines this; the status bar shows it.
  vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
}

// The app stays mounted until the automatic cleanup after this hook, so the toasts it shows
// are dismissed inside act
const tearDown = (): void => {
  act(() => {
    useToastStore.getState().dismissAll()
  })
  unstubGlobals()
}

const validatesAs = (
  result: Awaited<ReturnType<ProjectApi['validate']>>
): Mock<ProjectApi['validate']> => vi.fn<ProjectApi['validate']>().mockResolvedValue(result)

// The project calls as the renderer reaches them when the main-process handler refuses
const loadRefused = (reason: string): Mock<ProjectApi['load']> => {
  const handler = vi.fn<ProjectApi['load']>().mockRejectedValue(accessDenied(reason))
  return vi.fn<ProjectApi['load']>(viaIpc(IPC_CHANNELS.PROJECT_LOAD, handler))
}
const validateRefused = (reason: string): Mock<ProjectApi['validate']> => {
  const handler = vi.fn<ProjectApi['validate']>().mockRejectedValue(accessDenied(reason))
  return vi.fn<ProjectApi['validate']>(viaIpc(IPC_CHANNELS.PROJECT_VALIDATE, handler))
}

// Renders the app with `project` behind the fake api and opens `FOLDER` with Ctrl+O
const openFolder = async (project: NonNullable<FakeApiOverrides['project']>): Promise<void> => {
  const openFolderDialog = vi.fn<OpenFolder>().mockResolvedValue({ kind: 'project', root: FOLDER })
  vi.stubGlobal('api', createFakeApi({ dialog: { openFolder: openFolderDialog }, project }))
  render(<App />)
  fireEvent.keyDown(globalThis.window, { key: 'o', code: 'KeyO', ctrlKey: true })
  // Validation starts after the loading flag is set, so the flag falls only when the open ends
  await waitFor(() => {
    expect(globalThis.api.project.validate).toHaveBeenCalledWith(FOLDER)
  })
  await waitFor(() => {
    expect(useProjectStore.getState().isLoading).toBe(false)
  })
}

// The app shows `message` and raises it as its one error toast
const failureShown = async (message: string): Promise<void> => {
  const shown = await screen.findByText(message)

  expect(shown).toBeInTheDocument()
  expect(useToastStore.getState().toasts).toMatchObject([
    { type: 'error', message, duration: 10_000 }
  ])
}

describe('opening a project: error messages', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('a folder that is not a project shows the folder and the reason', async () => {
    expect.hasAssertions()

    await openFolder({
      validate: validatesAs({ valid: false, error: 'Missing required file: data/System.json' })
    })
    const message =
      'Could not open "/fixture/not-a-project": not an RPG Maker MZ project ' +
      '(Missing required file: data/System.json).'
    await failureShown(message)

    expect(screen.getByRole('status')).toHaveTextContent(message)
    expect(useProjectStore.getState().error).toBe('Missing required file: data/System.json')
    expect(useProjectStore.getState().project).toBeNull()
  })

  it('a project that fails to load shows the folder and the reason', async () => {
    expect.hasAssertions()

    await openFolder({
      validate: validatesAs({ valid: true }),
      load: vi.fn<ProjectApi['load']>().mockRejectedValue(new Error('Unexpected end of JSON input'))
    })
    const message = 'Could not open "/fixture/not-a-project": Unexpected end of JSON input'
    await failureShown(message)

    expect(screen.getByRole('status')).toHaveTextContent(message)
    expect(useProjectStore.getState().error).toBe('Error: Unexpected end of JSON input')
    expect(useProjectStore.getState().project).toBeNull()
  })

  it('a load refused by main shows its reason without the prefix Electron adds', async () => {
    expect.hasAssertions()

    await openFolder({
      validate: validatesAs({ valid: true }),
      // The shape ipcRenderer.invoke rejects with when the main-process handler throws
      load: vi
        .fn<ProjectApi['load']>()
        .mockRejectedValue(
          new Error("Error invoking remote method 'project:load': Error: data folder unreadable")
        )
    })
    await failureShown('Could not open "/fixture/not-a-project": data folder unreadable')
  })
})

describe('opening a project: cancel, refusals and other failures', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('cancel in the confirm before the project opens shows nothing and sets no error', async () => {
    expect.hasAssertions()

    await openFolder({
      validate: validatesAs({ valid: true }),
      load: loadRefused(PROJECT_OPEN_CANCELLED)
    })

    expect(globalThis.api.project.load).toHaveBeenCalledWith(FOLDER)
    expect(useToastStore.getState().toasts).toStrictEqual([])
    expect(useProjectStore.getState().error).toBeNull()
    expect(useProjectStore.getState().project).toBeNull()
  })

  it('a network folder main refuses is shown once in plain words', async () => {
    expect.hasAssertions()

    const reason = 'a network folder opens only when chosen with Open Project'
    await openFolder({ validate: validateRefused(reason) })
    await failureShown(`Could not open "/fixture/not-a-project": ${reason}.`)

    expect(useProjectStore.getState().error).not.toBeNull()
    expect(globalThis.api.project.load).not.toHaveBeenCalled()
  })

  it('a load that rejects with a value that is not an Error shows that value', async () => {
    expect.hasAssertions()

    await openFolder({
      validate: validatesAs({ valid: true }),
      load: vi.fn<ProjectApi['load']>().mockRejectedValue('data folder unreadable')
    })
    const message = 'Could not open "/fixture/not-a-project": data folder unreadable'

    const shown = await screen.findByText(message)

    expect(shown).toBeInTheDocument()
  })
})

const PROJECT = fixturePath()
const FILES = ['Fixture_HandWritten.js', 'Fixture_Structs.js'] as const
const textOf = (file: string): string => readFileSync(fixturePath('js', 'plugins', file), 'utf8')
const tab = (id: string): PluginDefinition | undefined =>
  usePluginStore.getState().openPlugins.find((p) => p.id === id)

// Opens `file` as a tab saved by an older version: imported, without its file text
function openStaleTab(file: string, importedFrom = file): string {
  const stale = { ...PluginParser.parsePlugin(textOf(file), file), importedFrom }
  delete stale.rawSource
  act(() => {
    usePluginStore.getState().openPlugin(stale)
  })
  return stale.id
}

const FOLDER_NAME = path.basename(PROJECT)
const RELOAD = `Reload ${FILES.join(', ')} from ${FOLDER_NAME}`

// Renders the app over the fixture project, whose plugin folder lists `listed`, and opens it
const openFixtureProject = async (
  answers: number[] = [],
  listed: string[] = [...FILES, 'Fixture_JaOnly.js']
): Promise<void> => {
  const project = await createFakeApi().project.load(PROJECT)
  const overrides: FakeApiOverrides = {
    dialog: {
      openFolder: vi.fn<OpenFolder>().mockResolvedValue({ kind: 'project', root: PROJECT })
    },
    project: {
      validate: validatesAs({ valid: true }),
      load: vi.fn<ProjectApi['load']>().mockResolvedValue({ ...project, path: PROJECT })
    },
    plugin: { list: vi.fn<Window['api']['plugin']['list']>().mockResolvedValue(listed) }
  }
  vi.stubGlobal('api', createMainApi({ answers, overrides }))
  render(<App />)
  fireEvent.keyDown(globalThis.window, { key: 'o', code: 'KeyO', ctrlKey: true })
  await waitFor(() => {
    expect(useProjectStore.getState().project?.path).toBe(PROJECT)
  })
}

describe(
  'opening a project with imported tabs whose file text is not loaded: reload action',
  APP_TIMEOUT,
  () => {
    beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

    beforeEach(setUp)

    afterEach(tearDown)

    it('one action reloads every such tab whose file is in the project', async () => {
      expect.hasAssertions()

      const ids = FILES.map((file) => openStaleTab(file))
      const elsewhere = openStaleTab(FILES[0], 'Fixture_Elsewhere.js')
      await openFixtureProject()
      fireEvent.click(await screen.findByRole('button', { name: RELOAD }))
      await waitFor(() => {
        expect(ids.map((id) => tab(id)?.rawSource)).toStrictEqual(FILES.map((file) => textOf(file)))
      })

      expect(tab(elsewhere)?.rawSource).toBeUndefined()
      expect(globalThis.api.dialog.message).not.toHaveBeenCalled()
      expect(globalThis.api.plugin.readRaw).toHaveBeenCalledTimes(2)

      await waitFor(() => {
        expect(useToastStore.getState().toasts).toMatchObject([
          { type: 'success', message: 'Reloaded 2 of 2 plugins' }
        ])
      })
    })

    it('a tab with unsaved edits asks first, and Cancel keeps it as it is', async () => {
      expect.hasAssertions()

      const clean = openStaleTab(FILES[0])
      const edited = openStaleTab(FILES[1])
      act(() => {
        usePluginStore.getState().updateMeta({ description: 'Edited before reload' })
      })
      await openFixtureProject([0])
      fireEvent.click(await screen.findByRole('button', { name: RELOAD }))
      await waitFor(() => {
        expect(tab(clean)?.rawSource).toBe(textOf(FILES[0]))
      })
      await waitFor(() => {
        expect(globalThis.api.dialog.message).toHaveBeenCalledTimes(1)
      })
      const options = vi.mocked(globalThis.api.dialog.message).mock.lastCall?.[0]

      expect([options?.title, options?.buttons?.[0]]).toStrictEqual([
        'Reload from project?',
        'Cancel'
      ])
      expect([tab(edited)?.rawSource, tab(edited)?.meta.description]).toStrictEqual([
        undefined,
        'Edited before reload'
      ])

      await waitFor(() => {
        expect(useToastStore.getState().toasts).toMatchObject([
          {
            type: 'warning',
            message: `Reloaded 1 of 2 plugins. Not reloaded: ${FILES[1]}.`,
            duration: 10_000
          }
        ])
      })
    })
  }
)

describe(
  'opening a project with imported tabs whose file text is not loaded: reload notice',
  APP_TIMEOUT,
  () => {
    beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

    beforeEach(setUp)

    afterEach(tearDown)

    it('offers nothing when no such tab has its file in the project', async () => {
      expect.hasAssertions()

      openStaleTab(FILES[0], 'Fixture_Elsewhere.js')
      await openFixtureProject()
      await waitFor(() => {
        expect(globalThis.api.plugin.list).toHaveBeenCalledWith(PROJECT)
      })
      await act(async () => {
        await Promise.resolve()
      })

      expect(useToastStore.getState().toasts).toStrictEqual([])
    })

    it('the notice names the project folder and each tab it would reload', async () => {
      expect.hasAssertions()

      for (const file of FILES) openStaleTab(file)
      await openFixtureProject()
      await screen.findByRole('button', { name: RELOAD })

      expect(useToastStore.getState().toasts.map((t) => t.message)).toStrictEqual([
        `Raw mode cannot save ${FILES.join(', ')} until reloaded: the file text is not loaded. ` +
          `The project folder ${FOLDER_NAME} has these files.`
      ])
    })

    it('the notice names three tabs and counts the rest', async () => {
      expect.hasAssertions()

      const files = [...FILES, 'Fixture_JaOnly.js', 'Fixture_NoIife.js', 'Fixture_Require.js']
      for (const file of files) openStaleTab(file)
      await openFixtureProject([], files)
      const named = `${files.slice(0, 3).join(', ')} and 2 more`
      await screen.findByRole('button', { name: `Reload ${named} from ${FOLDER_NAME}` })

      expect(useToastStore.getState().toasts.at(0)?.message).toMatch(
        new RegExp(`^Raw mode cannot save ${named} until`)
      )
    })

    it('finding those tabs builds no code for a tab whose file text is loaded', async () => {
      expect.hasAssertions()

      const loaded = PluginParser.parsePlugin(textOf(FILES[1]), FILES[1])
      act(() => {
        usePluginStore.getState().openPlugin({ ...loaded, importedFrom: FILES[1] })
      })
      act(() => {
        usePluginStore.getState().updateMeta({ description: 'Edited' })
      })
      // The active tab has no file text, so the code preview builds nothing either
      openStaleTab(FILES[0])
      const build = vi.spyOn(generator, 'generateRawMode')
      try {
        await openFixtureProject()
        await screen.findByRole('button', { name: `Reload ${FILES[0]} from ${FOLDER_NAME}` })

        expect(build).not.toHaveBeenCalled()
      } finally {
        build.mockRestore()
      }
    })
  }
)

const shellSetUp = (): void => {
  setUp()
  vi.stubGlobal('api', createFakeApi())
}

// Renders the app and opens a new plugin from the welcome screen
async function newPlugin(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup()
  render(<App />)
  await user.click(screen.getByRole('button', { name: /Start with a blank plugin/ }))
  await screen.findByRole('tab', { name: 'Metadata' })
  return user
}

const tabNames = (list: HTMLElement): string[] =>
  within(list)
    .getAllByRole('tab')
    .map((editorTab) => editorTab.textContent)

describe('app shell: welcome screen and views', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(shellSetUp)

  afterEach(tearDown)

  it('the welcome screen offers Open Project, New Plugin and the five latest projects', () => {
    act(() => {
      for (let index = 1; index <= 6; index++) {
        useProjectStore.getState().addRecentProject(`/projects/Game${String(index)}`)
      }
    })
    render(<App />)

    expect(screen.getByRole('button', { name: /Load an existing MZ project/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Start with a blank plugin/ })).toBeInTheDocument()

    const recent = screen.getAllByText(/^\/projects\/Game\d$/).map((element) => element.textContent)

    expect(recent).toStrictEqual([6, 5, 4, 3, 2].map((index) => `/projects/Game${String(index)}`))
  })

  it('new Plugin opens the editor on its five tabs', async () => {
    expect.hasAssertions()

    await newPlugin()
    // The editor's tab list is the one holding the Metadata tab; the metadata tab holds its own
    const tabs = screen
      .getAllByRole('tablist')
      .filter((list) => within(list).queryByRole('tab', { name: 'Metadata' }) !== null)
      .map((list) => tabNames(list))

    expect(tabs).toStrictEqual([['Metadata', 'Parameters', 'Commands', 'Structs', 'Code']])
    expect(screen.getByRole('tab', { name: 'Metadata' })).toHaveAttribute('aria-selected', 'true')
  })

  it('the Code tab loads the code editor the first time it is shown', async () => {
    expect.hasAssertions()

    const user = await newPlugin()
    await user.click(screen.getByRole('tab', { name: 'Code' }))
    // The editor loads lazily and React reveals it after its suspense throttle; a cold import
    // takes seconds on a loaded machine, too close to a find query's one-second default
    const heading = await screen.findByRole('heading', { name: 'Custom Code' }, { timeout: 10_000 })

    expect(heading).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Insert Template' })).toBeEnabled()
  })

  it('opening a project names its game in the title bar and asks for a plugin', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    const overrides: FakeApiOverrides = {
      dialog: {
        openFolder: vi.fn<OpenFolder>().mockResolvedValue({ kind: 'project', root: '/project' })
      },
      project: {
        validate: validatesAs({ valid: true }),
        load: vi.fn<ProjectApi['load']>().mockResolvedValue(sampleProject())
      }
    }
    vi.stubGlobal('api', createFakeApi(overrides))
    render(<App />)
    await user.click(screen.getByRole('button', { name: /Load an existing MZ project/ }))

    const title = await screen.findByText('- Sample Game')

    expect(title).toBeInTheDocument()
    expect(screen.getByText('No plugin open')).toBeInTheDocument()
    expect(globalThis.api.project.validate).toHaveBeenCalledWith('/project')
    expect(globalThis.api.project.load).toHaveBeenCalledWith('/project')
  })

  it('with a project open, Analysis shows the plugin analysis and Editor goes back', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    act(() => {
      useProjectStore.getState().setProject(sampleProject())
      usePluginStore.getState().openPlugin(createEmptyPlugin())
    })
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Analysis' }))

    const analysis = await screen.findByRole('heading', { name: 'Plugin Analysis' })

    expect(analysis).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Editor' }))
    const editorTab = await screen.findByRole('tab', { name: 'Metadata' })

    expect(editorTab).toBeInTheDocument()

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Plugin Analysis' })).not.toBeInTheDocument()
    })
  })
})

describe('app shell: keyboard shortcuts', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(shellSetUp)

  afterEach(tearDown)

  it('ctrl+1 to Ctrl+5 select each editor tab', async () => {
    expect.hasAssertions()

    const user = await newPlugin()
    const order: [string, string][] = [
      ['2', 'Parameters'],
      ['3', 'Commands'],
      ['4', 'Structs'],
      ['5', 'Code'],
      ['1', 'Metadata']
    ]
    for (const [key, name] of order) {
      await user.keyboard(`{Control>}${key}{/Control}`)

      expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')
    }
  })

  it('ctrl+N opens another plugin', async () => {
    expect.hasAssertions()

    const user = await newPlugin()

    expect(screen.getAllByRole('button', { name: 'NewPlugin' })).toHaveLength(1)

    await user.keyboard('{Control>}n{/Control}')

    expect(screen.getAllByRole('button', { name: 'NewPlugin' })).toHaveLength(2)
  })

  it('ctrl+B hides the code preview and shows it again', async () => {
    expect.hasAssertions()

    const user = await newPlugin()

    expect(screen.getByRole('heading', { name: 'Generated Code' })).toBeInTheDocument()

    await user.keyboard('{Control>}b{/Control}')

    expect(screen.queryByRole('heading', { name: 'Generated Code' })).not.toBeInTheDocument()

    await user.keyboard('{Control>}b{/Control}')

    expect(screen.getByRole('heading', { name: 'Generated Code' })).toBeInTheDocument()
  })

  it('f1 opens the keyboard shortcuts and Ctrl+, opens the settings', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    // The default key map has no F1 or comma; App matches the key's code
    await user.keyboard('[F1]')
    const shortcuts = await screen.findByRole('dialog', { name: 'Keyboard Shortcuts' })

    expect(shortcuts).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    await user.keyboard('{Control>}[Comma]{/Control}')
    const settings = await screen.findByRole('dialog', { name: 'Settings' })

    expect(settings).toBeInTheDocument()
  })

  it('ctrl+Shift+E shows the plugin browser and hides it again', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    act(() => {
      useProjectStore.getState().setProject(sampleProject())
    })
    render(<App />)

    expect(screen.queryByTestId('plugin-browser-panel')).not.toBeInTheDocument()

    await user.keyboard('{Control>}{Shift>}[KeyE]{/Shift}{/Control}')
    const panel = await screen.findByTestId('plugin-browser-panel')

    expect(panel).toBeInTheDocument()

    await user.keyboard('{Control>}{Shift>}[KeyE]{/Shift}{/Control}')
    await waitFor(() => {
      expect(screen.queryByTestId('plugin-browser-panel')).not.toBeInTheDocument()
    })
  })

  it('f5 hands the same plugin to the preview again', async () => {
    expect.hasAssertions()

    const user = await newPlugin()
    const before = usePluginStore.getState().plugin
    await user.keyboard('[F5]')
    const after = usePluginStore.getState().plugin

    expect(after).not.toBe(before)
    expect(after).toStrictEqual(before)
  })
})

describe('app shell: MCP server', APP_TIMEOUT, () => {
  beforeEach(shellSetUp)

  afterEach(tearDown)

  it('says in the status bar that the MCP server is on, and leads to its settings', async () => {
    expect.hasAssertions()

    const status = vi
      .fn<Window['api']['mcp']['status']>()
      .mockResolvedValue({ state: 'listening', url: 'http://127.0.0.1:50000/mcp' })
    vi.stubGlobal('api', createFakeApi({ mcp: { status } }))
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: MCP_COPY.statusBar }))
    await screen.findByRole('dialog', { name: 'Settings' })

    expect(screen.getByRole('tab', { name: MCP_COPY.tab })).toHaveAttribute('aria-selected', 'true')
  })
})

describe('app shell: keys that act on a plugin with none open', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(shellSetUp)

  afterEach(tearDown)

  it('ctrl+S asks for no file and writes none', async () => {
    expect.hasAssertions()

    render(<App />)
    await userEvent.setup().keyboard('{Control>}s{/Control}')

    expect(globalThis.api.dialog.saveFile).not.toHaveBeenCalled()

    act(() => {
      useProjectStore.getState().setProject(sampleProject())
    })
    await userEvent.setup().keyboard('{Control>}s{/Control}')

    expect(globalThis.api.plugin.save).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts).toStrictEqual([])
  })

  it('f5 opens no plugin', async () => {
    expect.hasAssertions()

    render(<App />)
    await userEvent.setup().keyboard('[F5]')

    expect(usePluginStore.getState().openPlugins).toStrictEqual([])
  })
})

const showButton = (): HTMLElement => screen.getByRole('button', { name: 'Show code preview' })
const isCollapsed = (): boolean => useUIStore.getState().previewCollapsed

// Opens a new plugin and shows none
function openInBackground(): void {
  act(() => {
    usePluginStore.getState().openPlugin(createEmptyPlugin(), { activate: false })
  })
}

describe('app shell: a plugin opened in the background with none shown', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(shellSetUp)

  afterEach(tearDown)

  it('keeps the start screen, and no key acts on a plugin nobody made', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    openInBackground()
    await user.keyboard('{Control>}s{/Control}{Control>}b{/Control}{Control>}w{/Control}')

    expect(screen.queryByTestId('plugin-view')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Load an existing MZ project/ })).toBeInTheDocument()
    expect(globalThis.api.dialog.saveFile).not.toHaveBeenCalled()
    expect(isCollapsed()).toBe(false)
    expect(openNames()).toStrictEqual(['NewPlugin'])
  })

  it('offers no menu command for a plugin that is not shown', async () => {
    expect.hasAssertions()

    openInBackground()
    render(<App />)
    await userEvent.setup().click(screen.getByRole('menuitem', { name: 'File' }))
    const save = await screen.findByRole('menuitem', { name: /^Save \/ Export/ })

    expect(save).toHaveAttribute('aria-disabled', 'true')
  })

  it('with a project it asks for a plugin until the tab is chosen', async () => {
    expect.hasAssertions()

    act(() => {
      useProjectStore.getState().setProject(sampleProject())
    })
    openInBackground()
    render(<App />)

    expect(screen.getByText('No plugin shown')).toBeInTheDocument()
    expect(screen.getByText('Choose an open plugin in the sidebar')).toBeInTheDocument()
    expect(screen.queryByText('No plugin open')).not.toBeInTheDocument()

    await userEvent.setup().click(pluginTab('NewPlugin'))
    const name = await screen.findByTestId('meta-name')

    expect(name).toHaveValue('NewPlugin')
  })
})

describe('app shell: the buttons of the code preview', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(shellSetUp)

  afterEach(tearDown)

  it('a hidden preview leaves a button that shows it', async () => {
    expect.hasAssertions()

    useUIStore.getState().setPreviewCollapsed(true)
    const user = await newPlugin()

    expect(showButton()).toHaveAttribute('aria-expanded', 'false')
    expect(showButton()).toHaveAttribute('aria-keyshortcuts', 'Control+B')

    await user.click(showButton())
    const hideButton = await screen.findByRole('button', { name: 'Hide code preview' })

    expect(hideButton).toHaveAttribute('aria-expanded', 'true')
    expect(hideButton).toHaveAttribute('aria-keyshortcuts', 'Control+B')
    expect(screen.queryByRole('button', { name: 'Show code preview' })).not.toBeInTheDocument()
  })

  it('the focus goes from each button to the one that takes its place', async () => {
    expect.hasAssertions()

    useUIStore.getState().setPreviewCollapsed(true)
    const user = await newPlugin()
    showButton().focus()
    await user.keyboard('{Enter}')
    const hideButton = await screen.findByRole('button', { name: 'Hide code preview' })

    expect(hideButton).toHaveFocus()

    await user.keyboard('{Enter}')

    expect(showButton()).toHaveFocus()
  })

  it('ctrl+B takes the focus along from inside the preview and from nowhere else', async () => {
    expect.hasAssertions()

    const user = await newPlugin()
    const name = screen.getByTestId('meta-name')
    act(() => {
      name.focus()
    })
    await user.keyboard('{Control>}b{/Control}')

    expect(showButton()).toBeInTheDocument()
    expect(name).toHaveFocus()

    await user.keyboard('{Control>}b{/Control}')

    expect(name).toHaveFocus()

    act(() => {
      screen.getByTestId('export-plugin').focus()
    })
    await user.keyboard('{Control>}b{/Control}')

    expect(showButton()).toHaveFocus()
  })
})

describe('app shell: the focus after the code preview hides', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(shellSetUp)

  afterEach(tearDown)

  it('the button leaves a focus that is somewhere else by then where it is', async () => {
    expect.hasAssertions()

    await newPlugin()
    const name = screen.getByTestId('meta-name')
    act(() => {
      name.focus()
      useUIStore.getState().togglePreview(true)
    })

    expect(showButton()).toBeInTheDocument()
    expect(name).toHaveFocus()
    expect(useUIStore.getState().isPreviewFocusOwed).toBe(false)
  })
})

describe('app shell: Ctrl+B where no code preview can show', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(shellSetUp)

  afterEach(tearDown)

  it('in the Analysis view it says where the preview is and leaves the setting alone', async () => {
    expect.hasAssertions()

    act(() => {
      useProjectStore.getState().setProject(sampleProject())
    })
    const user = userEvent.setup()
    render(<App />)
    openSaved('Alpha')
    await user.click(await screen.findByTestId('main-view-analysis'))
    await user.keyboard('{Control>}b{/Control}')

    expect(isCollapsed()).toBe(false)
    expect(useToastStore.getState().toasts.map(({ message }) => message)).toStrictEqual([
      'The code preview shows beside the editor. Click Editor to go back there first.'
    ])
  })

  it('with no plugin open it leaves the setting alone', async () => {
    expect.hasAssertions()

    render(<App />)
    await userEvent.setup().keyboard('{Control>}b{/Control}')

    expect(isCollapsed()).toBe(false)
  })
})

// Opens saved plugins of these names, the last one shown
function openSaved(...names: string[]): void {
  act(() => {
    for (const name of names) {
      const plugin = createEmptyPlugin()
      usePluginStore.getState().openPlugin({ ...plugin, meta: { ...plugin.meta, name } })
    }
  })
}

const openNames = (): string[] => usePluginStore.getState().openPlugins.map(({ meta }) => meta.name)

const pluginTab = (name: string): HTMLElement => screen.getByRole('button', { name })

describe('app shell: closing a plugin from the keyboard', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(shellSetUp)

  afterEach(tearDown)

  it('ctrl+W closes the shown plugin and focuses the tab of the one shown next', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    openSaved('Alpha', 'Beta', 'Gamma')
    render(<App />)
    await user.click(pluginTab('Alpha'))
    act(() => {
      screen.getByTestId('meta-name').focus()
    })
    await user.keyboard('{Control>}w{/Control}')

    expect(openNames()).toStrictEqual(['Beta', 'Gamma'])
    expect(globalThis.api.dialog.message).not.toHaveBeenCalled()

    // Once the closed plugin's view is gone, the next one leaves the focus where it went
    await waitFor(() => {
      expect(screen.getByTestId('meta-name')).toHaveValue('Gamma')
    })

    expect(shownView()).not.toHaveAttribute('inert')
    expect(pluginTab('Gamma')).toHaveFocus()
  })

  it('a held Ctrl+W closes one plugin, not one after another', () => {
    openSaved('Alpha', 'Beta', 'Gamma')
    render(<App />)
    const press = { key: 'w', code: 'KeyW', ctrlKey: true }
    fireEvent.keyDown(document.body, press)
    fireEvent.keyDown(document.body, { ...press, repeat: true })

    expect(openNames()).toStrictEqual(['Alpha', 'Beta'])
  })

  it('ctrl+W on an unsaved plugin asks, and Cancel keeps it and the focus', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    openSaved('Alpha')
    render(<App />)
    act(() => {
      usePluginStore.getState().updateMeta({ description: 'Edited' })
      screen.getByTestId('meta-name').focus()
    })
    await user.keyboard('{Control>}w{/Control}')

    // The fake answers 0, Cancel
    expect(globalThis.api.dialog.message).toHaveBeenCalledTimes(1)
    expect(openNames()).toStrictEqual(['Alpha'])
    expect(screen.getByTestId('meta-name')).toHaveFocus()
  })

  it('closing the last plugin focuses the view shown then, and Ctrl+W closes nothing more', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    openSaved('Alpha')
    render(<App />)
    act(() => {
      screen.getByRole('button', { name: 'Close Alpha' }).focus()
    })
    await user.keyboard('{Enter}')
    const view = screen.getByRole('main')

    expect(openNames()).toStrictEqual([])
    expect(
      within(view).getByRole('button', { name: /Start with a blank plugin/ })
    ).toBeInTheDocument()
    expect(view).toHaveFocus()

    await user.keyboard('{Control>}w{/Control}')

    expect(view).toHaveFocus()
    expect(globalThis.api.dialog.message).not.toHaveBeenCalled()
  })
})

describe('app shell: Ctrl+W behind an open dialog', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(shellSetUp)

  afterEach(tearDown)

  it.each([
    ['Keyboard Shortcuts', '[F1]'],
    ['Settings', '{Control>}[Comma]{/Control}']
  ])('closes nothing while %s is open, and the focus stays in the dialog', async (name, keys) => {
    expect.hasAssertions()

    const user = userEvent.setup()
    openSaved('Alpha', 'Beta')
    render(<App />)
    await user.keyboard(keys)
    const dialog = await screen.findByRole('dialog', { name })
    // The key is still the app's own, though it closes nothing
    const isLeftToOthers = fireEvent.keyDown(dialog, { key: 'w', code: 'KeyW', ctrlKey: true })

    expect(isLeftToOthers).toBe(false)
    expect(openNames()).toStrictEqual(['Alpha', 'Beta'])
    expect(dialog.matches(':focus-within')).toBe(true)

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(dialog).not.toBeInTheDocument()
    })
    await user.keyboard('{Control>}w{/Control}')

    expect(openNames()).toStrictEqual(['Alpha'])
  })
})

// One view is shown at a time: the next one waits until the last has faded out
const shownView = (): HTMLElement => screen.getByTestId('plugin-view')

// Opens another plugin and returns the view that is now fading out
function openAnother(): HTMLElement {
  const leaving = shownView()
  act(() => {
    usePluginStore.getState().openPlugin(createEmptyPlugin())
  })

  expect(shownView()).toBe(leaving)

  return leaving
}

const viewReplaced = async (leaving: HTMLElement): Promise<void> => {
  await waitFor(() => {
    expect(leaving).not.toBeInTheDocument()
  })
}

describe('app shell: replacing the shown plugin', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(shellSetUp)

  afterEach(tearDown)

  it('the view that fades out takes no input, and the one that follows does', async () => {
    expect.hasAssertions()

    await newPlugin()

    expect(shownView()).not.toHaveAttribute('inert')

    const leaving = openAnother()

    expect(leaving).toHaveAttribute('inert')

    await viewReplaced(leaving)

    expect(shownView()).not.toHaveAttribute('inert')
  })

  it('a field that loses the focus with its view hands it to the chosen tab of the next', async () => {
    expect.hasAssertions()

    const user = await newPlugin()
    await user.click(screen.getByRole('tab', { name: 'Parameters' }))
    await user.click(await screen.findByRole('button', { name: 'Add Parameter' }))
    const leaving = shownView()
    await user.keyboard('{Control>}n{/Control}')

    expect(leaving).toHaveAttribute('inert')
    expect(document.body).toHaveFocus()

    await viewReplaced(leaving)

    expect(screen.getByRole('tab', { name: 'Parameters' })).toHaveFocus()
  })

  it('with the analysis shown, the first button of the next view takes the focus', async () => {
    expect.hasAssertions()

    act(() => {
      useProjectStore.getState().setProject(sampleProject())
      usePluginStore.getState().openPlugin(createEmptyPlugin())
    })
    render(<App />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Analysis' }))
    await viewReplaced(openAnother())

    expect(screen.getByRole('button', { name: 'Editor' })).toHaveFocus()
  })

  it('going back before the fade ends gives the view its input and the focus back', async () => {
    expect.hasAssertions()

    await newPlugin()
    const first = usePluginStore.getState().plugin.id
    act(() => {
      screen.getByTestId('meta-name').focus()
    })
    const view = openAnother()
    act(() => {
      usePluginStore.getState().setActivePlugin(first)
    })

    expect(shownView()).toBe(view)
    expect(view).not.toHaveAttribute('inert')
    expect(screen.getByRole('tab', { name: 'Metadata' })).toHaveFocus()
  })

  it('the focus stays where it is outside the view, and where it went during the fade', async () => {
    expect.hasAssertions()

    await newPlugin()
    const settings = screen.getByTestId('settings-open')
    act(() => {
      settings.focus()
    })
    await viewReplaced(openAnother())

    expect(settings).toHaveFocus()

    act(() => {
      screen.getByTestId('meta-name').focus()
    })
    const leaving = openAnother()
    act(() => {
      settings.focus()
    })
    await viewReplaced(leaving)

    expect(settings).toHaveFocus()
  })
})
