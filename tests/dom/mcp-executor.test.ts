// The window's side of the MCP server: it takes main's calls once its saved state is loaded, runs
// them one at a time against the open plugins, and answers each exactly once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MCP_EXECUTORS, startMcpExecutor } from '../../src/renderer/src/lib/mcp/executor'
import {
  commitPending,
  startHistoryRecording,
  useHistoryStore
} from '../../src/renderer/src/stores/history-store'
import {
  usePluginStore,
  useProjectStore,
  useSettingsStore,
  useToastStore,
  useUIStore
} from '../../src/renderer/src/stores'
import type { LoadedPlugin } from '../../src/shared/ipc-types'
import {
  MCP_TOOLS,
  MCP_TOOL_DESCRIPTORS,
  type McpToolArgs,
  type McpToolCall,
  type McpToolName
} from '../../src/shared/mcp-tools'
import { createEmptyPlugin, type PluginDefinition } from '../../src/shared/types/plugin'
import { createFakeApi, sampleProject } from '../helpers/fake-api'
import { SAMPLE_ARGUMENTS } from '../helpers/mcp-samples'
import { unstubGlobals } from './support/load-persisted'
import { resetStores } from './support/reset-stores'

type McpApi = Window['api']['mcp']

const onToolCall = vi.fn<McpApi['onToolCall']>()
const toolResult = vi.fn<McpApi['toolResult']>()
const attach = vi.fn<McpApi['attach']>()

function useApi(): Window['api'] {
  onToolCall.mockReset().mockReturnValue(vi.fn<() => void>())
  toolResult.mockReset().mockResolvedValue()
  attach.mockReset().mockResolvedValue()
  const api = createFakeApi({ mcp: { onToolCall, toolResult, attach } })
  vi.stubGlobal('api', api)
  return api
}

function prepare(): void {
  vi.restoreAllMocks()
  unstubGlobals()
  useApi()
  resetStores()
}

/**
The channels of the window's API that were asked anything, as `namespace.member`
*/
const askedChannels = (api: Window['api']): string[] =>
  Object.entries(api).flatMap(([namespace, members]: [string, object]) =>
    Object.entries(members)
      .filter(
        ([, member]: [string, unknown]) =>
          vi.isMockFunction(member) && member.mock.invocationCallOrder.length > 0
      )
      .map(([name]) => `${namespace}.${name}`)
  )

const namedPlugin = (name: string, fields: Partial<PluginDefinition> = {}): PluginDefinition => {
  const plugin = createEmptyPlugin()
  return { ...plugin, meta: { ...plugin.meta, name }, ...fields }
}

/**
Runs a tool with its sample arguments
*/
const runSample = async (tool: McpToolName): Promise<unknown> => {
  const run = async <T extends McpToolName>(name: T, args: McpToolArgs[T]): Promise<unknown> =>
    MCP_EXECUTORS[name](args)
  return run(tool, SAMPLE_ARGUMENTS[tool])
}

const call = (callId: string): McpToolCall => ({ callId, tool: 'get_studio_state', args: {} })

/**
Starts the executor, and answers what sends it a call as main does
*/
async function started(): Promise<(sent: McpToolCall) => void> {
  await startMcpExecutor()
  const [listener] = onToolCall.mock.lastCall ?? []
  if (listener === undefined) throw new Error('nothing listens for calls')
  return listener
}

const WORKING_TOOLS = new Set<McpToolName>([
  'get_studio_state',
  'get_project_data',
  'list_project_plugins',
  'get_plugin',
  'list_templates',
  'generate_code',
  'validate_plugin',
  'create_plugin',
  'open_project_plugin',
  'edit_plugin'
])

describe('tools of the MCP server in the window', () => {
  beforeEach(prepare)

  it('ask main for nothing but the plugin files, each of them', async () => {
    expect.assertions(4)

    const api = useApi()
    vi.mocked(api.plugin.list).mockResolvedValue([SAMPLE_ARGUMENTS.open_project_plugin.filename])
    useProjectStore.setState({ project: sampleProject() })
    openSampleTab()
    const run: string[] = []
    for (const tool of MCP_TOOLS) {
      await runSample(tool)
      run.push(tool)
    }
    const count = `executors run ${String(run.length)} / registered ${String(Object.keys(MCP_EXECUTORS).length)}`
    process.stdout.write(`${count}\n`)

    expect(run.length).toBeGreaterThan(0)
    expect(new Set(run)).toStrictEqual(new Set(Object.keys(MCP_EXECUTORS)))

    const allowed = new Set(['plugin.save', 'plugin.load', 'plugin.list'])

    expect(askedChannels(api).filter((channel) => !allowed.has(channel))).toStrictEqual([])
    expect(askedChannels(api)).toStrictEqual(expect.arrayContaining(['plugin.list', 'plugin.load']))
  })

  it.each(MCP_TOOLS.filter((tool) => !WORKING_TOOLS.has(tool)))(
    'say that %s cannot run yet, and not to call it again',
    async (tool) => {
      expect.assertions(1)

      await expect(runSample(tool)).resolves.toStrictEqual({
        ok: false,
        kind: 'failed',
        message: expect.stringMatching(
          new RegExp(`cannot run ${tool} yet.*Do not call it`)
        ) as unknown
      })
    }
  )
})

describe('get_studio_state', () => {
  beforeEach(prepare)

  it('leaves out a project and a file that are not there', async () => {
    expect.assertions(2)

    await expect(runSample('get_studio_state')).resolves.toStrictEqual({
      ok: true,
      value: { tabs: [] }
    })

    const plugin = namedPlugin('New_Plugin')
    usePluginStore.getState().openPlugin(plugin)

    await expect(runSample('get_studio_state')).resolves.toStrictEqual({
      ok: true,
      value: {
        tabs: [{ tabId: plugin.id, name: 'New_Plugin', dirty: false, rawMode: false, active: true }]
      }
    })
  })

  it('tells the project and each tab: its file, its changes and its mode', async () => {
    expect.assertions(1)

    const file = '/project/js/plugins/Read_Plugin.js'
    const read = namedPlugin('Read_Plugin', { importedFrom: 'Read_Plugin.js', rawSource: '' })
    const plain = namedPlugin('Plain_Plugin', { importedFrom: 'Plain_Plugin.js' })
    useProjectStore.setState({ project: sampleProject() })
    const store = usePluginStore.getState()
    store.openPlugin(read, { base: { path: file, sha256: 'a1' } })
    store.openPlugin(plain)
    store.updateMeta({ name: 'Renamed_Plugin' })
    useUIStore.setState({ rawModeByPluginId: { [plain.id]: false } })

    await expect(runSample('get_studio_state')).resolves.toStrictEqual({
      ok: true,
      value: {
        project: { name: 'Sample Game', path: '/project' },
        tabs: [
          { tabId: read.id, name: 'Read_Plugin', dirty: false, file, rawMode: true, active: false },
          { tabId: plain.id, name: 'Renamed_Plugin', dirty: true, rawMode: false, active: true }
        ]
      }
    })
  })
})

// Stops the undo recorder a test started
const recording: { stop?: () => void } = {}

function finish(): void {
  recording.stop?.()
  delete recording.stop
}

/**
Everything of the store and the undo history that the user would see change
*/
const shownWork = (): object => {
  const { activePluginId, plugin, isDirty, savedPath } = usePluginStore.getState()
  return {
    activePluginId,
    plugin,
    isDirty,
    savedPath,
    stacks: useHistoryStore.getState().stacks,
    ui: useUIStore.getState()
  }
}

/**
Two tabs at work, with the undo history recorded as the app does: the first is shown, with a step
to undo, one to redo and an edit not recorded yet
*/
function atWork(): { shown: PluginDefinition; other: PluginDefinition } {
  const shown = namedPlugin('Shown_Plugin')
  const other = namedPlugin('Other_Plugin')
  recording.stop = startHistoryRecording(usePluginStore)
  const store = usePluginStore.getState()
  store.openPlugin(other)
  store.openPlugin(shown)
  for (const description of ['one', 'two']) {
    store.updateMeta({ description })
    commitPending(shown.id)
  }
  const undone = useHistoryStore.getState().undo(usePluginStore.getState().plugin)
  if (undone === null) throw new Error('nothing to undo')
  store.setPlugin({ ...undone }, true)
  store.updateMeta({ description: 'three' })
  return { shown, other }
}

/**
Runs a tool while two tabs are at work, and checks that nothing the user works with changed
*/
async function runUnseen<T extends McpToolName>(tool: T, args: McpToolArgs[T]): Promise<unknown> {
  const { shown, other } = atWork()
  const before = shownWork()
  const stacks = { ...useHistoryStore.getState().stacks }
  const result = await MCP_EXECUTORS[tool](args)
  const after = useHistoryStore.getState().stacks

  expect({ ...shownWork(), stacks: {} }).toStrictEqual({ ...before, stacks: {} })
  expect(stacks[shown.id]).toMatchObject({ past: { length: 2 }, future: { length: 1 } })

  for (const { id } of [shown, other]) expect(after[id]).toBe(stacks[id])
  // The edit that was not recorded yet still waits, and becomes one step
  commitPending(shown.id)

  expect(useHistoryStore.getState().stacks[shown.id]?.past.at(-1)?.meta.description).toBe('three')

  return result
}

const lastTab = (): PluginDefinition => {
  const tab = usePluginStore.getState().openPlugins.at(-1)
  if (tab === undefined) throw new Error('no tab is open')
  return tab
}

/**
The tab the sample arguments name, behind the ones at work
*/
const openSampleTab = (): void => {
  const plugin = namedPlugin('Sample_Tab')
  const meta = { ...plugin.meta, localizations: { ja: { help: 'x' } } }
  usePluginStore
    .getState()
    .openPlugin({ ...plugin, id: SAMPLE_ARGUMENTS.get_plugin.tabId, meta }, { activate: false })
}

const STORES = [
  usePluginStore,
  useHistoryStore,
  useUIStore,
  useProjectStore,
  useSettingsStore,
  useToastStore
]

describe('tools that only read', () => {
  beforeEach(prepare)

  afterEach(finish)

  it.each(
    MCP_TOOLS.filter(
      (tool) => WORKING_TOOLS.has(tool) && MCP_TOOL_DESCRIPTORS[tool].annotations.readOnlyHint
    )
  )('leave every store as it was: %s', async (tool) => {
    expect.assertions(2)

    openSampleTab()
    useProjectStore.setState({ project: sampleProject() })
    atWork()
    const before = STORES.map((store) => store.getState())

    await expect(runSample(tool)).resolves.toMatchObject({ ok: true })

    // A store that was not written to still holds the very same state
    expect(STORES.map((store, index) => store.getState() === before[index])).toStrictEqual(
      STORES.map(() => true)
    )
  })
})

describe('create_plugin', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('opens a new plugin behind the tabs at work, by the author the user set', async () => {
    expect.hasAssertions()

    useSettingsStore.setState({ defaultAuthor: 'Someone' })
    const result = await runUnseen('create_plugin', {})
    const made = lastTab()
    const { openPlugins, dirtyByPluginId } = usePluginStore.getState()

    expect(result).toStrictEqual({ ok: true, value: { tabId: made.id } })
    expect(openPlugins).toHaveLength(3)
    expect(made).toStrictEqual({ ...createEmptyPlugin('Someone'), id: made.id })
    // As a new plugin the user makes: closing it loses nothing
    expect(dirtyByPluginId[made.id]).toBeUndefined()
  })

  it('takes the header it is given, which closing the tab would lose', async () => {
    expect.hasAssertions()

    useSettingsStore.setState({ defaultAuthor: 'Someone' })
    const meta = { name: 'Made_Plugin', help: 'Text', orderAfter: ['Base'] }
    await runUnseen('create_plugin', { meta })
    const made = lastTab()

    expect(made.meta).toStrictEqual({ ...createEmptyPlugin('Someone').meta, ...meta })
    expect(usePluginStore.getState().dirtyByPluginId[made.id]).toBe(true)
  })

  it('shows nothing when no plugin is shown', async () => {
    expect.assertions(3)

    const before = shownWork()
    await runSample('create_plugin')

    expect(shownWork()).toStrictEqual(before)
    expect(usePluginStore.getState().activePluginId).toBeNull()
    expect(usePluginStore.getState().openPlugins).toHaveLength(1)
  })
})

const FOLDER = '/project/js/plugins'

/**
Opens a project whose plugin folder holds `Sample_Plugin.js`, which main reads as `read`
*/
function useProjectFile(): { api: Window['api']; read: PluginDefinition } {
  const api = useApi()
  const read = namedPlugin('Sample_Plugin', { importedFrom: 'Sample_Plugin.js', rawSource: '//' })
  const path = `${FOLDER}/Sample_Plugin.js`
  vi.mocked(api.plugin.list).mockResolvedValue(['Other.js', 'Sample_Plugin.js'])
  vi.mocked(api.plugin.load).mockResolvedValue({ plugin: read, path, sha256: 'a1' })
  useProjectStore.setState({ project: sampleProject() })
  return { api, read }
}

describe('open_project_plugin', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('opens a file of the project behind the tabs at work', async () => {
    expect.hasAssertions()

    const { api, read } = useProjectFile()
    const result = await runUnseen('open_project_plugin', { filename: 'Sample_Plugin.js' })
    const { openPlugins, baseByPluginId, baselineByPluginId, dirtyByPluginId } =
      usePluginStore.getState()
    const base = { path: `${FOLDER}/Sample_Plugin.js`, sha256: 'a1' }

    expect(result).toStrictEqual({ ok: true, value: { tabId: read.id, alreadyOpen: false } })
    expect(openPlugins).toHaveLength(3)
    expect(lastTab()).toBe(read)
    expect(api.plugin.load).toHaveBeenCalledExactlyOnceWith('/project', 'Sample_Plugin.js')
    expect({
      base: baseByPluginId,
      read: Object.keys(baselineByPluginId),
      dirtyByPluginId
    }).toStrictEqual({
      base: { [read.id]: base },
      read: [read.id],
      dirtyByPluginId: { [usePluginStore.getState().plugin.id]: true }
    })
  })

  it('finds the tab that has the file already, and reads nothing', async () => {
    expect.hasAssertions()

    const { api, read } = useProjectFile()
    usePluginStore
      .getState()
      .openPlugin(read, { base: { path: `${FOLDER}/Sample_Plugin.js`, sha256: 'a1' } })
    const result = await runUnseen('open_project_plugin', { filename: 'Sample_Plugin.js' })

    expect(result).toStrictEqual({ ok: true, value: { tabId: read.id, alreadyOpen: true } })
    expect(usePluginStore.getState().openPlugins).toHaveLength(3)
    expect(askedChannels(api)).toStrictEqual([])
  })

  it('finds the tab the user opened while the file was read', async () => {
    expect.hasAssertions()

    const { api, read } = useProjectFile()
    const base = { path: `${FOLDER}/Sample_Plugin.js`, sha256: 'a1' }
    const opened = namedPlugin('Sample_Plugin')
    const reading = Promise.withResolvers<LoadedPlugin>()
    vi.mocked(api.plugin.load).mockReturnValueOnce(reading.promise)
    const result = runSample('open_project_plugin')
    await expect.poll(() => vi.mocked(api.plugin.load).mock.calls.length).toBe(1)
    usePluginStore.getState().openPlugin(opened, { base })
    reading.resolve({ plugin: read, ...base })

    await expect(result).resolves.toStrictEqual({
      ok: true,
      value: { tabId: opened.id, alreadyOpen: true }
    })
    expect(usePluginStore.getState().openPlugins).toStrictEqual([opened])
  })

  it('reads a file under the name it has on a disk that ignores case', async () => {
    expect.assertions(1)

    const { api } = useProjectFile()
    useProjectStore.setState({ project: sampleProject(String.raw`C:\Game`) })
    await MCP_EXECUTORS.open_project_plugin({ filename: 'sample_plugin.JS' })

    expect(api.plugin.load).toHaveBeenCalledExactlyOnceWith(String.raw`C:\Game`, 'Sample_Plugin.js')
  })
})

describe('open_project_plugin: what it cannot open', () => {
  beforeEach(prepare)

  it('asks for a project when none is open', async () => {
    expect.assertions(2)

    const api = useApi()

    await expect(runSample('open_project_plugin')).resolves.toStrictEqual({
      ok: false,
      kind: 'no-project',
      message: expect.stringMatching(/Ask the user to open/) as unknown
    })
    expect(askedChannels(api)).toStrictEqual([])
  })

  it.each(['Gone.js', 'sample_plugin.js', '../Sample_Plugin.js'])(
    'knows no file %s, and says where the names are',
    async (filename) => {
      expect.assertions(2)

      const { api } = useProjectFile()
      const result = await MCP_EXECUTORS.open_project_plugin({ filename })

      expect(result).toStrictEqual({
        ok: false,
        kind: 'not-found',
        message: expect.stringMatching(/list_project_plugins/) as unknown
      })
      expect(api.plugin.load).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['list', ({ plugin }: Window['api']) => vi.mocked(plugin.list)],
    ['load', ({ plugin }: Window['api']) => vi.mocked(plugin.load)]
  ] as const)('gives the reason when main cannot %s, and opens no tab', async (member, asked) => {
    expect.assertions(2)

    const { api } = useProjectFile()
    asked(api).mockRejectedValue(
      new Error(`Error invoking remote method 'plugin:${member}': Error: no luck`)
    )

    await expect(runSample('open_project_plugin')).resolves.toStrictEqual({
      ok: false,
      kind: 'failed',
      message: expect.stringMatching(
        /^The file was not opened: no luck\. .*open_project_plugin again/
      ) as unknown
    })
    expect(usePluginStore.getState().openPlugins).toStrictEqual([])
  })
})

describe('calls main sends the window', () => {
  beforeEach(prepare)

  it('are taken once the saved state is loaded, and only then does main hear of it', async () => {
    expect.assertions(4)

    vi.spyOn(usePluginStore.persist, 'hasHydrated').mockReturnValue(false)
    const loaded = vi.spyOn(usePluginStore.persist, 'onFinishHydration')
    const start = startMcpExecutor()
    await Promise.resolve()

    expect(onToolCall).not.toHaveBeenCalled()

    loaded.mock.lastCall?.[0](usePluginStore.getState())
    await start

    expect(onToolCall).toHaveBeenCalledTimes(1)
    expect(attach).toHaveBeenCalledTimes(1)
    expect(attach.mock.invocationCallOrder[0]).toBeGreaterThan(
      onToolCall.mock.invocationCallOrder[0] ?? Infinity
    )
  })

  it('run one at a time, and each is answered under its own id', async () => {
    expect.assertions(4)

    const first = Promise.withResolvers<{ ok: true; value: { name: string } }>()
    const run = vi.spyOn(MCP_EXECUTORS, 'get_studio_state').mockReturnValueOnce(first.promise)
    const send = await started()
    send(call('1'))
    send(call('2'))
    await expect.poll(() => run.mock.calls.length).toBe(1)

    expect(toolResult).not.toHaveBeenCalled()

    first.resolve({ ok: true, value: { name: 'first' } })
    await expect.poll(() => toolResult.mock.calls.length).toBe(2)

    expect(toolResult.mock.calls).toStrictEqual([
      ['1', { ok: true, value: { name: 'first' } }],
      ['2', { ok: true, value: { tabs: [] } }]
    ])
  })

  it('are answered with the reason when a tool breaks, and the next one still runs', async () => {
    expect.assertions(2)

    vi.spyOn(MCP_EXECUTORS, 'get_studio_state').mockRejectedValueOnce(new Error('no luck'))
    const send = await started()
    send(call('1'))
    send(call('2'))
    await expect.poll(() => toolResult.mock.calls.length).toBe(2)

    expect(toolResult.mock.calls).toStrictEqual([
      [
        '1',
        {
          ok: false,
          kind: 'failed',
          message: expect.stringMatching(/get_studio_state.*: no luck\. .*get_plugin/) as unknown
        }
      ],
      ['2', { ok: true, value: { tabs: [] } }]
    ])
  })

  it('get a short answer when main does not take the one of the tool', async () => {
    expect.assertions(2)

    toolResult.mockRejectedValueOnce(new Error('Invalid arguments: mcp:tool-result'))
    const send = await started()
    send(call('1'))
    await expect.poll(() => toolResult.mock.calls.length).toBe(2)

    expect(toolResult.mock.lastCall).toStrictEqual([
      '1',
      { ok: false, kind: 'failed', message: expect.stringMatching(/too large/) as unknown }
    ])
  })
})
