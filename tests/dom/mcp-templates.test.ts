// Code templates through the MCP server, with the Code tab never opened: list_templates names every
// one there is, and insertTemplate leaves what the template dialog leaves, or nothing at all.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadTemplateRegistry } from '../../src/renderer/src/lib/generator/template-registry-loader'
import { editPlugin } from '../../src/renderer/src/lib/mcp/edit-tools'
import { listTemplates } from '../../src/renderer/src/lib/mcp/read-tools'
import { startHistoryRecording, useHistoryStore } from '../../src/renderer/src/stores/history-store'
import { usePluginStore } from '../../src/renderer/src/stores'
import { jsonBytes } from '../../src/shared/json-size'
import {
  MCP_MAX_VALUE_BYTES,
  type McpEditOperation,
  type McpPage,
  type McpToolArgs,
  type McpToolResult
} from '../../src/shared/mcp-tools'
import {
  createEmptyPlugin,
  type PluginCommand,
  type PluginDefinition
} from '../../src/shared/types/plugin'
import { resetStores } from './support/reset-stores'

const loader = vi.hoisted(() => vi.fn<typeof loadTemplateRegistry>())
vi.mock(
  import('../../src/renderer/src/lib/generator/template-registry-loader'),
  async (importOriginal) => {
    const actual = await importOriginal()
    loader.mockImplementation(actual.loadTemplateRegistry)
    return { loadTemplateRegistry: loader }
  }
)

const SOUND: McpEditOperation = {
  op: 'insertTemplate',
  templateId: 'audio-se-player',
  values: { filename: 'Cursor9' }
}
const COMMAND: McpEditOperation = {
  op: 'insertTemplate',
  templateId: 'plugin-command-basic',
  values: { commandName: 'go', arg1Name: 'target' }
}
const GO: PluginCommand = { id: 'mine', name: 'go', text: 'Go', desc: 'My own', args: [] }

/**
The code a template writes from its defaults and `values`
*/
async function codeOf(id: string, values: Record<string, unknown>): Promise<string> {
  const { getTemplate, getTemplateDefaults } = await loadTemplateRegistry()
  const template = getTemplate(id)
  if (template === undefined) throw new Error(`no template ${id}`)
  return template.generate({ ...getTemplateDefaults(id), ...values })
}

/**
Opens a plugin with code of its own behind the tab shown
*/
function openBehind(fields: Partial<PluginDefinition> = {}): PluginDefinition {
  const plugin = createEmptyPlugin()
  const behind = {
    ...plugin,
    id: 'behind',
    meta: { ...plugin.meta, name: 'QuestJournal' },
    customCode: 'const a = 1',
    ...fields
  }
  usePluginStore.getState().openPlugin(behind)
  usePluginStore.getState().openPlugin({ ...createEmptyPlugin(), id: 'shown' })
  return behind
}

const behindNow = (): PluginDefinition | undefined =>
  usePluginStore.getState().openPlugins.find(({ id }) => id === 'behind')

const edit = async (...operations: McpEditOperation[]): Promise<McpToolResult> =>
  editPlugin({ tabId: 'behind', operations })

type Templates = Extract<Awaited<ReturnType<typeof listTemplates>>, { ok: true }>['value']

async function askTemplates(args: McpToolArgs['list_templates']): Promise<Templates> {
  const result = await listTemplates(args)
  if (!result.ok) throw new Error(result.message)

  expect(jsonBytes(result.value)).toBeLessThanOrEqual(MCP_MAX_VALUE_BYTES)

  return result.value
}

async function pageAt(offset?: number): Promise<McpPage<{ id: string }>> {
  const value = await askTemplates(offset === undefined ? {} : { offset })
  if (!('templates' in value)) throw new Error('no list of templates')
  return value.templates
}

/**
Every page of list_templates, read as a client does
*/
async function pagesOfTemplates(): Promise<McpPage<{ id: string }>[]> {
  const pages = [await pageAt()]
  for (let next = pages[0]?.nextOffset; next !== undefined; next = pages.at(-1)?.nextOffset) {
    pages.push(await pageAt(next))
  }
  return pages
}

describe('list_templates', () => {
  beforeEach(resetStores)

  it('names every template to choose from, without its fields', async () => {
    expect.hasAssertions()

    const { getAllTemplates } = await loadTemplateRegistry()
    const pages = await pagesOfTemplates()
    const listed = pages.flatMap(({ items }) => items)
    process.stdout.write(
      `templates listed ${String(listed.length)} / held ${String(getAllTemplates().length)}, bytes ${String(jsonBytes(listed))}\n`
    )

    expect(listed.length).toBeGreaterThan(0)
    expect(listed).toStrictEqual(
      getAllTemplates().map(({ id, name, category, description }) => ({
        id,
        name,
        category,
        description
      }))
    )
  })

  it('gives each template it names with its fields, in an answer of its own', async () => {
    expect.hasAssertions()

    const { getAllTemplates } = await loadTemplateRegistry()
    const pages = await pagesOfTemplates()
    const ids = pages.flatMap(({ items }) => items.map(({ id }) => id))
    const answers = await Promise.all(ids.map(async (templateId) => askTemplates({ templateId })))
    const largest = Math.max(...answers.map((value) => jsonBytes(value)))
    process.stdout.write(
      `templates read ${String(answers.length)}, largest ${String(largest)} bytes\n`
    )

    expect(answers.length).toBeGreaterThan(0)
    expect(answers).toStrictEqual(
      getAllTemplates().map(({ id, name, category, description, fields }) => ({
        template: { id, name, category, description, fields }
      }))
    )
  })

  it('knows no other template, and says where the ids are', async () => {
    expect.assertions(1)

    await expect(listTemplates({ templateId: 'audio' })).resolves.toStrictEqual({
      ok: false,
      kind: 'unknown-template',
      message: expect.stringMatching(
        /no template with this templateId.*list_templates without templateId/
      ) as unknown
    })
  })

  it('gives more templates than one answer holds in pages', async () => {
    expect.hasAssertions()

    const registry = await loadTemplateRegistry()
    const many = Array.from({ length: 20 }, (_, copy) => copy).flatMap((copy) =>
      registry
        .getAllTemplates()
        .map((template) => ({ ...template, id: `${template.id}-${String(copy)}` }))
    )
    loader.mockResolvedValue({ ...registry, getAllTemplates: () => many })
    const pages = await pagesOfTemplates()
    loader.mockResolvedValue(registry)

    expect(pages.length).toBeGreaterThan(1)
    expect(pages.flatMap(({ items }) => items.map(({ id }) => id))).toStrictEqual(
      many.map(({ id }) => id)
    )
  })
})

describe('insertTemplate of edit_plugin', () => {
  beforeEach(resetStores)

  it('adds the code of the template after a blank line, with defaults for what is left out', async () => {
    expect.assertions(3)

    const before = openBehind()

    await expect(edit(SOUND)).resolves.toStrictEqual({
      ok: true,
      value: { applied: 1, createdIds: [] }
    })
    expect(behindNow()).toStrictEqual({
      ...before,
      customCode: `const a = 1\n\n${await codeOf('audio-se-player', { filename: 'Cursor9' })}`
    })
    expect(usePluginStore.getState().activePluginId).toBe('shown')
  })

  it('is the whole code of a plugin that has none', async () => {
    expect.assertions(2)

    usePluginStore.getState().openPlugin({ ...createEmptyPlugin(), id: 'behind' })

    expect(behindNow()?.customCode).toBeUndefined()

    await edit(SOUND)

    expect(behindNow()?.customCode).toBe(await codeOf('audio-se-player', { filename: 'Cursor9' }))
  })

  it('adds it to the code an earlier operation of the list set', async () => {
    expect.assertions(1)

    openBehind()
    await edit({ op: 'setCustomCode', code: '// new' }, SOUND)

    expect(behindNow()?.customCode).toBe(
      `// new\n\n${await codeOf('audio-se-player', { filename: 'Cursor9' })}`
    )
  })
})

describe('insertTemplate of a template that registers a command', () => {
  beforeEach(resetStores)

  it('declares the command the code registers, under the name the plugin has by then', async () => {
    expect.assertions(4)

    openBehind()
    const result = await edit(
      { op: 'updateMeta', changes: { name: 'Renamed' } },
      { op: 'updateMeta', changes: { author: 'Client' } },
      COMMAND
    )
    const { commands = [], customCode } = behindNow() ?? {}

    expect(result).toStrictEqual({ ok: true, value: { applied: 3, createdIds: [commands[0]?.id] } })
    expect(commands).toMatchObject([{ name: 'go', args: [{ name: 'target' }] }])
    expect(customCode).toBe(
      `const a = 1\n\n${await codeOf('plugin-command-basic', { commandName: 'go', arg1Name: 'target', pluginName: 'Renamed' })}`
    )
    expect(customCode).toContain('Renamed')
  })

  it('takes the plugin as the user left it while the templates loaded', async () => {
    expect.assertions(1)

    openBehind()
    const loading = Promise.withResolvers<undefined>()
    const registry = await loadTemplateRegistry()
    loader.mockImplementationOnce(async () => {
      await loading.promise
      return registry
    })
    const edited = edit(COMMAND)
    const { setActivePlugin, updateMeta } = usePluginStore.getState()
    setActivePlugin('behind')
    updateMeta({ name: 'TypedMeanwhile' })
    loading.resolve(undefined)
    await edited

    expect(behindNow()?.customCode).toContain('TypedMeanwhile')
  })

  it('takes the plugin name a client gives', async () => {
    expect.assertions(1)

    openBehind()
    const values = { commandName: 'go', pluginName: 'Other' }
    await edit({ op: 'insertTemplate', templateId: 'plugin-command-basic', values })

    expect(behindNow()?.customCode).toBe(
      `const a = 1\n\n${await codeOf('plugin-command-basic', values)}`
    )
  })

  it.each<[string, Partial<PluginDefinition>, McpEditOperation[], string[]]>([
    ['the plugin had', { commands: [GO] }, [], []],
    ['the list added before', {}, [{ op: 'addCommand', command: GO }], ['mine']]
  ])('keeps a command of that name as it is that %s', async (_, fields, earlier, createdIds) => {
    expect.assertions(3)

    openBehind(fields)

    await expect(edit(...earlier, COMMAND)).resolves.toStrictEqual({
      ok: true,
      value: { applied: earlier.length + 1, createdIds }
    })
    expect(behindNow()?.commands).toStrictEqual([GO])
    expect(behindNow()?.customCode).toContain('go')
  })

  it('declares the command again when the list took it away before', async () => {
    expect.assertions(2)

    openBehind({ commands: [GO] })
    await edit({ op: 'removeCommand', commandId: 'mine' }, COMMAND)
    const { commands } = behindNow() ?? {}

    expect(commands).toMatchObject([{ name: 'go', args: [{ name: 'target' }] }])
    expect(commands?.[0]?.id).not.toBe('mine')
  })

  it('is one step to undo, code and command together', async () => {
    expect.assertions(2)

    const stop = startHistoryRecording(usePluginStore)
    const before = openBehind()
    await edit(COMMAND)
    usePluginStore.getState().setActivePlugin('behind')
    const undone = useHistoryStore.getState().undo(usePluginStore.getState().plugin)
    stop()

    expect(behindNow()?.commands).toHaveLength(1)
    expect(undone).toStrictEqual(before)
  })
})

const NEXT = String.raw`None of the operations was applied\. `

/**
A template a client could ask for wrongly: its id and values, the kind of the refusal and its text
*/
const REFUSED: [string, string, Record<string, unknown>, string, string][] = [
  [
    'an id no template has',
    'gone',
    {},
    'unknown-template',
    String.raw`names a template there is not\. ${NEXT}Call list_templates without templateId`
  ],
  [
    'a required field left out',
    'plugin-command-basic',
    {},
    'invalid-template-values',
    String.raw`has values that do not fit the template: Field "Command Name" is required\. ${NEXT}Call list_templates with this templateId`
  ],
  [
    'a value of the wrong type',
    'audio-se-player',
    { filename: 'Cursor9', volume: 'loud' },
    'invalid-template-values',
    String.raw`has values that do not fit the template: Field "[^"]+" must be a number\. ${NEXT}`
  ],
  [
    'a value its own check refuses',
    'plugin-command-basic',
    { commandName: 'go', arg1Name: 'x', arg2Name: 'x' },
    'invalid-template-values',
    String.raw`has values that do not fit the template: Argument 1 and argument 2 need different names\. ${NEXT}`
  ],
  [
    'fields the template does not have',
    'audio-se-player',
    { filename: 'Cursor9', file: 'x', constructor: 'y' },
    'invalid-template-values',
    String.raw`gives fields the template does not have: file, constructor\. ${NEXT}`
  ]
]

describe('insertTemplate that cannot be made', () => {
  beforeEach(resetStores)

  it.each(REFUSED)(
    'changes nothing and names the operation: %s',
    async (_, templateId, values, kind, message) => {
      expect.assertions(2)

      openBehind()
      const before = usePluginStore.getState()

      await expect(
        edit(SOUND, { op: 'insertTemplate', templateId, values }, SOUND)
      ).resolves.toStrictEqual({
        ok: false,
        kind,
        message: expect.stringMatching(
          new RegExp(
            String.raw`^Operation 1 \(insertTemplate\), counting from 0, .*${message}.*send the whole list again\.$`
          )
        ) as unknown
      })
      expect(usePluginStore.getState()).toBe(before)
    }
  )

  it('does not repeat the whole of a long name or value', async () => {
    expect.assertions(2)

    openBehind()
    const long = 'x'.repeat(100_000)
    const results = [
      await edit({ ...SOUND, values: { [long]: 1 } }),
      await edit({
        op: 'insertTemplate',
        templateId: 'input-handler-basic',
        values: { keyName: long }
      })
    ]

    expect(results).toMatchObject([
      { ok: false, kind: 'invalid-template-values' },
      { ok: false, kind: 'invalid-template-values' }
    ])
    expect(results.filter((result) => JSON.stringify(result).length > 1000)).toStrictEqual([])
  })
})
