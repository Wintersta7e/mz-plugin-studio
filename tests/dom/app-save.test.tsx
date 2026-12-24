// Saving from the keyboard: Ctrl+S saves the active tab into the open project, Save All
// (Ctrl+Shift+S) every unsaved tab. Behind `window.api` sit the main-process save and load
// functions, writing to a fresh temporary project, so every conflict is the file check's own.
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  type Mock,
  vi
} from 'vitest'
import App from '../../src/renderer/src/App'
import { RENAME_RETRY_MS } from '../../src/main/atomic-write'
import { createDialogHandlers, type DialogPort } from '../../src/main/ipc/dialog'
import { savePluginFile } from '../../src/main/ipc/plugin'
import { generatePlugin } from '../../src/renderer/src/lib/generator'
import { didReloadFromProject } from '../../src/renderer/src/lib/raw-mode'
import { saveTabToProject } from '../../src/renderer/src/lib/save-plugin'
import {
  useHistoryStore,
  usePluginStore,
  useProjectStore,
  useToastStore,
  useUIStore
} from '../../src/renderer/src/stores'
import { flushPersistedState } from '../../src/renderer/src/stores/persist'
import { TAB_KEY_PREFIX } from '../../src/renderer/src/stores/plugin-storage'
import {
  createEmptyCommand,
  createEmptyParameter,
  createEmptyPlugin,
  type PluginDefinition,
  toBaseline
} from '../../src/renderer/src/types/plugin'
import {
  IPC_CHANNELS,
  type MessageDialogOptions,
  type SaveConflict
} from '../../src/shared/ipc-types'
import type { SaveRefusal } from '../../src/shared/save-refusal'
import { afterAllTests } from '../helpers/after-all-tests'
import { copyFixtureProject } from '../helpers/fixture-project'
import { readBytes, readText } from './support/disk'
import { unstubGlobals } from './support/load-persisted'
import { LOAD_PREVIEW_TIMEOUT_MS, loadPreview } from './support/load-preview'
import { createMainApi, viaIpc } from './support/main-api'
import { diffShown, validationCountsStill } from './support/preview'
import { resetStores } from './support/reset-stores'

type Api = Window['api']

const FILE = 'Fixture_HandWritten.js'

// Each case renders the whole app, which takes seconds on a cold start
const APP_TIMEOUT = { timeout: 30_000 }

// A wait for what a save shows: main writes a temporary file, syncs it to disk and renames it,
// retrying for up to RENAME_RETRY_MS while antivirus or the indexer holds it. On a Windows CI
// runner a save outran the 1 s default of a wait: its case took 4.3 s, under 0.3 s in other runs.
const SAVE_SHOWN = { timeout: RENAME_RETRY_MS + 2000 }

// The fresh temporary project of the running test
const temporary = { root: '' }
const cleanups: string[] = []

const sha = (bytes: string | Buffer): string => createHash('sha256').update(bytes).digest('hex')

const fileIn = (name: string, project = temporary.root): string =>
  path.join(project, 'js', 'plugins', name)

/**
Returns the removal of the test's folders: a function `beforeEach` returns runs after every
`afterEach`, the automatic unmount included, so no timer of the app can fire outside act while
the removal waits on the disk.
*/
async function setUp(): Promise<() => Promise<void>> {
  resetStores()
  // The build defines this; the status bar shows it.
  vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
  const root = await mkdtemp(path.join(tmpdir(), 'app-save-'))
  temporary.root = root
  return async () => {
    await rm(root, { recursive: true, force: true })
    for (const directory of cleanups.splice(0))
      await rm(directory, { recursive: true, force: true })
  }
}

async function tearDown(): Promise<void> {
  // A save still running when a case ends would fail once the case's folder is removed, and
  // its toast would show in the next case. A case that ran this teardown itself has no api left.
  if ('api' in globalThis) {
    const { save, saveToPath } = globalThis.api.plugin
    const running = [
      ...vi.mocked(save).mock.results,
      ...vi.mocked(saveToPath).mock.results
    ].flatMap((result) => (result.type === 'return' ? [result.value] : []))
    await act(async () => {
      await Promise.allSettled(running)
    })
  }
  // A toast's countdown left running would update the still-mounted app outside act()
  act(() => {
    useToastStore.getState().dismissAll()
  })
  unstubGlobals()
}

async function openProject(project = temporary.root): Promise<void> {
  const loaded = { ...(await globalThis.api.project.load(project)), path: project }
  act(() => {
    useProjectStore.getState().setProject(loaded)
  })
}

const editMeta = (meta: Partial<PluginDefinition['meta']>): void => {
  act(() => {
    usePluginStore.getState().updateMeta(meta)
  })
}

const activate = (id: string): void => {
  act(() => {
    usePluginStore.getState().setActivePlugin(id)
  })
}

// Opens a new plugin as the active tab; a `name` is typed into it, which leaves it unsaved.
function openTab(name?: string, description?: string): string {
  const plugin = createEmptyPlugin()
  act(() => {
    usePluginStore.getState().openPlugin(plugin)
    if (name !== undefined) usePluginStore.getState().updateMeta({ name })
    if (description !== undefined) usePluginStore.getState().updateMeta({ description })
  })
  return plugin.id
}

// Opens a new, unsaved plugin named `name` with `code` in its Code tab.
function openTabWithCode(name: string, code: string): string {
  const id = openTab(name)
  act(() => {
    usePluginStore.getState().setCustomCode(code)
  })
  return id
}

// Opens `file` of `project` as the plugin browser does: the tab and the file it was read from.
async function openFromProject(project: string, file: string): Promise<string> {
  const loaded = await globalThis.api.plugin.load(project, file)
  act(() => {
    usePluginStore
      .getState()
      .openPlugin(loaded.plugin, { base: { path: loaded.path, sha256: loaded.sha256 } })
  })
  return loaded.plugin.id
}

// The open tab `id`; throws when no tab has it.
function openTabOf(id: string): PluginDefinition {
  const found = usePluginStore.getState().openPlugins.find((open) => open.id === id)
  if (found === undefined) throw new Error(`no open tab ${id}`)
  return found
}

async function copyProject(): Promise<string> {
  const project = await copyFixtureProject()
  cleanups.push(path.dirname(project))
  return project
}

// A save into the project that waits for `gate` before it reaches main.
const heldSave = (gate: Promise<unknown>): Mock<typeof savePluginFile> =>
  vi.fn<typeof savePluginFile>(async (...args) => {
    await gate
    return savePluginFile(...args)
  })

// Main's save into the project, as the renderer reaches it, failing for Gamma.js as a full disk does.
const saveFailingGamma = (): Mock<typeof savePluginFile> =>
  vi.fn<typeof savePluginFile>(
    viaIpc(IPC_CHANNELS.PLUGIN_SAVE, async (...args: Parameters<typeof savePluginFile>) => {
      if (args[1] === 'Gamma.js') throw new Error('disk full')
      return savePluginFile(...args)
    })
  )

// Main's dialog methods for a handler whose argument check is the only part a test runs.
const notOpened = (): never => {
  throw new Error('the test opens no dialog')
}
const NO_DIALOGS: DialogPort = {
  showOpenDialog: notOpened,
  showSaveDialog: notOpened,
  showMessageBox: notOpened
}

const pressSave = (): void => {
  fireEvent.keyDown(globalThis.window, { key: 's', code: 'KeyS', ctrlKey: true })
}

const pressSaveAll = (): void => {
  fireEvent.keyDown(globalThis.window, { key: 'S', code: 'KeyS', ctrlKey: true, shiftKey: true })
}

const pressUndo = (): void => {
  fireEvent.keyDown(globalThis.window, { key: 'z', code: 'KeyZ', ctrlKey: true })
}

const pressRedo = (): void => {
  fireEvent.keyDown(globalThis.window, { key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true })
}

// Lets a save that is not waiting on the test run to its end.
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

const toasts = (): string[] => useToastStore.getState().toasts.map((t) => `${t.type}: ${t.message}`)

// How many times `run` writes the open plugins to storage once its changes are written, and how
// many changes of the plugin store it made: one write can hide two updates the writer merged.
async function pluginWrites(
  run: () => unknown
): Promise<{ writes: number; notifications: number }> {
  const setItem = vi.spyOn(Storage.prototype, 'setItem')
  let notifications = 0
  const unsubscribe = usePluginStore.subscribe(() => {
    notifications += 1
  })
  try {
    await run()
    await settle()
    flushPersistedState()
    // the store keeps an index of its tabs and a key per tab
    const writes = setItem.mock.calls.filter(
      ([key]) => key === 'mz-plugin-studio-plugin' || key.startsWith(TAB_KEY_PREFIX)
    ).length
    return { writes, notifications }
  } finally {
    unsubscribe()
    setItem.mockRestore()
  }
}

const ONCE = { writes: 1, notifications: 1 }

const plugin = (): PluginDefinition => usePluginStore.getState().plugin

const isDirty = (id: string): boolean => usePluginStore.getState().dirtyByPluginId[id] ?? false

const baseOf = (id: string) => usePluginStore.getState().baseByPluginId[id]

const saveCalls = () => vi.mocked(globalThis.api.plugin.save).mock.calls

const guards = () => saveCalls().map((call) => call[3])

const messages = (): MessageDialogOptions[] =>
  vi.mocked(globalThis.api.dialog.message).mock.calls.map((call) => call[0])

// The undo history of the tab shown, empty when it has none
const shownHistory = (): { past: readonly unknown[]; future: readonly unknown[] } =>
  useHistoryStore.getState().stacks[plugin().id] ?? { past: [], future: [] }

// Waits for the app's delayed history record to hold `count` states of the tab.
const historyHolds = async (count: number): Promise<void> => {
  await waitFor(() => {
    expect(shownHistory().past).toHaveLength(count)
  })
}

// Waits until the toasts shown are `shown`.
const toastsShow = async (shown: string[]): Promise<void> => {
  await waitFor(() => {
    expect(toasts()).toStrictEqual(shown)
  }, SAVE_SHOWN)
}

// Waits until `count` toasts are shown.
const toastCount = async (count: number): Promise<void> => {
  await waitFor(() => {
    expect(toasts()).toHaveLength(count)
  }, SAVE_SHOWN)
}

// Waits until the app has asked `count` message dialogs.
const messagesShown = async (count: number): Promise<void> => {
  await waitFor(() => {
    expect(messages()).toHaveLength(count)
  })
}

// Waits until the app has asked main for `count` saves into the project.
const savesAsked = async (count: number): Promise<void> => {
  await waitFor(() => {
    expect(globalThis.api.plugin.save).toHaveBeenCalledTimes(count)
  })
}

// Waits until the app has opened the save dialog `count` times.
const saveDialogsOpened = async (count: number): Promise<void> => {
  await waitFor(() => {
    expect(globalThis.api.dialog.saveFile).toHaveBeenCalledTimes(count)
  })
}

// Waits until the title bar no longer marks the active tab unsaved.
const modifiedMarkGone = async (): Promise<void> => {
  await waitFor(() => {
    expect(screen.queryByText('(modified)')).not.toBeInTheDocument()
  }, SAVE_SHOWN)
}

// Waits until the app shows that a save wrote the file.
const savedShown = async (): Promise<void> => {
  await screen.findByText('Plugin saved', {}, SAVE_SHOWN)
}

// The combobox showing a value that starts with `text`; throws when none does.
function comboboxShowing(text: string): HTMLElement {
  const found = screen.getAllByRole('combobox').find((box) => box.textContent.startsWith(text))
  if (found === undefined) throw new Error(`no combobox shows ${text}`)
  return found
}

const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')

// Checks the save conflict dialogs the tests of one suite show. After the suite it prints how
// many it checked, and fails when that is none or a kind of `kinds` had no dialog checked.
function conflictChecks(kinds: readonly SaveConflict[]): {
  dialog: (index: number, kind: SaveConflict) => MessageDialogOptions
  afterAll: () => void
} {
  const checkedKinds = new Set<SaveConflict>()
  let checked = 0
  return {
    // The `index`th message dialog, checked as a save conflict's.
    dialog(index, kind) {
      const options = messages().at(index)
      if (options === undefined) throw new Error(`no message dialog ${String(index)}`)

      expect(options.title).toBe('Overwrite file?')
      // Main makes Cancel the default and the Escape answer; the routine passes neither
      expect(options.buttons).toContain('Cancel')
      expect(options).not.toHaveProperty('defaultId')
      expect(options).not.toHaveProperty('cancelId')

      checkedKinds.add(kind)
      checked++
      return options
    },
    afterAll: afterAllTests(() => {
      process.stdout.write(`save conflict dialogs checked ${String(checked)}\n`)
      const unchecked = kinds.filter((kind) => !checkedKinds.has(kind))
      return [
        ...(checked === 0 ? ['no save conflict dialog was checked'] : []),
        ...unchecked.map((kind) => `the ${kind} dialog was not checked`)
      ]
    })
  }
}

const SAVE_FILTERS = [{ name: 'JavaScript Files', extensions: ['js'] }]

// The question before a save to a file not named after the plugin "Alpha".
const RENAMED = {
  type: 'warning',
  title: 'File name differs from plugin name',
  message:
    '"Chosen.js" is not named after the plugin "Alpha". RPG Maker MZ finds a plugin\'s commands by its exact file name and its parameters by its file name in any letter case, so its commands and parameters would not work in a game. Save anyway?',
  buttons: ['Cancel', 'Choose another file', 'Save anyway']
}

// Opens the unsaved plugin "Alpha" with a command and a parameter, whose own code registers a
// command under the typed name.
function openWithBoth(): string {
  const id = openTab('Alpha')
  act(() => {
    usePluginStore.getState().addCommand(createEmptyCommand())
    usePluginStore.getState().addParameter(createEmptyParameter())
    usePluginStore
      .getState()
      .setCustomCode("PluginManager.registerCommand('Alpha', 'Go', () => {});")
  })
  return id
}

// A plugin whose code reads its own name from the file it is loaded from.
const SELF_NAMED_SOURCE = [
  '/*:',
  ' * @target MZ',
  ' * @plugindesc Reads its name from its file',
  ' * @param Speed',
  ' * @default 1',
  ' * @command Show',
  ' */',
  '(() => {',
  '  const name = document.currentScript.src.match(/([^/]+)\\.js$/)[1];',
  '  const params = PluginManager.parameters(name);',
  "  PluginManager.registerCommand(name, 'Show', () => {});",
  '})();',
  ''
].join('\n')

describe('app save: ctrl+S into a project', APP_TIMEOUT, () => {
  const conflicts = conflictChecks(['exists-unrelated'])

  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  afterAll(conflicts.afterAll)

  it("a second new plugin with the default name asks before replacing the first one's file", async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    await openProject()
    const first = openTab()
    const second = openTab(undefined, 'The second plugin')
    render(<App />)
    activate(first)
    pressSave()
    await toastsShow(['success: Plugin saved'])
    const written = await readText(fileIn('NewPlugin.js'))
    activate(second)
    pressSave()
    await messagesShown(1)
    await settle()
    const options = conflicts.dialog(0, 'exists-unrelated')

    expect(options).toMatchObject({
      message: `"${fileIn('NewPlugin.js')}" is not the file this tab last opened or saved. Overwrite it?`,
      buttons: ['Cancel', 'Overwrite', 'Show Diff']
    })
    await expect(readText(fileIn('NewPlugin.js'))).resolves.toBe(written)
    expect({ isDirty: isDirty(second), base: baseOf(second) }).toStrictEqual({
      isDirty: true,
      base: undefined
    })
    // Cancel tries no second write: one save for each tab
    expect({ toasts: toasts(), saves: saveCalls().length }).toStrictEqual({
      toasts: ['success: Plugin saved'],
      saves: 2
    })
    expect(screen.getByText('(modified)')).toBeInTheDocument()
  })

  it('ctrl+S writes the tab into the project, and the next one is checked against what it wrote', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    vi.stubGlobal('api', createMainApi())
    await openProject()
    openTab('Alpha')
    render(<App />)

    expect(screen.getByText('(modified)')).toBeInTheDocument()

    const code = generatePlugin(plugin())
    await user.keyboard('{Control>}s{/Control}')
    await savedShown()

    expect(globalThis.api.plugin.save).toHaveBeenCalledWith(temporary.root, 'Alpha.js', code, {
      base: null
    })
    expect(screen.queryByText('(modified)')).not.toBeInTheDocument()

    const first = await readBytes(fileIn('Alpha.js'))
    await user.type(screen.getByLabelText('Author'), 'Someone')

    expect(screen.getByText('(modified)')).toBeInTheDocument()

    await user.keyboard('{Control>}s{/Control}')
    await savesAsked(2)

    expect(guards().at(1)).toStrictEqual({ base: { path: fileIn('Alpha.js'), sha256: sha(first) } })

    await modifiedMarkGone()
  })
})

describe('app save: ctrl+S without a project', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('ctrl+S without a project writes nothing when the save dialog is closed, and the file chosen next time', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    const target = path.join(temporary.root, 'Alpha.js')
    const chosen = [null, target]
    vi.stubGlobal('api', createMainApi({ chosen: () => chosen.shift() ?? null }))
    openTab('Alpha')
    render(<App />)
    await user.keyboard('{Control>}s{/Control}')
    await saveDialogsOpened(1)
    await settle()

    expect(globalThis.api.plugin.saveToPath).not.toHaveBeenCalled()
    expect(globalThis.api.plugin.save).not.toHaveBeenCalled()
    expect(screen.getByText('(modified)')).toBeInTheDocument()

    const code = generatePlugin(plugin())
    await user.keyboard('{Control>}s{/Control}')
    await savedShown()

    expect(globalThis.api.plugin.saveToPath).toHaveBeenCalledWith(target, code, { base: null })
    expect(screen.queryByText('(modified)')).not.toBeInTheDocument()
  })

  it('ctrl+S without a project asks where to save and writes there', async () => {
    expect.hasAssertions()

    const target = path.join(temporary.root, 'Chosen.js')
    vi.stubGlobal('api', createMainApi({ chosen: () => target }))
    const id = openTab('Alpha')
    render(<App />)
    pressSave()
    await toastsShow(['success: Plugin saved'])

    expect(globalThis.api.dialog.saveFile).toHaveBeenCalledWith({
      defaultPath: 'Alpha.js',
      filters: SAVE_FILTERS
    })

    const bytes = await readBytes(target)

    expect(bytes.toString('utf8')).toBe(generatePlugin(plugin()))
    expect(isDirty(id)).toBe(false)
    expect(usePluginStore.getState().savedPathsByPluginId[id]).toBe(target)
    expect(baseOf(id)).toStrictEqual({ path: target, sha256: sha(bytes) })
  })
})

describe('app save: saving again without a project', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('ctrl+S without a project asks once, then writes the chosen file without asking', async () => {
    expect.hasAssertions()

    const target = path.join(temporary.root, 'Chosen.js')
    vi.stubGlobal('api', createMainApi({ chosen: () => target }))
    const id = openTab('Alpha')
    render(<App />)
    pressSave()
    await toastsShow(['success: Plugin saved'])
    editMeta({ description: 'Second save' })
    pressSave()
    await toastCount(2)

    expect(toasts()[1]).toBe('success: Plugin saved')
    expect(globalThis.api.dialog.saveFile).toHaveBeenCalledTimes(1)
    await expect(readText(target)).resolves.toBe(generatePlugin(plugin()))
    expect(isDirty(id)).toBe(false)
  })

  it('ctrl+S without a project, in a new session, offers the file the tab was saved to', async () => {
    expect.hasAssertions()

    const target = path.join(temporary.root, 'Saved.js')
    await writeFile(target, 'saved last session\n')
    vi.stubGlobal('api', createMainApi({ chosen: () => target }))
    const id = openTab('Alpha')
    act(() => {
      usePluginStore.getState().recordSaves([
        {
          id,
          saved: plugin(),
          path: target,
          sha256: sha('saved last session\n'),
          written: 'saved last session\n'
        }
      ])
    })
    editMeta({ description: 'Edited' })
    render(<App />)
    pressSave()
    await toastsShow(['success: Plugin saved'])

    expect(globalThis.api.dialog.saveFile).toHaveBeenCalledWith({
      defaultPath: target,
      filters: SAVE_FILTERS
    })
    await expect(readText(target)).resolves.toBe(generatePlugin(plugin()))
  })
})

describe(
  'app save: ctrl+S without a project to a file not named after the plugin',
  APP_TIMEOUT,
  () => {
    beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

    beforeEach(setUp)

    afterEach(tearDown)

    it('asks first; Cancel writes nothing and leaves the tab unsaved', async () => {
      expect.hasAssertions()

      const target = path.join(temporary.root, 'Chosen.js')
      vi.stubGlobal('api', createMainApi({ chosen: () => target }))
      const id = openWithBoth()
      render(<App />)
      pressSave()
      await waitFor(() => {
        expect(messages()).toStrictEqual([RENAMED])
      })
      await settle()

      expect(globalThis.api.plugin.saveToPath).not.toHaveBeenCalled()
      await expect(readBytes(target)).rejects.toMatchObject({ code: 'ENOENT' })
      expect(isDirty(id)).toBe(true)
      expect(toasts()).toStrictEqual([])
    })

    it('asks first; Save anyway writes the file once', async () => {
      expect.hasAssertions()

      const target = path.join(temporary.root, 'Chosen.js')
      vi.stubGlobal('api', createMainApi({ chosen: () => target, answers: [2] }))
      const id = openWithBoth()
      render(<App />)
      pressSave()
      await toastsShow(['success: Plugin saved'])

      expect(messages()).toStrictEqual([RENAMED])
      expect(globalThis.api.plugin.saveToPath).toHaveBeenCalledTimes(1)
      await expect(readText(target)).resolves.toBe(generatePlugin(plugin()))
      expect(isDirty(id)).toBe(false)
    })

    it('after Save anyway, does not ask again for that file', async () => {
      expect.hasAssertions()

      const target = path.join(temporary.root, 'Chosen.js')
      vi.stubGlobal('api', createMainApi({ chosen: () => target, answers: [2] }))
      openWithBoth()
      render(<App />)
      pressSave()
      await toastsShow(['success: Plugin saved'])
      editMeta({ description: 'Second save' })
      pressSave()
      await toastCount(2)

      expect(toasts()[1]).toBe('success: Plugin saved')
      expect(messages()).toStrictEqual([RENAMED])
      await expect(readText(target)).resolves.toBe(generatePlugin(plugin()))
    })

    it('choose another file opens the save dialog at a file named after the plugin', async () => {
      expect.hasAssertions()

      const target = path.join(temporary.root, 'Chosen.js')
      const named = path.join(temporary.root, 'Alpha.js')
      const chosen = [target, named]
      vi.stubGlobal('api', createMainApi({ chosen: () => chosen.shift() ?? null, answers: [1] }))
      const id = openWithBoth()
      render(<App />)
      pressSave()
      await toastsShow(['success: Plugin saved'])

      expect(messages()).toStrictEqual([RENAMED])

      const asked = vi.mocked(globalThis.api.dialog.saveFile).mock.calls.at(1)
      // Main's check passes the remembered folder and name to the dialog unchanged
      const saveDialog = createDialogHandlers(NO_DIALOGS)['dialog:save-file']
      const expected = [{ defaultPath: named, filters: SAVE_FILTERS }]

      expect({ asked, checked: saveDialog.check(asked ?? []) }).toStrictEqual({
        asked: expected,
        checked: expected
      })
      await expect(readText(named)).resolves.toBe(generatePlugin(plugin()))
      await expect(readBytes(target)).rejects.toMatchObject({ code: 'ENOENT' })
      expect(usePluginStore.getState().savedPathsByPluginId[id]).toBe(named)
    })
  }
)

describe('app save: ctrl+S without a project to a file the name check passes', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('does not ask for a loaded plugin whose code reads its own name from its file', async () => {
    expect.hasAssertions()

    await mkdir(path.dirname(fileIn('SelfNamed.js')), { recursive: true })
    await writeFile(fileIn('SelfNamed.js'), SELF_NAMED_SOURCE)
    const target = path.join(temporary.root, 'Other.js')
    vi.stubGlobal('api', createMainApi({ chosen: () => target }))
    await openFromProject(temporary.root, 'SelfNamed.js')
    render(<App />)
    pressSave()
    await toastsShow(['success: Plugin saved'])

    expect(messages()).toStrictEqual([])
    await expect(readText(target)).resolves.toBe(SELF_NAMED_SOURCE)
  })

  it('does not ask for a file named after the plugin', async () => {
    expect.hasAssertions()

    const target = path.join(temporary.root, 'Alpha.js')
    vi.stubGlobal('api', createMainApi({ chosen: () => target }))
    openWithBoth()
    render(<App />)
    pressSave()
    await toastsShow(['success: Plugin saved'])

    expect(messages()).toStrictEqual([])
  })
})

describe('app save: storage writes', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('one Ctrl+S writes the open plugins to storage once', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    await openProject()
    openTab('Alpha')
    render(<App />)
    await settle()
    flushPersistedState()
    const writes = await pluginWrites(async () => {
      pressSave()
      await toastsShow(['success: Plugin saved'])
    })

    expect(writes).toStrictEqual(ONCE)
  })

  it('one undo step and one redo step each write the open plugins to storage once', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    openTab()
    render(<App />)
    await historyHolds(1)
    editMeta({ name: 'Alpha' })
    await historyHolds(2)
    await settle()
    flushPersistedState()

    await expect(pluginWrites(pressUndo)).resolves.toStrictEqual(ONCE)
    expect(shownHistory().future).toHaveLength(1)
    expect(isDirty(plugin().id)).toBe(true)
    await expect(pluginWrites(pressRedo)).resolves.toStrictEqual(ONCE)
    expect(shownHistory().future).toHaveLength(0)
  })

  it('one reload writes the open plugins to storage once', async () => {
    expect.hasAssertions()

    const project = await copyProject()
    vi.stubGlobal('api', createMainApi())
    await openProject(project)
    const id = await openFromProject(project, FILE)
    flushPersistedState()
    let isReloaded = false
    const writes = await pluginWrites(async () => {
      isReloaded = await act(async () => didReloadFromProject(id))
    })

    expect(isReloaded).toBe(true)
    expect(writes).toStrictEqual(ONCE)
  })
})

describe('app save: an edit during a save', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it.each([
    ['Ctrl+S', pressSave, 'success: Plugin saved'],
    ['Save All', pressSaveAll, 'success: 1 plugin saved']
  ])('an edit made while %s is in flight stays unsaved', async (_label, press, toast) => {
    expect.hasAssertions()

    const gate = Promise.withResolvers<null>()
    vi.stubGlobal('api', createMainApi({ overrides: { plugin: { save: heldSave(gate.promise) } } }))
    await openProject()
    const id = openTab('Alpha')
    render(<App />)
    press()
    await savesAsked(1)
    editMeta({ description: 'edited during save' })
    await act(async () => {
      gate.resolve(null)
      await gate.promise
    })
    await waitFor(() => {
      expect(toasts()).toContain(toast)
    }, SAVE_SHOWN)

    expect(plugin().meta.description).toBe('edited during save')
    expect(isDirty(id)).toBe(true)

    const bytes = await readBytes(fileIn('Alpha.js'))

    expect(baseOf(id)).toStrictEqual({ path: fileIn('Alpha.js'), sha256: sha(bytes) })
  })
})

// The line of `code` that holds `text`, counted from 1.
const lineOf = (code: string, text: string): number =>
  code.split('\n').findIndex((line) => line.includes(text)) + 1

describe('app save: one tab into the project, for its caller to record', APP_TIMEOUT, () => {
  beforeEach(setUp)

  afterEach(tearDown)

  it('writes the tab and returns its record, leaving the store and the toasts alone', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    const id = openTabWithCode('Alpha', 'const word = /a/d;')
    const code = generatePlugin(openTabOf(id))
    const before = usePluginStore.getState()

    await expect(saveTabToProject(id, temporary.root)).resolves.toStrictEqual({
      status: 'saved',
      record: {
        id,
        saved: openTabOf(id),
        path: fileIn('Alpha.js'),
        sha256: sha(code),
        written: code
      },
      parseError: null,
      engineResidual: ['the regular expression flag d']
    })
    await expect(readText(fileIn('Alpha.js'))).resolves.toBe(code)
    expect(usePluginStore.getState()).toBe(before)
    expect(toasts()).toStrictEqual([])
  })

  it('leaves an error of the write to its caller', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi({ overrides: { plugin: { save: saveFailingGamma() } } }))
    const id = openTab('Gamma')

    await expect(saveTabToProject(id, temporary.root)).rejects.toThrow('disk full')
    expect(isDirty(id)).toBe(true)
  })
})

describe(
  'app save: one tab into the project, for its caller to record: faults and refusals',
  APP_TIMEOUT,
  () => {
    beforeEach(setUp)

    afterEach(tearDown)

    it('returns what is wrong with written code, and the line where later code would break the file', async () => {
      expect.hasAssertions()

      vi.stubGlobal('api', createMainApi())
      const broken = 'let broken = ;'
      const id = openTabWithCode('Alpha', broken)
      const line = lineOf(generatePlugin(openTabOf(id)), broken)

      const saved = await saveTabToProject(id, temporary.root)

      expect(saved).toMatchObject({
        status: 'saved',
        syntaxWarning: { line, message: "Unexpected token ';'" }
      })
      expect('parseError' in saved && saved.parseError).toMatch(/^Unexpected token \(/)

      const compiles = 'var a = 1;'
      await writeFile(fileIn('Alpha.js'), compiles)
      act(() => {
        usePluginStore.setState({
          baseByPluginId: { [id]: { path: fileIn('Alpha.js'), sha256: sha(compiles) } }
        })
      })

      await expect(saveTabToProject(id, temporary.root)).resolves.toStrictEqual({
        status: 'refused',
        kind: 'would-break',
        line
      })
      await expect(readText(fileIn('Alpha.js'))).resolves.toBe(compiles)
    })

    it('refuses without asking when it cannot tell what the file held, or regenerating is unconfirmed', async () => {
      expect.hasAssertions()

      vi.stubGlobal('api', createMainApi())
      const project = await copyProject()
      const loaded = await globalThis.api.plugin.load(project, FILE)
      const { id } = loaded.plugin
      act(() => {
        usePluginStore
          .getState()
          .openPlugin(loaded.plugin, { base: { path: loaded.path, sha256: null } })
      })
      editMeta({ description: 'Edited' })

      await expect(saveTabToProject(id, project)).resolves.toStrictEqual({
        status: 'refused',
        kind: 'unconfirmed'
      })

      act(() => {
        useUIStore.getState().setRawModeForPlugin(id, false)
      })

      await expect(saveTabToProject(id, project)).resolves.toStrictEqual({
        status: 'refused',
        kind: 'needs-confirmation'
      })
      expect(sha(await readBytes(loaded.path))).toBe(loaded.sha256)
      expect(messages()).toStrictEqual([])
    })
  }
)

describe('app save: save all', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('save All skips a tab whose file it did not write, names it and every tab not saved in one report and saves the rest', async () => {
    expect.hasAssertions()

    await mkdir(path.join(temporary.root, 'js', 'plugins'), { recursive: true })
    await writeFile(fileIn('Beta.js'), 'unrelated')
    vi.stubGlobal('api', createMainApi({ overrides: { plugin: { save: saveFailingGamma() } } }))
    await openProject()
    const tabs = [openTab('Alpha'), openTab('Beta'), openTab('Gamma'), openTab('')]
    render(<App />)
    pressSaveAll()
    await toastsShow([
      'warning: Saved 1, failed 1. Not saved, the file there is not the one this tab last opened or saved: Beta. Not saved, no plugin name: 1 tab. Failed: Gamma (disk full).'
    ])
    await validationCountsStill()

    expect(useToastStore.getState().toasts.at(0)?.duration).toBeGreaterThanOrEqual(10_000)
    await expect(readText(fileIn('Beta.js'))).resolves.toBe('unrelated')
    await expect(readText(fileIn('Alpha.js'))).resolves.toContain('@target MZ')
    expect(tabs.map((id) => isDirty(id))).toStrictEqual([false, true, true, true])
    expect(globalThis.api.dialog.message).not.toHaveBeenCalled()
  })

  it('save All of two new plugins with one name saves the first and skips the second', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    await openProject()
    const first = openTab('NewPlugin', 'The first plugin')
    const second = openTab('NewPlugin', 'The second plugin')
    const firstCode = generatePlugin(openTabOf(first))
    render(<App />)
    pressSaveAll()
    await toastsShow([
      'warning: Saved 1. Not saved, the file there is not the one this tab last opened or saved: NewPlugin.'
    ])

    await expect(readText(fileIn('NewPlugin.js'))).resolves.toBe(firstCode)
    expect([first, second].map((id) => isDirty(id))).toStrictEqual([false, true])
  })
})

describe('app save: save all of code with syntax the game engine lacks', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('save All saves every plugin and names the ones the game cannot run, with the syntax', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    await openProject()
    const newer: [name: string, code: string][] = [
      ['Alpha', 'class A { static { this.word = /a/d } }'],
      ['Beta', 'const fine = 1;'],
      ['Gamma', 'const word = /a/d;']
    ]
    const tabs = newer.map(([name, code]) => openTabWithCode(name, code))
    render(<App />)
    pressSaveAll()
    await toastsShow([
      'warning: Saved 3. Saved, but with syntax RPG Maker MZ cannot run: Alpha (a static { } block in a class, the regular expression flag d), Gamma (the regular expression flag d).'
    ])

    expect(tabs.map((id) => isDirty(id))).toStrictEqual([false, false, false])
    await expect(readText(fileIn('Alpha.js'))).resolves.toContain('static { this.word')
  })

  it('save All names each saved plugin whose code is not valid for the game, with what is wrong', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    await openProject()
    const codes: [name: string, code: string][] = [
      ['Alpha', 'const word = /[a--b]/v;'],
      ['Beta', 'const fine = 1;'],
      ['Gamma', 'let broken = ;'],
      ['Delta', 'const word = /a/d;']
    ]
    const tabs = codes.map(([name, code]) => openTabWithCode(name, code))
    render(<App />)
    pressSaveAll()
    await toastCount(1)

    expect(toasts().join('\n')).toMatch(
      /^warning: Saved 4\. Saved, but with syntax RPG Maker MZ cannot run: Alpha \(Invalid regular expression flag \(\d+:\d+\)\), Gamma \(line \d+: Unexpected token ';'\), Delta \(the regular expression flag d\)\.$/
    )
    expect(tabs.map((id) => isDirty(id))).toStrictEqual([false, false, false, false])
    await expect(readText(fileIn('Gamma.js'))).resolves.toContain('let broken = ;')
  })
})

describe('app save: save all without a project', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('save All without a project writes a tab saved earlier, asks once for a new one and names every tab in one report', async () => {
    expect.hasAssertions()

    const target = path.join(temporary.root, 'Alpha.js')
    // The first save dialog is Alpha's own save; the second, Beta's in Save All, is cancelled
    const chosen = [target, null]
    vi.stubGlobal('api', createMainApi({ chosen: () => chosen.shift() ?? null }))
    const alpha = openTab('Alpha')
    render(<App />)
    pressSave()
    await toastsShow(['success: Plugin saved'])
    editMeta({ description: 'Edited after the first save' })
    const beta = openTab('Beta')
    const unnamed = openTab('')
    act(() => {
      useToastStore.getState().dismissAll()
    })
    pressSaveAll()
    await toastsShow([
      'warning: Saved 1 (Alpha). Not saved, the save was cancelled: Beta. Not saved, no plugin name: 1 tab.'
    ])
    await validationCountsStill()

    expect({
      dialogs: vi
        .mocked(globalThis.api.dialog.saveFile)
        .mock.calls.map((call) => call[0]?.defaultPath),
      writes: vi.mocked(globalThis.api.plugin.saveToPath).mock.calls.map((call) => call[0]),
      dirty: [alpha, beta, unnamed].map((id) => isDirty(id)),
      prompts: messages()
    }).toStrictEqual({
      dialogs: ['Alpha.js', 'Beta.js'],
      writes: [target, target],
      dirty: [false, true, true],
      prompts: []
    })
    await expect(readText(target)).resolves.toBe(generatePlugin(openTabOf(alpha)))
  })
})

describe('app save: tabs read from a file', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('a tab opened from the plugin browser and saved records the file it wrote', async () => {
    expect.hasAssertions()

    const project = await copyProject()
    const list = vi.fn<Api['plugin']['list']>().mockResolvedValue([FILE])
    vi.stubGlobal('api', createMainApi({ overrides: { plugin: { list } } }))
    await openProject(project)
    render(<App />)
    fireEvent.keyDown(globalThis.window, { key: 'E', code: 'KeyE', ctrlKey: true, shiftKey: true })
    fireEvent.click(await screen.findByTitle(FILE))
    await waitFor(() => {
      expect(plugin().importedFrom).toBe(FILE)
    })
    const id = plugin().id
    editMeta({ description: 'Edited and saved' })
    const saved = plugin()
    pressSave()
    await toastsShow(['success: Plugin saved'])
    const onDisk = await readBytes(fileIn(FILE, project))
    const state = usePluginStore.getState()

    expect(onDisk.toString('utf8')).toContain('Edited and saved')
    expect(state.plugin.rawSource).toBe(onDisk.toString('utf8'))
    expect({
      baseline: state.baselineByPluginId[id],
      base: state.baseByPluginId[id],
      isDirty: isDirty(id)
    }).toStrictEqual({
      baseline: toBaseline(saved),
      base: { path: fileIn(FILE, project), sha256: sha(onDisk) },
      isDirty: false
    })
  })

  it('a tab loaded from a file cannot be renamed, and Ctrl+S writes the file it came from', async () => {
    expect.hasAssertions()

    const project = await copyProject()
    vi.stubGlobal('api', createMainApi())
    await openProject(project)
    const id = await openFromProject(project, FILE)
    render(<App />)

    expect(screen.getByLabelText('Plugin Name')).toHaveAttribute('readonly')

    // A name that differs from the file, as a tab restored from an older version can hold
    editMeta({ name: 'Renamed', description: 'Kept' })
    pressSave()
    await toastsShow(['success: Plugin saved'])
    await validationCountsStill()

    expect(saveCalls().map((call) => call[1])).toStrictEqual([FILE])
    await expect(readText(fileIn(FILE, project))).resolves.toContain('Kept')
    await expect(readBytes(fileIn('Renamed.js', project))).rejects.toThrow(/ENOENT/)
    expect(isDirty(id)).toBe(false)
  })

  it('reload of a tab in the open project, or with no file recorded, does not ask', async () => {
    expect.hasAssertions()

    const project = await copyProject()
    vi.stubGlobal('api', createMainApi())
    await openProject(project)
    const read = await openFromProject(project, FILE)

    await expect(act(async () => didReloadFromProject(read))).resolves.toBe(true)

    const loaded = await globalThis.api.plugin.load(project, FILE)
    act(() => {
      usePluginStore.getState().openPlugin(loaded.plugin)
    })

    await expect(act(async () => didReloadFromProject(loaded.plugin.id))).resolves.toBe(true)
    expect(messages()).toStrictEqual([])
    expect(baseOf(loaded.plugin.id)).toHaveProperty('path', fileIn(FILE, project))
  })
})

describe('app save: a tab read from another project', APP_TIMEOUT, () => {
  const conflicts = conflictChecks(['exists-unrelated'])

  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  afterAll(conflicts.afterAll)

  it("a tab read from another project asks before replacing the open project's file", async () => {
    expect.hasAssertions()

    const first = await copyProject()
    const second = await copyProject()
    vi.stubGlobal('api', createMainApi())
    const id = await openFromProject(first, FILE)
    editMeta({ description: 'Edited in the first' })
    await openProject(second)
    const firstBytes = await readBytes(fileIn(FILE, first))
    const secondBytes = await readBytes(fileIn(FILE, second))
    render(<App />)
    pressSave()
    await messagesShown(1)
    await settle()
    await validationCountsStill()
    const options = conflicts.dialog(0, 'exists-unrelated')

    expect(options.message).toBe(
      `"${fileIn(FILE, second)}" is not the file this tab last opened or saved. Overwrite it?`
    )
    await expect(readBytes(fileIn(FILE, second))).resolves.toStrictEqual(secondBytes)
    await expect(readBytes(fileIn(FILE, first))).resolves.toStrictEqual(firstBytes)
    expect(isDirty(id)).toBe(true)
    expect(baseOf(id)).toHaveProperty('path', fileIn(FILE, first))
  })

  it('reload of a tab read from another project asks first, and Cancel reads nothing', async () => {
    expect.hasAssertions()

    const first = await copyProject()
    const second = await copyProject()
    vi.stubGlobal('api', createMainApi())
    const id = await openFromProject(first, FILE)
    await openProject(second)

    await expect(act(async () => didReloadFromProject(id))).resolves.toBe(false)
    expect(messages()).toStrictEqual([
      {
        type: 'question',
        title: 'Reload from another project?',
        message: `This tab was last read from or saved to ${fileIn(FILE, first)}, which is not in the open project's plugins folder. Reload it from ${fileIn(FILE, second)} instead?`,
        buttons: ['Cancel', 'Reload']
      }
    ])
    expect(globalThis.api.plugin.readRaw).not.toHaveBeenCalled()
    expect(baseOf(id)).toHaveProperty('path', fileIn(FILE, first))
  })

  it("reload of a tab read from another project, confirmed, takes the open project's file", async () => {
    expect.hasAssertions()

    const first = await copyProject()
    const second = await copyProject()
    const text = `${await readText(fileIn(FILE, second))}// the second copy\n`
    await writeFile(fileIn(FILE, second), text)
    vi.stubGlobal('api', createMainApi({ answers: [1] }))
    const id = await openFromProject(first, FILE)
    await openProject(second)

    await expect(act(async () => didReloadFromProject(id))).resolves.toBe(true)
    expect(messages()).toHaveLength(1)
    expect(plugin().rawSource).toBe(text)
    expect(baseOf(id)).toStrictEqual({ path: fileIn(FILE, second), sha256: sha(text) })
  })
})

describe('app save: a file changed on disk', APP_TIMEOUT, () => {
  const conflicts = conflictChecks(['changed-on-disk'])

  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  afterAll(conflicts.afterAll)

  it('a file changed on disk while its prompt is open is asked about again', async () => {
    expect.hasAssertions()

    const project = await copyProject()
    const file = fileIn(FILE, project)
    const text = await readText(file)
    const changed = `${text}\n// changed elsewhere\n`
    const changedAgain = `${text}\n// changed elsewhere again\n`
    let asked = 0
    const message = vi.fn<Api['dialog']['message']>(async () => {
      asked++
      if (asked > 1) return 0
      await writeFile(file, changedAgain)
      return 1
    })
    vi.stubGlobal('api', createMainApi({ overrides: { dialog: { message } } }))
    await openProject(project)
    const id = await openFromProject(project, FILE)
    render(<App />)
    await validationCountsStill()
    await act(async () => writeFile(file, changed))
    editMeta({ description: 'Edited' })
    pressSave()
    await messagesShown(2)
    await settle()
    for (const index of [0, 1]) {
      const options = conflicts.dialog(index, 'changed-on-disk')

      expect(options).toMatchObject({
        message: `"${file}" has changed on disk since this tab last read or saved it. Overwrite it?`,
        buttons: ['Cancel', 'Overwrite', 'Reload from project', 'Show Diff']
      })
    }

    // Strict equality also holds that the second save does not skip the compile check
    expect(guards()).toStrictEqual([
      { base: { path: file, sha256: sha(text) } },
      { base: { path: file, sha256: sha(changed) } }
    ])
    await expect(readText(file)).resolves.toBe(changedAgain)
    expect({ isDirty: isDirty(id), saves: saveCalls().length }).toStrictEqual({
      isDirty: true,
      saves: 2
    })
    expect(screen.getByText('(modified)')).toBeInTheDocument()
  })
})

describe('app save: overwrite', APP_TIMEOUT, () => {
  const conflicts = conflictChecks(['exists-unrelated', 'would-break'])

  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  afterAll(conflicts.afterAll)

  it('overwrite on a file this tab did not write retries against the bytes it was shown', async () => {
    expect.hasAssertions()

    await mkdir(path.join(temporary.root, 'js', 'plugins'), { recursive: true })
    await writeFile(fileIn('Alpha.js'), '// old file\n')
    vi.stubGlobal('api', createMainApi({ answers: [1] }))
    await openProject()
    const id = openTab('Alpha')
    render(<App />)
    pressSave()
    await toastsShow(['success: Plugin saved'])
    conflicts.dialog(0, 'exists-unrelated')

    // Strict equality also holds that the retry does not skip the compile check
    expect(guards()).toStrictEqual([
      { base: null },
      { base: { path: fileIn('Alpha.js'), sha256: sha('// old file\n') } }
    ])

    const bytes = await readBytes(fileIn('Alpha.js'))

    expect(bytes.toString('utf8')).toBe(generatePlugin(plugin()))
    expect(baseOf(id)).toStrictEqual({ path: fileIn('Alpha.js'), sha256: sha(bytes) })
  })

  it('overwrite on code that would stop the file compiling skips only that check', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi({ answers: [1] }))
    await openProject()
    const id = openTab('Alpha')
    render(<App />)
    pressSave()
    await toastsShow(['success: Plugin saved'])
    const compiling = await readBytes(fileIn('Alpha.js'))
    act(() => {
      usePluginStore.getState().setCustomCode('let broken = ;')
    })
    pressSave()
    await toastCount(3)
    const options = conflicts.dialog(0, 'would-break')
    const written = await readText(fileIn('Alpha.js'))
    // The prompt and the warning both name the line of the file that does not compile
    const brokenLine = written.split('\n').findIndex((line) => line.includes('let broken = ;')) + 1
    const shownFile = escaped(fileIn('Alpha.js'))

    expect(options.message).toMatch(
      new RegExp(
        String.raw`^Saving would stop "${shownFile}" from compiling \(line ${brokenLine}: .+\)\. Overwrite it anyway\?$`
      )
    )

    const base = { path: fileIn('Alpha.js'), sha256: sha(compiling) }

    expect({ guards: guards().slice(1), isDirty: isDirty(id) }).toStrictEqual({
      guards: [{ base }, { base, overwriteBroken: true }],
      isDirty: false
    })
    // The second toast, then the third, one per line
    expect(toasts().slice(1).join('\n')).toMatch(
      /^success: Plugin saved\nwarning: Saved, but the file does not compile \(line \d+\): .+/
    )
    expect(written).toContain('let broken = ;')
    expect(
      screen.getByText(new RegExp(String.raw`does not compile \(line ${brokenLine}\)`))
    ).toBeInTheDocument()
  })
})

// Gives the open plugin an error of its fields and code that does not parse
function addErrors(): void {
  act(() => {
    const { addParameter, setCustomCode } = usePluginStore.getState()
    addParameter({ ...createEmptyParameter(), name: 'speed' })
    addParameter({ ...createEmptyParameter(), name: 'speed' })
    setCustomCode('function (')
  })
}

describe('app save: errors in the preview do not block a save', APP_TIMEOUT, () => {
  const conflicts = conflictChecks(['would-break'])

  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  afterAll(conflicts.afterAll)

  it('a new plugin with errors is written, with a warning that it does not compile', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    await openProject()
    openTab('Alpha')
    addErrors()
    render(<App />)
    await screen.findByRole('button', { name: /^2 errors\b/u }, { timeout: 10_000 })
    pressSave()
    await toastCount(2)

    expect(toasts().join('\n')).toMatch(
      /^success: Plugin saved\nwarning: Saved, but the file does not compile \(line \d+\): .+$/
    )
    expect(guards()).toStrictEqual([{ base: null }])
    expect(messages()).toStrictEqual([])

    const written = await readText(fileIn('Alpha.js'))
    await validationCountsStill()

    expect(written).toBe(generatePlugin(plugin()))
  })

  it('the same errors over a file that compiles are asked about, not refused', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi({ answers: [0] }))
    await openProject()
    openTab('Alpha')
    render(<App />)
    pressSave()
    await toastsShow(['success: Plugin saved'])
    const compiling = await readText(fileIn('Alpha.js'))
    addErrors()
    pressSave()
    await messagesShown(1)
    await settle()

    expect(conflicts.dialog(0, 'would-break').buttons).toStrictEqual(['Cancel', 'Overwrite'])

    await validationCountsStill()

    await expect(readText(fileIn('Alpha.js'))).resolves.toBe(compiling)
  })

  it('no error of the preview is a reason to refuse a save', () => {
    // The compiler checks each type; at run time each check returns true
    const typeChecks = [
      expectTypeOf<SaveConflict>().toEqualTypeOf<
        'exists-unrelated' | 'changed-on-disk' | 'would-break'
      >(),
      expectTypeOf<SaveRefusal>().toEqualTypeOf<
        | 'source-missing'
        | 'header-without-main-block'
        | 'unparsable-source'
        | 'invalid-output'
        | 'duplicate-struct'
        | 'needs-confirmation'
      >()
    ]

    expect(typeChecks).toStrictEqual([true, true])
  })
})

// What the open diff compares: its two texts and the line above them
const shownDiff = async () => {
  const left = await diffShown()
  const right = screen.getByTestId('monaco-diff-modified')
  return {
    left: left instanceof HTMLTextAreaElement ? left.value : undefined,
    right: right instanceof HTMLTextAreaElement ? right.value : undefined,
    label: screen.queryByText(/^Compared with /)?.textContent
  }
}

const onDiskLabel = (file: string): string =>
  `Compared with ${file} on disk, as it was when the save stopped.`

// A file in the test's folder, outside any project
const inRoot = (name: string): string => path.join(temporary.root, name)

// Everything the app has saved for its next start, as one text
function savedForNextStart(): string {
  flushPersistedState()
  return Array.from({ length: localStorage.length }, (_, index) =>
    localStorage.getItem(localStorage.key(index) ?? '')
  ).join('\n')
}

describe('app save: show diff from the overwrite prompt', APP_TIMEOUT, () => {
  const conflicts = conflictChecks(['exists-unrelated', 'changed-on-disk'])

  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  afterAll(conflicts.afterAll)

  it('show Diff writes nothing, compares with the file on disk, and the next save asks again', async () => {
    expect.hasAssertions()

    const project = await copyProject()
    const file = fileIn(FILE, project)
    const changed = `${await readText(file)}\n// changed elsewhere\n`
    vi.stubGlobal('api', createMainApi({ answers: [3] }))
    await openProject(project)
    const id = await openFromProject(project, FILE)
    act(() => {
      useUIStore.getState().setMainView('analysis')
      useUIStore.getState().setPreviewCollapsed(true)
    })
    render(<App />)
    await writeFile(file, changed)
    editMeta({ description: 'Edited' })
    pressSave()
    const diff = await shownDiff()
    await settle()

    expect(diff).toMatchObject({ left: changed, label: onDiskLabel(FILE) })
    expect(diff.right).toContain('Edited')
    expect({
      isDirty: isDirty(id),
      toasts: toasts(),
      view: useUIStore.getState().mainView,
      isSavedForNextStart: savedForNextStart().includes('changed elsewhere')
    }).toStrictEqual({ isDirty: true, toasts: [], view: 'editor', isSavedForNextStart: false })

    pressSave()
    await messagesShown(2)
    await settle()

    // The second save meets the same conflict: same question, same check, nothing written
    expect([
      conflicts.dialog(0, 'changed-on-disk'),
      guards().at(0),
      await readText(file)
    ]).toStrictEqual([conflicts.dialog(1, 'changed-on-disk'), guards().at(1), changed])
  })

  it('show Diff of a plugin with no file of its own can be closed again', async () => {
    expect.hasAssertions()

    await mkdir(path.join(temporary.root, 'js', 'plugins'), { recursive: true })
    await writeFile(fileIn('Alpha.js'), '')
    vi.stubGlobal('api', createMainApi({ answers: [2] }))
    await openProject()
    openTab('Alpha')
    render(<App />)
    pressSave()

    await expect(shownDiff()).resolves.toMatchObject({ left: '', label: onDiskLabel('Alpha.js') })

    conflicts.dialog(0, 'exists-unrelated')
    fireEvent.click(screen.getByRole('button', { name: 'Diff' }))

    expect(screen.queryByTestId('monaco-diff-original')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Diff' })).toBeDisabled()
  })

  it('a file whose text cannot be shown offers no Show Diff', async () => {
    expect.hasAssertions()

    await mkdir(path.join(temporary.root, 'js', 'plugins'), { recursive: true })
    await writeFile(fileIn('Alpha.js'), Buffer.from([0x2f, 0x2f, 0x20, 0x83, 0x65]))
    vi.stubGlobal('api', createMainApi())
    await openProject()
    openTab('Alpha')
    render(<App />)
    pressSave()
    await messagesShown(1)
    await settle()

    expect(conflicts.dialog(0, 'exists-unrelated').buttons).toStrictEqual(['Cancel', 'Overwrite'])
  })
})

describe('app save: show diff in save all without a project', APP_TIMEOUT, () => {
  const conflicts = conflictChecks(['changed-on-disk'])

  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  afterAll(conflicts.afterAll)

  it('show Diff ends Save All, shows the tab it asked about and names the tabs not reached', async () => {
    expect.hasAssertions()

    // Beta is saved first by itself; Save All then asks where Alpha goes
    const chosen = [inRoot('Beta.js'), inRoot('Alpha.js')]
    vi.stubGlobal('api', createMainApi({ chosen: () => chosen.shift() ?? null, answers: [2] }))
    const alpha = openTab('Alpha')
    const beta = openTab('Beta')
    render(<App />)
    pressSave()
    await toastsShow(['success: Plugin saved'])
    editMeta({ description: 'Edited after the first save' })
    await writeFile(inRoot('Beta.js'), '// changed elsewhere\n')
    const gamma = openTab('Gamma')
    const delta = openTab('Delta')
    act(() => {
      useToastStore.getState().dismissAll()
    })
    pressSaveAll()
    await toastsShow([
      'warning: Saved 1 (Alpha). Not saved, you chose Show Diff: Beta. Save All stopped to show the diff and did not try: Gamma, Delta.'
    ])

    await expect(shownDiff()).resolves.toMatchObject({
      left: '// changed elsewhere\n',
      label: onDiskLabel('Beta.js')
    })
    conflicts.dialog(0, 'changed-on-disk')
    expect({
      shown: plugin().id,
      dirty: [alpha, beta, gamma, delta].map((id) => isDirty(id)),
      saveDialogs: vi.mocked(globalThis.api.dialog.saveFile).mock.calls.length
    }).toStrictEqual({ shown: beta, dirty: [false, true, true, true], saveDialogs: 2 })
    await expect(readText(inRoot('Beta.js'))).resolves.toBe('// changed elsewhere\n')
  })

  it('show Diff in the question about raw mode ends Save All too and shows its tab', async () => {
    expect.hasAssertions()

    const project = await copyProject()
    const readByPath = vi
      .fn<Api['plugin']['readByPath']>()
      .mockImplementation(async (file) => readFile(file, 'utf8'))
    const overrides = { plugin: { readByPath } }
    vi.stubGlobal('api', createMainApi({ answers: [1], overrides }))
    const imported = await openFromProject(project, FILE)
    editMeta({ description: 'Edited' })
    act(() => {
      useUIStore.getState().setRawModeForPlugin(imported, false)
    })
    openTab('Beta')
    render(<App />)
    pressSaveAll()
    await toastsShow([
      'warning: Saved 0. Not saved, you chose Show Diff: Fixture_HandWritten. Save All stopped to show the diff and did not try: Beta.'
    ])

    const diff = await shownDiff()
    const saved = await readText(fileIn(FILE, project))

    expect(diff).toMatchObject({ left: saved })
    expect(plugin().id).toBe(imported)
    expect(globalThis.api.dialog.saveFile).not.toHaveBeenCalled()
  })
})

describe('app save: undo and redo around a save', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('undo after a save marks the tab unsaved', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi({ chosen: () => path.join(temporary.root, 'Chosen.js') }))
    const id = openTab()
    render(<App />)
    await historyHolds(1)
    editMeta({ name: 'Alpha' })
    await historyHolds(2)
    pressSave()
    await toastsShow(['success: Plugin saved'])

    expect(isDirty(id)).toBe(false)

    pressUndo()

    expect(shownHistory().future).toHaveLength(1)
    expect(isDirty(id)).toBe(true)
  })

  it('redo after a save marks the tab unsaved', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi({ chosen: () => path.join(temporary.root, 'Chosen.js') }))
    const id = openTab()
    render(<App />)
    await historyHolds(1)
    editMeta({ name: 'Alpha' })
    await historyHolds(2)
    pressUndo()
    pressSave()
    await toastsShow(['success: Plugin saved'])

    expect(isDirty(id)).toBe(false)

    pressRedo()

    expect(shownHistory().future).toHaveLength(0)
    expect(isDirty(id)).toBe(true)
  })

  it('one undo after one edit restores the state before the edit, and redo applies it again', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    openTab()
    render(<App />)
    await historyHolds(1)
    editMeta({ name: 'Alpha' })
    await historyHolds(2)
    pressUndo()

    expect(plugin().meta.name).toBe('NewPlugin')

    pressRedo()

    expect(plugin().meta.name).toBe('Alpha')
  })
})

describe('app save: undo and redo', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('undo steps back through two edits one at a time, and redo forward again', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    openTab()
    render(<App />)
    await historyHolds(1)
    editMeta({ name: 'Alpha' })
    await historyHolds(2)
    editMeta({ name: 'Beta' })
    await historyHolds(3)
    const names: string[] = []
    for (const press of [pressUndo, pressUndo, pressUndo, pressRedo, pressRedo, pressRedo]) {
      press()
      names.push(plugin().meta.name)
    }

    expect(names).toStrictEqual(['Alpha', 'NewPlugin', 'NewPlugin', 'Alpha', 'Beta', 'Beta'])
  })

  it('undo shows the select options a parameter had before the last typed option', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    openTab()
    render(<App />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('tab', { name: 'Parameters' }))
    await user.click(screen.getByRole('button', { name: 'Add Parameter' }))
    await user.click(comboboxShowing('String'))
    await user.click(await screen.findByRole('option', { name: /^Select/ }))
    const options = (): HTMLElement => screen.getByPlaceholderText(/^option1\|Option 1/)
    await user.type(options(), 'a|')
    // Outlasts the app's delay before it records an edit, so undo returns to this state
    await act(async () => new Promise((resolve) => setTimeout(resolve, 600)))
    await user.type(options(), 'b')

    expect(options()).toHaveValue('a|b')

    pressUndo()

    expect(options()).toHaveValue('a')
  })

  it('undo right after an edit, before it is recorded, restores the state before the edit', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    openTab()
    render(<App />)
    await historyHolds(1)
    editMeta({ name: 'Alpha' })
    pressUndo()

    expect(plugin().meta.name).toBe('NewPlugin')

    pressRedo()

    expect(plugin().meta.name).toBe('Alpha')
  })
})

describe('app save: the end of a test', APP_TIMEOUT, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(tearDown)

  it('leaves no toast whose countdown can fire after the test', async () => {
    expect.hasAssertions()

    vi.stubGlobal('api', createMainApi())
    render(<App />)
    await settle()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      act(() => {
        useToastStore.getState().addToast({ type: 'success', message: 'Plugin saved' })
      })

      expect(screen.getByText('Plugin saved')).toBeInTheDocument()

      await tearDown()
      // The toast's countdown runs out after the test, outside any act()
      vi.advanceTimersByTime(3000)
    } finally {
      vi.useRealTimers()
    }

    expect(toasts()).toStrictEqual([])
  })
})
