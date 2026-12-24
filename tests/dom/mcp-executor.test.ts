// The window's side of the MCP server: it takes main's calls once its saved state is loaded, runs
// them one at a time against the open plugins, and answers each exactly once.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MCP_EXECUTORS, startMcpExecutor } from '../../src/renderer/src/lib/mcp/executor'
import { usePluginStore, useProjectStore, useUIStore } from '../../src/renderer/src/stores'
import {
  MCP_TOOLS,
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

const WORKING_TOOLS = new Set<McpToolName>(['get_studio_state'])

describe('tools of the MCP server in the window', () => {
  beforeEach(prepare)

  it('ask main for nothing but the plugin files, each of them', async () => {
    expect.assertions(3)

    const api = useApi()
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
    store.openPlugin(read, { path: file, sha256: 'a1' })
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
