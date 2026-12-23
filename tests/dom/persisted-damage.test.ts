// Saved data the app cannot use is backed up and reported, and a full storage quota is reported
// once instead of thrown out of every change. Data no backup was made of is held in memory, and
// the startup message offers to save it to a file.
import { createElement } from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { generatePlugin } from '../../src/renderer/src/lib/generator'
import type { FieldPath } from '../../src/renderer/src/stores/persist'
import { createFakeApi } from '../helpers/fake-api'
import { resetStoreModules, seed, unstubGlobals } from './support/load-persisted'
import { savedStateOf } from './support/persisted-state'
import { previewShown } from './support/preview'

type Api = Window['api']

const KEY = 'mz-plugin-studio-settings'
const BACKUP = `${KEY}.backup`
const PLUGIN_KEY = 'mz-plugin-studio-plugin'
const SEE_BACKUPS = 'Backups can be exported or deleted in Settings > Data > Saved-state backups.'
const EXPORT_IT =
  'Click Export original data to save to a file what was not copied: the app keeps it only until you close this message or the app.'
// Every saved tab here has this id
const TAB_ID = 'a'

// A saved tab every editor can read.
const tab = (name: string) => ({
  id: TAB_ID,
  meta: {
    name,
    version: '1.0.0',
    author: '',
    description: '',
    help: '',
    url: '',
    target: 'MZ',
    dependencies: []
  },
  parameters: [],
  commands: [],
  structs: []
})

const param = (id: string, name: string, type = 'string') => ({
  id,
  name,
  text: name,
  desc: '',
  type,
  default: ''
})

// The plugin store's saved state with this one tab open and active.
function savedTab(openPlugin: Record<string, unknown>): string {
  return JSON.stringify({
    state: {
      plugin: openPlugin,
      openPlugins: [openPlugin],
      activePluginId: TAB_ID,
      schemaVersion: 2
    },
    version: 0
  })
}

// The schema the plugin store writes its index and tab keys at
const PLUGIN_SCHEMA = 4

/**
Stores this one tab, open and active, as this version does: an index naming it and a key of its
own holding it. Returns the tab key's text.
*/
function storeTab(openPlugin: Record<string, unknown>): string {
  const index = { schemaVersion: PLUGIN_SCHEMA, tabIds: [TAB_ID], activePluginId: TAB_ID }
  const text = JSON.stringify({
    schemaVersion: PLUGIN_SCHEMA,
    tab: { definition: openPlugin, dirty: false }
  })
  localStorage.setItem(PLUGIN_KEY, JSON.stringify({ state: index, version: 0 }))
  localStorage.setItem(`${PLUGIN_KEY}.tab.${TAB_ID}`, text)
  return text
}

// The only element of a list; an empty list fails by name
function onlyOf<T>(items: T[]): T {
  const [first] = items
  if (first === undefined || items.length !== 1)
    throw new Error(`expected one item, got ${String(items.length)}`)
  return first
}

// The plugin store imported afresh over localStorage.
async function loadPlugins() {
  await resetStoreModules()
  const { usePluginStore } = await import('../../src/renderer/src/stores/plugin-store')
  const persist = await import('../../src/renderer/src/stores/persist')
  return { usePluginStore, persist }
}

// Writes to any backup entry throw as on a full storage quota; other writes go through.
function failBackupWrites(): void {
  // The stores write to localStorage only
  const setItem = Storage.prototype.setItem.bind(localStorage)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key: string, value: string) => {
    if (key.endsWith('.backup')) throw new DOMException('full', 'QuotaExceededError')
    setItem(key, value)
  })
}

// The settings store imported afresh over localStorage, with the modules it reports through.
async function loadSettings() {
  await resetStoreModules()
  const { useSettingsStore } = await import('../../src/renderer/src/stores/settings-store')
  const persist = await import('../../src/renderer/src/stores/persist')
  const { useToastStore } = await import('../../src/renderer/src/stores/toast-store')
  const { default: log } = await import('electron-log/renderer')
  return { useSettingsStore, persist, useToastStore, log }
}

// The path of a field inside the saved tab named Good
const inGood = (...steps: FieldPath): FieldPath => [
  { key: 'openPlugins' },
  { index: 0, name: 'Good' },
  ...steps
]

const at = (index: number): { index: number } => ({ index })

// Whether a reported path lies in the open tabs
const isInTabs = (path: FieldPath): boolean => {
  const first = path.at(0)
  return first !== undefined && 'key' in first && first.key === 'openPlugins'
}

// Every write throws as on a full storage quota; returns the spy
const fullStorage = (): MockInstance<Storage['setItem']> =>
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })

// Makes each change and writes it at once, as a write per change: the writer would merge them
function writeEach(persist: { flushPersistedState(): void }, ...changes: (() => void)[]): void {
  for (const change of changes) {
    change()
    persist.flushPersistedState()
  }
}

function setUp(): void {
  localStorage.clear()
}

async function tearDown(): Promise<void> {
  vi.restoreAllMocks()
  await resetStoreModules()
}

describe('damaged saved state: unreadable data', () => {
  beforeEach(setUp)

  afterEach(tearDown)

  it('unreadable saved data is backed up, defaults load and the report names it', async () => {
    expect.hasAssertions()

    localStorage.setItem(KEY, '{"state":')
    const { useSettingsStore, persist } = await loadSettings()

    expect(useSettingsStore.getState()).toStrictEqual(useSettingsStore.getInitialState())
    expect(localStorage.getItem(BACKUP)).toBe('{"state":')
    expect(persist.takeRestoreReport()).toStrictEqual([
      { name: KEY, area: 'Settings', kind: 'unparseable', fields: [], backup: 'kept' }
    ])

    useSettingsStore.getState().setTheme('light')
    persist.flushPersistedState()
    const { theme } = savedStateOf(localStorage.getItem(KEY), KEY)

    expect([theme, localStorage.getItem(BACKUP)]).toStrictEqual(['light', '{"state":'])
  })

  it('a second identical unreadable load leaves the backup unchanged', async () => {
    expect.hasAssertions()

    localStorage.setItem(KEY, '{"state":')
    await loadSettings()
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const { persist } = await loadSettings()

    expect(setItem).not.toHaveBeenCalledWith(BACKUP, expect.anything())
    expect(localStorage.getItem(BACKUP)).toBe('{"state":')
    expect(persist.takeRestoreReport().map((entry) => entry.kind)).toStrictEqual(['unparseable'])
  })

  it('an earlier backup is kept and the newer damage is reported as not backed up', async () => {
    expect.hasAssertions()

    localStorage.setItem(BACKUP, '{"state":1}')
    localStorage.setItem(KEY, '{"state":2}')
    const { persist } = await loadSettings()

    expect(localStorage.getItem(BACKUP)).toBe('{"state":1}')

    const entries = persist.takeRestoreReport()

    expect(entries).toStrictEqual([
      { name: KEY, area: 'Settings', kind: 'unparseable', fields: [], backup: 'earlier-copy-kept' }
    ])
    expect(persist.formatRestoreReport(entries)).toBe(
      `Settings: the saved data could not be read, so defaults were loaded; it was not copied because ${BACKUP} already holds an earlier copy. ${EXPORT_IT} ${SEE_BACKUPS}`
    )
  })

  it('a backup that cannot be written still reports what was loaded, and that storage is full', async () => {
    expect.hasAssertions()

    localStorage.setItem(KEY, '{"state":')
    failBackupWrites()
    const { useSettingsStore, persist } = await loadSettings()

    expect(useSettingsStore.getState()).toStrictEqual(useSettingsStore.getInitialState())
    expect(localStorage.getItem(BACKUP)).toBeNull()

    const entries = persist.takeRestoreReport()

    expect(entries).toStrictEqual([
      { name: KEY, area: 'Settings', kind: 'unparseable', fields: [], backup: 'failed' }
    ])

    const text = persist.formatRestoreReport(entries)

    expect(text).toBe(
      `Settings: the saved data could not be read, so defaults were loaded; it could not be copied to ${BACKUP} because storage is full. ${EXPORT_IT} ${SEE_BACKUPS}`
    )
    expect(text).not.toContain('already holds an earlier copy')
  })
})

describe('damaged saved state: newer schema and wrong types', () => {
  beforeEach(setUp)

  afterEach(tearDown)

  it('data from a newer schema is reported as such when its backup cannot be written', async () => {
    expect.hasAssertions()

    localStorage.setItem(KEY, JSON.stringify({ state: { schemaVersion: 99 }, version: 0 }))
    failBackupWrites()
    const { persist } = await loadSettings()

    expect(persist.takeRestoreReport()).toStrictEqual([
      { name: KEY, area: 'Settings', kind: 'newer-schema', fields: [], backup: 'failed' }
    ])
  })

  it('data from a newer schema is backed up and its known fields are kept', async () => {
    expect.hasAssertions()

    const raw = JSON.stringify({
      state: { theme: 'light', editorFontSize: 15, laterField: 'x', schemaVersion: 99 },
      version: 0
    })
    localStorage.setItem(KEY, raw)
    const { useSettingsStore, persist } = await loadSettings()
    const state = useSettingsStore.getState()

    expect({
      theme: state.theme,
      editorFontSize: state.editorFontSize,
      hasLaterField: Object.hasOwn(state, 'laterField'),
      hasSchemaVersion: Object.hasOwn(state, 'schemaVersion')
    }).toStrictEqual({
      theme: 'light',
      editorFontSize: 15,
      hasLaterField: false,
      hasSchemaVersion: false
    })
    expect(localStorage.getItem(BACKUP)).toBe(raw)
    expect(persist.takeRestoreReport().map((entry) => entry.kind)).toStrictEqual(['newer-schema'])
  })

  it('a field of the wrong type takes its default and is named in the report', async () => {
    expect.hasAssertions()

    const raw = JSON.stringify({
      state: { theme: 'purple', editorFontSize: 'big', defaultAuthor: 'Example Author' },
      version: 0
    })
    localStorage.setItem(KEY, raw)
    const { useSettingsStore, persist, log } = await loadSettings()
    const { theme, editorFontSize, defaultAuthor } = useSettingsStore.getState()

    expect([theme, editorFontSize, defaultAuthor]).toStrictEqual(['dark', 13, 'Example Author'])

    const entries = persist.takeRestoreReport()

    expect(entries).toStrictEqual([
      {
        name: KEY,
        area: 'Settings',
        kind: 'fields-reset',
        fields: [[{ key: 'theme' }], [{ key: 'editorFontSize' }]],
        backup: 'kept'
      }
    ])
    expect(persist.formatRestoreReport(entries)).toBe(
      `Settings: theme, editor font size had unexpected values and were reset; a copy was kept as ${BACKUP}. ${SEE_BACKUPS}`
    )
    expect(localStorage.getItem(BACKUP)).toBe(raw)
    expect(log.warn).toHaveBeenCalledWith(
      `Saved ${KEY}: theme had an unexpected value and was reset`
    )
  })
})

describe('damaged saved state: open tabs', () => {
  beforeEach(setUp)

  afterEach(tearDown)

  it('an open tab that cannot be read is named in the report and the saved data is backed up', async () => {
    expect.hasAssertions()

    const raw = JSON.stringify({
      state: {
        openPlugins: [
          { ...tab('Good'), rawSource: 5 },
          { id: 'b', meta: { name: 'Broken' } }
        ],
        schemaVersion: 2
      },
      version: 0
    })
    localStorage.setItem(PLUGIN_KEY, raw)
    const { usePluginStore, persist } = await loadPlugins()

    expect(usePluginStore.getState().openPlugins.map((p) => p.id)).toStrictEqual([TAB_ID])
    expect(localStorage.getItem(`${PLUGIN_KEY}.backup`)).toBe(raw)

    const entries = persist.takeRestoreReport()

    expect(entries).toStrictEqual([
      {
        name: PLUGIN_KEY,
        area: 'Open plugins',
        kind: 'entries-dropped',
        fields: [
          [{ key: 'openPlugins' }, { index: 0, name: 'Good' }, { key: 'rawSource' }],
          [{ key: 'openPlugins' }, { index: 1, name: 'Broken' }]
        ],
        backup: 'kept'
      }
    ])
    expect(persist.formatRestoreReport(entries)).toBe(
      `Open plugins: file text of open plugin Good, open plugin Broken could not be read and were left out; a copy was kept as ${PLUGIN_KEY}.backup. ${SEE_BACKUPS}`
    )
  })

  it('a tab whose details cannot be read opens in the editor and is named in the report', async () => {
    expect.hasAssertions()

    const meta = Object.fromEntries(
      Object.entries(tab('NoDeps').meta).filter(([key]) => key !== 'dependencies')
    )
    const stored = storeTab({ ...tab('NoDeps'), meta })
    vi.stubGlobal('api', createFakeApi())
    vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
    try {
      await resetStoreModules()
      const { default: App } = await import('../../src/renderer/src/App')
      const { useToastStore } = await import('../../src/renderer/src/stores/toast-store')
      const { usePluginStore } = await import('../../src/renderer/src/stores/plugin-store')

      expect(() => render(createElement(App))).not.toThrow()
      expect(usePluginStore.getState().plugin.meta.dependencies).toStrictEqual([])

      const messages = useToastStore.getState().toasts.map((toast) => toast.message)

      expect(messages).toStrictEqual([
        expect.stringContaining('dependencies of open plugin NoDeps')
      ])
      // the tab is stored once, so it is named once
      expect(messages[0]?.split('dependencies of open plugin NoDeps')).toHaveLength(2)
      expect(localStorage.getItem(`${PLUGIN_KEY}.backup`)).toBe(stored)

      // A preview still loading when the test ends would report its load in a later test
      await previewShown()
    } finally {
      cleanup()
      unstubGlobals()
    }
  }, 30_000)
})

describe('damaged saved state: tab contents', () => {
  beforeEach(setUp)

  afterEach(tearDown)

  it('parameters, command arguments and struct fields that cannot be read are left out and named', async () => {
    expect.hasAssertions()

    const raw = savedTab({
      ...tab('Good'),
      parameters: [null, { id: 'p', name: 'x' }, param('q', 'Kept')],
      commands: [
        { id: 'c', name: 'Run', text: 'Run', desc: '', args: [{ id: 'r', name: 'Arg' }] },
        { id: 'd', text: 'No name', desc: '', args: [] }
      ],
      structs: [
        { id: 's', name: 'Point', parameters: [{ ...param('t', 'X', 'number'), desc: 3 }] },
        null
      ]
    })
    localStorage.setItem(PLUGIN_KEY, raw)
    const { usePluginStore, persist } = await loadPlugins()
    const { parameters, commands, structs } = onlyOf(usePluginStore.getState().openPlugins)

    expect(parameters.map((p) => p.name)).toStrictEqual(['Kept'])
    expect(commands).toStrictEqual([{ id: 'c', name: 'Run', text: 'Run', desc: '', args: [] }])
    expect(structs.map((struct) => struct.parameters.map((p) => [p.name, p.desc]))).toStrictEqual([
      [['X', '']]
    ])
    expect(localStorage.getItem(`${PLUGIN_KEY}.backup`)).toBe(raw)

    const dropped = persist.takeRestoreReport().find((entry) => entry.kind === 'entries-dropped')

    expect(dropped?.fields.filter((path) => isInTabs(path))).toStrictEqual([
      inGood({ key: 'parameters' }, at(0)),
      inGood({ key: 'parameters' }, at(1)),
      inGood({ key: 'commands' }, at(0), { key: 'args' }, at(0)),
      inGood({ key: 'commands' }, at(1)),
      inGood({ key: 'structs' }, at(0), { key: 'parameters' }, at(0), { key: 'desc' }),
      inGood({ key: 'structs' }, at(1))
    ])
  })

  it('note group fields of the wrong type are left out and named, and the plugin code is written', async () => {
    expect.assertions(3)

    const meta = {
      ...tab('Notes').meta,
      noteParams: [
        { name: 'Face', type: 'file', dir: 7, data: true, require: 'yes' },
        { name: 'Portrait', type: 'file', dir: 'img/faces', data: 'actors', require: true }
      ]
    }
    storeTab({ ...tab('Notes'), meta })
    const { usePluginStore, persist } = await loadPlugins()
    const { openPlugins } = usePluginStore.getState()

    expect(openPlugins.map((plugin) => plugin.meta.noteParams)).toStrictEqual([
      [
        { name: 'Face', type: 'file' },
        { name: 'Portrait', type: 'file', dir: 'img/faces', data: 'actors', require: true }
      ]
    ])

    const face = [{ key: 'meta' }, { key: 'noteParams' }, { index: 0 }]
    const inTab = [{ key: 'openPlugins' }, { index: 0, name: 'Notes' }, ...face]
    const dropped = persist.takeRestoreReport().find((entry) => entry.kind === 'entries-dropped')

    // the tab is stored once, in its own key
    expect(dropped?.fields).toStrictEqual(
      [inTab].flatMap((path) => ['dir', 'data', 'require'].map((key) => [...path, { key }]))
    )
    expect(() => openPlugins.map((plugin) => generatePlugin(plugin))).not.toThrow()
  })
})

describe('damaged saved state: unknown keys', () => {
  beforeEach(setUp)

  afterEach(tearDown)

  it('an unknown key of any spelling is named as written and the report still names its tab', async () => {
    expect.hasAssertions()

    const keys = ['old (v1)', 'x.y', 'a["\\q"]', 'toString']
    localStorage.setItem(
      PLUGIN_KEY,
      savedTab({
        ...tab('Good'),
        parameters: keys.map((key) => ({ ...param('p', 'X'), [key]: 1 }))
      })
    )
    const { usePluginStore, persist } = await loadPlugins()

    expect(onlyOf(usePluginStore.getState().openPlugins).parameters).toHaveLength(keys.length)

    const entries = persist.takeRestoreReport()
    let text = ''

    expect(() => (text = persist.formatRestoreReport(entries))).not.toThrow()

    const named = keys.map(
      (key, index) => `${key} of parameter ${String(index + 1)} of open plugin Good`
    )
    named[3] = 'to string of parameter 4 of open plugin Good'
    for (const words of named) expect(text).toContain(words)

    expect(text).not.toContain('v1) (Good')
  })
})

// Fifty failed writes of the settings, one of the open plugins, then a write that goes through
// and one more that fails
async function quotaPerStore(): Promise<void> {
  const { useSettingsStore, useToastStore, log, persist } = await loadSettings()
  const { usePluginStore } = await import('../../src/renderer/src/stores/plugin-store')
  const errors = vi.spyOn(log, 'error')
  errors.mockClear()
  const full = fullStorage()
  for (let size = 0; size < 50; size++) {
    writeEach(persist, () => {
      useSettingsStore.getState().setEditorFontSize(10 + size)
    })
  }

  expect(errors).toHaveBeenCalledTimes(1)

  writeEach(persist, () => {
    usePluginStore.getState().setDirty(true)
  })

  expect(errors).toHaveBeenCalledTimes(2)
  expect(useToastStore.getState().toasts.map((toast) => toast.message)).toStrictEqual([
    expect.stringContaining('recent changes to settings were not saved'),
    expect.stringContaining('recent changes to open plugins were not saved')
  ])

  full.mockRestore()
  writeEach(persist, () => {
    useSettingsStore.getState().setTheme('light')
  })

  // the loop's 50 writes and the retry of the pending settings when the plugin store was written
  expect(log.warn).toHaveBeenCalledWith(
    'mz-plugin-studio-settings could not be saved 50 more times while storage was full'
  )

  fullStorage()
  writeEach(persist, () => {
    useSettingsStore.getState().setTheme('dark')
  })

  // One call order entry per logged error
  expect([
    errors.mock.invocationCallOrder.length,
    useToastStore.getState().toasts.length
  ]).toStrictEqual([3, 3])
}

describe('damaged saved state: presets and full storage', () => {
  beforeEach(setUp)

  afterEach(tearDown)

  it('a preset parameter that cannot be read is left out on every load', async () => {
    expect.hasAssertions()

    const raw = JSON.stringify({
      state: {
        parameterPresets: { Mixed: [{}, param('k', 'Kept')] },
        schemaVersion: 1
      },
      version: 0
    })
    localStorage.setItem(KEY, raw)
    const { useSettingsStore, persist } = await loadSettings()
    const presets = Object.entries(useSettingsStore.getState().parameterPresets)

    expect(presets.map(([name, params]) => [name, params.map((p) => p.id)])).toStrictEqual([
      ['Mixed', ['k']]
    ])
    expect(localStorage.getItem(BACKUP)).toBe(raw)
    expect(persist.takeRestoreReport()).toStrictEqual([
      {
        name: KEY,
        area: 'Settings',
        kind: 'entries-dropped',
        fields: [[{ key: 'parameterPresets' }, { entry: 'Mixed' }, { index: 0 }]],
        backup: 'kept'
      }
    ])
  })

  it('a full storage quota is logged once per store, counted after that, and each store reports it', async () => {
    expect.hasAssertions()

    await quotaPerStore()
  })

  it('a full storage quota is logged and reported once, and set does not throw', async () => {
    expect.hasAssertions()

    localStorage.setItem('mz-plugin-studio-ui.backup', '{"state":')
    const { useSettingsStore, useToastStore, log, persist } = await loadSettings()
    const keysBefore = Object.keys(localStorage).length
    fullStorage()

    expect(() => {
      writeEach(
        persist,
        () => {
          useSettingsStore.getState().setTheme('light')
        },
        () => {
          useSettingsStore.getState().setEditorFontSize(16)
        }
      )
    }).not.toThrow()
    expect(log.error).toHaveBeenCalledWith(
      `Storage is full; ${KEY} was not saved:`,
      expect.any(DOMException)
    )
    expect(useToastStore.getState().toasts.map((toast) => toast.message)).toStrictEqual([
      'Storage is full: recent changes to settings were not saved. Backup entries present: mz-plugin-studio-ui.backup; export or delete them in Settings > Data > Saved-state backups. Nothing was deleted.'
    ])
    expect(Object.keys(localStorage)).toHaveLength(keysBefore)
  })
})

// A text no other test stores, so finding it anywhere means this one was kept there
const LOST = '{"state":"held in memory only'

const ALPHA = { name: PLUGIN_KEY, area: 'Open plugins', text: '{"tab":"Alpha' }
const BETA = { name: PLUGIN_KEY, area: 'Open plugins', text: '{"tab":"Beta' }

// Stores two open tabs that cannot be read
function storeDamagedTabs(): void {
  const index = { schemaVersion: PLUGIN_SCHEMA, tabIds: ['a', 'b'], activePluginId: 'a' }
  localStorage.setItem(PLUGIN_KEY, JSON.stringify({ state: index, version: 0 }))
  localStorage.setItem(`${PLUGIN_KEY}.tab.a`, ALPHA.text)
  localStorage.setItem(`${PLUGIN_KEY}.tab.b`, BETA.text)
}

// Everything storage holds, as one text
const allStored = (): string =>
  Object.keys(localStorage)
    .map((key) => localStorage.getItem(key))
    .join('\n')

describe('damaged saved state: data that was not copied', () => {
  beforeEach(setUp)

  afterEach(tearDown)

  it('is held until it is released, and the next save leaves it in no key', async () => {
    expect.hasAssertions()

    localStorage.setItem(BACKUP, '{"state":1}')
    localStorage.setItem(KEY, LOST)
    const { useSettingsStore, persist } = await loadSettings()
    useSettingsStore.getState().setTheme('light')
    persist.flushPersistedState()

    expect(persist.damagedTexts()).toStrictEqual([{ name: KEY, area: 'Settings', text: LOST }])
    expect(allStored()).not.toContain('held in memory only')
    expect(localStorage.getItem(BACKUP)).toBe('{"state":1}')

    persist.releaseDamagedTexts()

    expect(persist.damagedTexts()).toStrictEqual([])
  })

  it('is held when storage had no room for its copy', async () => {
    expect.hasAssertions()

    localStorage.setItem(KEY, LOST)
    failBackupWrites()
    const { persist } = await loadSettings()

    expect(persist.damagedTexts()).toStrictEqual([{ name: KEY, area: 'Settings', text: LOST }])
  })

  it('is not held when its copy was kept', async () => {
    expect.hasAssertions()

    localStorage.setItem(KEY, LOST)
    const { persist } = await loadSettings()

    expect(localStorage.getItem(BACKUP)).toBe(LOST)
    expect(persist.damagedTexts()).toStrictEqual([])
  })

  it.each([
    [
      'with an earlier copy of the open plugins',
      { [`${PLUGIN_KEY}.backup`]: '{"state":1}' },
      [ALPHA, BETA]
    ],
    ['with room for the copy of the first one only', {}, [BETA]]
  ])('is held for each of two damaged tabs, %s', async (_case, earlier, held) => {
    expect.hasAssertions()

    for (const [key, text] of Object.entries(earlier)) localStorage.setItem(key, text)
    storeDamagedTabs()
    const { persist } = await loadPlugins()

    expect(persist.damagedTexts()).toStrictEqual(held)
  })

  it('is held once when more than one thing is wrong with it', async () => {
    expect.hasAssertions()

    const text = JSON.stringify({ state: { theme: 'purple', schemaVersion: 99 }, version: 0 })
    localStorage.setItem(BACKUP, '{"state":1}')
    localStorage.setItem(KEY, text)
    const { persist } = await loadSettings()

    expect(persist.takeRestoreReport().map(({ kind }) => kind)).toStrictEqual([
      'newer-schema',
      'fields-reset'
    ])
    expect(persist.damagedTexts()).toStrictEqual([{ name: KEY, area: 'Settings', text }])
  })
})

const LAYOUT = 'mz-plugin-studio-ui'
// Texts found nowhere else, so finding one means this data was kept there
const DAMAGED_SETTINGS = '{"state":"damaged settings é\r\n'
const DAMAGED_LAYOUT = '{"state":"damaged layout'
const EXPORT = 'Export original data'
const OPEN = 'Open backups'
// Each case renders the whole app from modules imported afresh
const APP_TIMEOUT = { timeout: 30_000 }

const writes = vi.fn<Api['plugin']['saveToPath']>()
const asked = vi.fn<Api['dialog']['saveFile']>()

// Starts the app afresh over what storage holds
async function start() {
  await resetStoreModules()
  const { default: App } = await import('../../src/renderer/src/App')
  const { useToastStore } = await import('../../src/renderer/src/stores/toast-store')
  const persist = await import('../../src/renderer/src/stores/persist')
  const { default: log } = await import('electron-log/renderer')
  const logged: unknown[] = []
  for (const level of ['error', 'warn', 'info'] as const) {
    vi.spyOn(log, level).mockImplementation((...params: unknown[]) => {
      logged.push(...params)
    })
  }
  render(createElement(App))
  return {
    user: userEvent.setup(),
    messages: () => useToastStore.getState().toasts.map(({ message }) => message),
    held: () => persist.damagedTexts().map(({ text }) => text),
    logged: () => logged.map(String).join('\n')
  }
}

// Stores two damaged texts of stores that each have an earlier copy
function storeTwoDamaged(): void {
  seed({ [KEY]: DAMAGED_SETTINGS, [LAYOUT]: DAMAGED_LAYOUT })
  localStorage.setItem(`${KEY}.backup`, 'earlier settings')
  localStorage.setItem(`${LAYOUT}.backup`, 'earlier layout')
}

// The close button of the message shown last
function lastCloseButton(): HTMLElement {
  const close = screen.getAllByRole('button', { name: 'Dismiss notification' }).at(-1)
  if (close === undefined) throw new Error('no message to close')
  return close
}

const button = async (name: string): Promise<HTMLElement> => screen.findByRole('button', { name })

function setUpApp(): void {
  seed({})
  asked.mockReset().mockImplementation(async ({ defaultPath } = {}) => {
    await Promise.resolve()
    return `out/${String(defaultPath)}`
  })
  writes.mockReset().mockImplementation(async (path) => {
    await Promise.resolve()
    return { success: true, path, sha256: '' }
  })
  vi.stubGlobal(
    'api',
    createFakeApi({ dialog: { saveFile: asked }, plugin: { saveToPath: writes } })
  )
  // The build defines this; the status bar shows it.
  vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
}

function tearDownApp(): void {
  cleanup()
  unstubGlobals()
}

describe('startup message: data that was not copied', APP_TIMEOUT, () => {
  beforeEach(setUpApp)

  afterEach(tearDownApp)

  it('saves each damaged text to a file of its own, as it was, then forgets it', async () => {
    expect.hasAssertions()

    storeTwoDamaged()
    const { user, messages, held } = await start()
    const texts = held()
    await user.click(await button(EXPORT))
    await waitFor(() => {
      expect(messages()).toHaveLength(2)
    })

    expect(new Map(writes.mock.calls.map(([path, text]) => [path, text]))).toStrictEqual(
      new Map([
        [`out/${LAYOUT}-original.json`, DAMAGED_LAYOUT],
        [`out/${KEY}-original.json`, DAMAGED_SETTINGS]
      ])
    )
    expect(messages().toSorted((a, b) => a.length - b.length)).toStrictEqual([
      `Layout data exported to out/${LAYOUT}-original.json`,
      `Settings data exported to out/${KEY}-original.json`
    ])
    expect({ before: texts.length, after: held() }).toStrictEqual({ before: 2, after: [] })
  })

  it('offers a file name of its own for each of two damaged tabs', async () => {
    expect.hasAssertions()

    localStorage.setItem(`${PLUGIN_KEY}.backup`, 'earlier tabs')
    storeDamagedTabs()
    const { user, held } = await start()
    await user.click(await button(EXPORT))
    await waitFor(() => {
      expect(held()).toStrictEqual([])
    })

    expect(writes.mock.calls).toStrictEqual([
      [`out/${PLUGIN_KEY}-original-1.json`, ALPHA.text],
      [`out/${PLUGIN_KEY}-original-2.json`, BETA.text]
    ])
  })

  it('offers again what a cancelled dialog left unsaved, and closing the message drops it', async () => {
    expect.hasAssertions()

    storeTwoDamaged()
    const { user, messages, held } = await start()
    const [first] = held()
    asked.mockResolvedValueOnce(null)
    await user.click(await button(EXPORT))
    await waitFor(() => {
      expect(writes).toHaveBeenCalledTimes(1)
    })
    await button(EXPORT)

    expect(held()).toStrictEqual([first])
    expect(messages().at(-1)).toMatch(/^Not saved to a file yet: (?:Layout|Settings)\. /)

    await user.click(lastCloseButton())

    expect(held()).toStrictEqual([])
  })

  it('offers it again when it cannot be written, and writes it to no key and no log', async () => {
    expect.hasAssertions()

    seed({ [KEY]: DAMAGED_SETTINGS })
    localStorage.setItem(`${KEY}.backup`, 'earlier settings')
    writes.mockRejectedValueOnce(new Error('disk full'))
    const { user, messages, held, logged } = await start()
    await user.click(await button(EXPORT))
    await button(EXPORT)

    expect(messages()).toStrictEqual([
      'Export failed: disk full',
      expect.stringMatching(/^Not saved to a file yet: Settings\. /)
    ])
    expect(held()).toStrictEqual([DAMAGED_SETTINGS])
    expect(
      Object.keys(localStorage).filter(
        (key) => key !== KEY && (localStorage.getItem(key) ?? '').includes('damaged settings')
      )
    ).toStrictEqual([])
    expect(logged()).toContain('Failed to export')
    expect(logged()).not.toContain('damaged settings')
  })
})

describe('startup message: data whose copy was kept', APP_TIMEOUT, () => {
  beforeEach(setUpApp)

  afterEach(tearDownApp)

  it('opens the list of copies in the settings', async () => {
    expect.hasAssertions()

    seed({ [KEY]: DAMAGED_SETTINGS })
    const { user } = await start()

    expect(screen.queryByRole('button', { name: EXPORT })).not.toBeInTheDocument()

    await user.click(await button(OPEN))

    await expect(screen.findByRole('tab', { name: 'Data' })).resolves.toHaveAttribute(
      'aria-selected',
      'true'
    )
    await expect(button('Export the Settings backup')).resolves.toBeInTheDocument()
  })

  it('closing the settings the message opened puts the focus on the main view', async () => {
    expect.hasAssertions()

    seed({ [KEY]: DAMAGED_SETTINGS })
    const { user } = await start()

    await user.click(await button(OPEN))
    await screen.findByRole('dialog', { name: 'Settings' })
    // The message went away as its button was pressed, so the button cannot take the focus back
    await waitFor(() => {
      expect(screen.queryByText(OPEN)).not.toBeInTheDocument()
    })
    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.getByRole('main')).toHaveFocus()
    })
  })
})
