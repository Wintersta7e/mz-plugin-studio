// What the MCP server's read tools answer: the plugins, their code and the project's data, in parts
// small enough for a client, which together are the whole and never silently less than it.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { answerMessage } from '../../src/main/mcp/protocol'
import { generatePlugin } from '../../src/renderer/src/lib/generator'
import { MCP_EXECUTORS } from '../../src/renderer/src/lib/mcp/executor'
import {
  generateCode,
  getPlugin,
  getProjectData,
  getStudioState,
  listProjectPlugins,
  validateOpenPlugin
} from '../../src/renderer/src/lib/mcp/read-tools'
import { lineWindow, pageWithin } from '../../src/renderer/src/lib/mcp/value-cap'
import { usePluginStore, useProjectStore, useUIStore } from '../../src/renderer/src/stores'
import {
  MCP_INSTRUCTIONS,
  MCP_MAX_VALUE_BYTES,
  MCP_PROTOCOL_VERSIONS,
  MCP_TOOL_DESCRIPTORS,
  type McpLineWindow,
  type McpPage,
  type McpToolArgs,
  type McpToolName,
  type McpToolResult
} from '../../src/shared/mcp-tools'
import {
  createEmptyPlugin,
  type PluginCommand,
  type PluginDefinition,
  type PluginParameter,
  type PluginStruct
} from '../../src/shared/types/plugin'
import { createFakeApi, sampleProject } from '../helpers/fake-api'
import { SAMPLE_ARGUMENTS } from '../helpers/mcp-samples'
import { unstubGlobals } from './support/load-persisted'
import { resetStores } from './support/reset-stores'

const MOST_LINES = 2000

type PluginValue = Extract<ReturnType<typeof getPlugin>, { ok: true }>['value']
type CodeValue = Extract<Awaited<ReturnType<typeof generateCode>>, { ok: true }>['value']

function prepare(): void {
  vi.restoreAllMocks()
  unstubGlobals()
  vi.stubGlobal('api', createFakeApi())
  resetStores()
}

const parameter = (index: number, fields: Partial<PluginParameter> = {}): PluginParameter => ({
  id: `p${String(index)}`,
  name: `setting${String(index)}`,
  text: `Setting ${String(index)}`,
  desc: `What setting "${String(index)}" does`,
  type: 'number',
  default: index,
  min: 0,
  max: 9999,
  ...fields
})
const command = (index: number): PluginCommand => ({
  id: `c${String(index)}`,
  name: `run${String(index)}`,
  text: `Run ${String(index)}`,
  desc: '',
  args: [parameter(index)]
})
const struct = (index: number): PluginStruct => ({
  id: `s${String(index)}`,
  name: `Shape${String(index)}`,
  parameters: [parameter(index)]
})
const times = <T>(count: number, make: (index: number) => T): T[] =>
  Array.from({ length: count }, (_, index) => make(index))

/**
Text of about `length` characters in the lines `line` makes
*/
const textOf = (length: number, line: (index: number) => string): string =>
  times(Math.ceil(length / line(1000).length), line).join('')

const CODE = textOf(
  200_000,
  (index) => String.raw`  $gameMessage.add("Line \"${String(index)}\" of 'many'\n"); // 夏` + '\n'
)
const LONG_NAME = 'x'.repeat(60)
const HELP = textOf(50_000, (index) => `"Help" ${String(index)}, and a little more to read\r\n`)
const TRANSLATED = 'Hilfe\n\nZeile 3'

function opened(fields: Partial<PluginDefinition> = {}): PluginDefinition {
  const plugin = { ...createEmptyPlugin(), ...fields }
  usePluginStore.getState().openPlugin(plugin)
  return plugin
}

/**
A plugin with more of everything than one answer holds
*/
const large = (): PluginDefinition => {
  const { meta } = createEmptyPlugin()
  return opened({
    meta: {
      ...meta,
      name: 'Large_Plugin',
      help: HELP,
      localizations: { de: { help: TRANSLATED } }
    },
    parameters: times(1000, parameter),
    commands: times(500, command),
    structs: times(500, struct),
    customCode: CODE
  })
}

/**
A plugin read from a file of `size` characters
*/
const imported = (size: number, fields: Partial<PluginDefinition> = {}): PluginDefinition => {
  const { meta } = createEmptyPlugin()
  const code = textOf(size, (index) => `const a${String(index)} = '${LONG_NAME}';\n`)
  return opened({
    meta: { ...meta, name: 'Read_Plugin' },
    importedFrom: 'Read_Plugin.js',
    rawSource: `/*:\n * @target MZ\n */\n${code}`,
    ...fields
  })
}

/**
The value of an answer; a refusal fails the test with its text
*/
type Answer<V> = { ok: true; value: V } | { ok: false; message: string }

function valueOf<V>(result: Answer<V>): V {
  if (!result.ok) throw new Error(result.message)
  return result.value
}

/**
Every entry of a list, read as a client does: from page to page
*/
async function walk<T>(read: (offset: number) => Promise<McpPage<T>> | McpPage<T>): Promise<T[]> {
  const items: T[] = []
  for (let offset: number | undefined = 0; offset !== undefined;) {
    const page: McpPage<T> = await read(offset)
    if (page.nextOffset === offset) throw new Error(`no entry at ${String(offset)}`)
    items.push(...page.items)
    offset = page.nextOffset
  }
  return items
}

/**
A whole text, read as a client does: from window to window
*/
async function walkLines(
  read: (fromLine: number) => Promise<McpLineWindow | undefined> | McpLineWindow | undefined
): Promise<string> {
  let text = ''
  for (let fromLine: number | undefined = 1; fromLine !== undefined;) {
    const lines: McpLineWindow | undefined = await read(fromLine)
    if (lines === undefined) throw new Error('no lines in the answer')
    if (lines.nextLine === fromLine) throw new Error(`no line at ${String(fromLine)}`)
    text += lines.text
    fromLine = lines.nextLine
  }
  return text
}

/**
The bytes a client gets of a value
*/
const sizeOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value))

/**
Every answer a test got, to measure what a client gets of it
*/
const answers: { tool: McpToolName; value: Record<string, unknown> }[] = []

function answered<V extends Record<string, unknown>>(tool: McpToolName, result: Answer<V>): V {
  const value = valueOf(result)
  answers.push({ tool, value })
  return value
}

function askPlugin(args: McpToolArgs['get_plugin']): PluginValue {
  return answered('get_plugin', getPlugin(args))
}

async function askCode(args: McpToolArgs['generate_code']): Promise<CodeValue> {
  return answered('generate_code', await generateCode(args))
}

type ListName = 'parameters' | 'commands' | 'structs'

const readList = async (tabId: string, list: ListName): Promise<{ id: string }[]> =>
  walk<{ id: string }>((offset) => askPlugin({ tabId, page: { list, offset } }).plugin[list])

type TextRequest = Omit<NonNullable<McpToolArgs['get_plugin']['text']>, 'fromLine' | 'lineCount'>

const readText = async (tabId: string, text: TextRequest): Promise<string> =>
  walkLines(
    (fromLine) => askPlugin({ tabId, text: { ...text, fromLine, lineCount: MOST_LINES } }).text
  )

const readCode = async (tabId: string): Promise<string> =>
  walkLines(async (fromLine) => {
    const value = await askCode({ tabId, window: { fromLine, lineCount: MOST_LINES } })
    return value.window
  })

async function runTool<T extends McpToolName>(
  tool: T,
  args: McpToolArgs[T]
): Promise<McpToolResult> {
  return MCP_EXECUTORS[tool](args)
}

/**
The body main sends for a message, when the window answers a call with `value`
*/
async function bodyFor(message: object, value: Record<string, unknown> = {}): Promise<unknown> {
  const { body } = await answerMessage(
    Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, ...message })),
    MCP_PROTOCOL_VERSIONS[0],
    {
      appVersion: '0.0.0-test',
      onCall: vi.fn<() => Promise<McpToolResult>>().mockResolvedValue({ ok: true, value }),
      onCancel: vi.fn<() => void>(),
      log: { info: vi.fn<(line: string) => void>(), warn: vi.fn<(line: string) => void>() }
    }
  )
  return body
}

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

describe(pageWithin, () => {
  it('holds as many entries as the budget has room for, and says where the next ones start', () => {
    expect.assertions(4)

    const items = times(100, (index) => 'x'.repeat(index))
    const page = pageWithin(items, 10, 500)
    const { nextOffset = 0 } = page

    expect(sizeOf(page)).toBeLessThanOrEqual(500)
    expect(page.items).toStrictEqual(items.slice(10, nextOffset))
    expect(page).toMatchObject({ total: 100, offset: 10 })
    // One more would not have fitted
    expect(sizeOf({ ...page, items: items.slice(10, nextOffset + 1) })).toBeGreaterThan(500)
  })

  it('ends without a next offset, at the last entry and after it', () => {
    expect.assertions(2)

    expect(pageWithin(['a', 'b'], 1, 500)).toStrictEqual({ total: 2, offset: 1, items: ['b'] })
    expect(pageWithin(['a', 'b'], 7, 500)).toStrictEqual({ total: 2, offset: 7, items: [] })
  })

  it('stays where it is before an entry that has no room', () => {
    expect(pageWithin(['a'.repeat(500)], 0, 500)).toStrictEqual({
      total: 1,
      offset: 0,
      nextOffset: 0,
      items: []
    })
  })

  it.each([
    ['three bytes', '街'],
    ['four bytes', '𠮷'],
    ['half a pair, which JSON escapes', '𠮷'.charAt(0)]
  ])('counts a character by the bytes it takes: %s', (_, character) => {
    expect.assertions(3)

    const items = times(100, (index) => character.repeat(index % 7))
    const page = pageWithin(items, 0, 500)
    const { nextOffset = 0 } = page

    expect(sizeOf(page)).toBeLessThanOrEqual(500)
    // It keeps two bytes spare: for a comma, and for a digit of `nextOffset`
    expect(sizeOf({ ...page, items: items.slice(0, nextOffset + 1) })).toBeGreaterThan(498)
    expect(page.items).toStrictEqual(items.slice(0, nextOffset))
  })
})

describe(lineWindow, () => {
  it('holds whole lines with their ends, no more than asked for', () => {
    expect.assertions(3)

    const text = 'one\r\ntwo\n\nfour'

    expect(lineWindow(text, { fromLine: 1, lineCount: 2 }, 500)).toStrictEqual({
      fromLine: 1,
      lineCount: 2,
      text: 'one\r\ntwo\n',
      nextLine: 3
    })
    expect(lineWindow(text, { fromLine: 3, lineCount: 9 }, 500)).toStrictEqual({
      fromLine: 3,
      lineCount: 2,
      text: '\nfour'
    })
    expect(lineWindow(text, { fromLine: 9, lineCount: 9 }, 500)).toStrictEqual({
      fromLine: 9,
      lineCount: 0,
      text: ''
    })
  })

  it('counts a quote as the two characters it takes in JSON', () => {
    expect.assertions(2)

    const lines = lineWindow('""""""""""\n'.repeat(100), { fromLine: 1, lineCount: 100 }, 500)

    expect(sizeOf(lines)).toBeLessThanOrEqual(500)
    expect(lines.lineCount).toBeGreaterThan(10)
  })

  it.each([
    ['three bytes', '街の人\n'],
    ['four bytes', '𠮷𠮷\r\n']
  ])('counts a character by the bytes it takes: %s', (_, line) => {
    expect.assertions(3)

    const text = line.repeat(100)
    const lines = lineWindow(text, { fromLine: 1, lineCount: 100 }, 500)
    const { lineCount } = lines

    expect(sizeOf(lines)).toBeLessThanOrEqual(500)
    expect(sizeOf({ ...lines, text: line.repeat(lineCount + 1) })).toBeGreaterThan(500)
    expect(lines.text).toBe(line.repeat(lineCount))
  })
})

describe('get_plugin', () => {
  beforeEach(prepare)

  it('gives a small plugin whole, its long texts by their size', () => {
    expect.assertions(1)

    const plugin = opened({
      parameters: [parameter(1)],
      commands: [command(1)],
      structs: [struct(1)],
      customCode: 'a\nb',
      importedFrom: 'Small.js',
      rawSource: '// 12345'
    })
    const { help, localizations, ...header } = plugin.meta

    expect({ help, localizations, value: askPlugin({ tabId: plugin.id }) }).toStrictEqual({
      help: '',
      localizations: {},
      value: {
        plugin: {
          id: plugin.id,
          meta: { ...header, help: { length: 0, lineCount: 0 }, localizations: {} },
          customCode: { length: 3, lineCount: 2 },
          rawSourceLength: 8,
          parameters: { total: 1, offset: 0, items: plugin.parameters },
          commands: { total: 1, offset: 0, items: plugin.commands },
          structs: { total: 1, offset: 0, items: plugin.structs }
        }
      }
    })
  })

  it('leaves out what a plugin does not have', () => {
    expect.assertions(4)

    const { localizations, ...meta } = createEmptyPlugin().meta
    const plugin = opened({ meta })
    const read = askPlugin({ tabId: plugin.id }).plugin

    expect(localizations).toStrictEqual({})
    expect(read.meta).not.toHaveProperty('localizations')
    expect(read).not.toHaveProperty('rawSourceLength')
    expect(read.customCode).toStrictEqual({ length: 0, lineCount: 0 })
  })

  it.each(['parameters', 'commands', 'structs'] as const)(
    'gives every one of many %s once and in order, from page to page',
    async (list) => {
      expect.assertions(3)

      const plugin = large()
      const items = await readList(plugin.id, list)
      const first = askPlugin({ tabId: plugin.id }).plugin[list]

      expect(items).toStrictEqual(plugin[list])
      // Without a page asked for, the start of each list
      expect(first.items.length).toBeGreaterThan(0)
      expect(first).toMatchObject({ total: plugin[list].length, nextOffset: first.items.length })
    }
  )

  it('leaves the lists not asked for empty, and says that they are not', () => {
    expect.assertions(2)

    const { id: tabId } = large()
    const page = askPlugin({ tabId, page: { list: 'commands', offset: 3 } }).plugin
    const text = askPlugin({ tabId, text: { field: 'help', fromLine: 1, lineCount: 1 } }).plugin
    const unasked = { offset: 0, nextOffset: 0, items: [] }

    expect([page.parameters, page.structs]).toStrictEqual([
      { total: 1000, ...unasked },
      { total: 500, ...unasked }
    ])
    expect([text.parameters, text.commands, text.structs]).toStrictEqual([
      { total: 1000, ...unasked },
      { total: 500, ...unasked },
      { total: 500, ...unasked }
    ])
  })
})

describe('get_plugin: the lines of a text', () => {
  beforeEach(prepare)

  it.each([
    ['the custom code', { field: 'customCode' }, CODE],
    ['the help', { field: 'help' }, HELP],
    ['a translated help', { field: 'help', language: 'de' }, TRANSLATED]
  ] as const)('gives %s byte for byte, from window to window', async (_, text, whole) => {
    expect.assertions(1)

    const { id } = large()

    await expect(readText(id, text)).resolves.toBe(whole)
  })

  it('gives a page and lines in one answer', () => {
    expect.assertions(3)

    const { id: tabId } = large()
    const page = { list: 'parameters', offset: 0 } as const
    const value = askPlugin({
      tabId,
      page,
      text: { field: 'customCode', fromLine: 1, lineCount: MOST_LINES }
    })

    expect(sizeOf(value)).toBeLessThanOrEqual(MCP_MAX_VALUE_BYTES)
    expect(value.plugin.parameters.items.length).toBeGreaterThan(50)
    expect(value.text?.lineCount).toBeGreaterThan(50)
  })

  it('knows no help in a language the plugin does not have, and says where they are', () => {
    expect.assertions(2)

    const { id: tabId } = large()
    const text = { field: 'help', fromLine: 1, lineCount: 1 } as const
    const refusal = {
      ok: false,
      kind: 'not-found',
      message: expect.stringMatching(/meta\.localizations/) as unknown
    }

    expect(getPlugin({ tabId, text: { ...text, language: 'fr' } })).toStrictEqual(refusal)
    expect(getPlugin({ tabId, text: { ...text, language: 'toString' } })).toStrictEqual(refusal)
  })

  it('gives no lines for a language without a help of its own', () => {
    const { meta } = createEmptyPlugin()
    const { id: tabId } = opened({ meta: { ...meta, localizations: { ja: { description: 'x' } } } })
    const { plugin, text } = askPlugin({
      tabId,
      text: { field: 'help', language: 'ja', fromLine: 1, lineCount: 1 }
    })

    expect({ localizations: plugin.meta.localizations, text }).toStrictEqual({
      localizations: { ja: { description: 'x' } },
      text: { fromLine: 1, lineCount: 0, text: '' }
    })
  })
})

const HUGE = 'x'.repeat(MCP_MAX_VALUE_BYTES)

const tooLarge = (message: RegExp): object => ({
  ok: false,
  kind: 'too-large',
  message: expect.stringMatching(message) as unknown
})

describe('get_plugin: what no answer can hold', () => {
  beforeEach(prepare)

  it('names a parameter that is too large, and how to go on after it', () => {
    expect.assertions(3)

    const { id: tabId } = opened({
      parameters: [parameter(0), parameter(1, { desc: HUGE }), parameter(2)]
    })
    const page = (offset: number): ReturnType<typeof getPlugin> =>
      getPlugin({ tabId, page: { list: 'parameters', offset } })

    expect(valueOf(page(0)).plugin.parameters).toMatchObject({
      items: [{ id: 'p0' }],
      nextOffset: 1
    })
    expect(page(1)).toStrictEqual(
      tooLarge(/p1.*offset 2.*in the text of generate_code, or ask the user/)
    )
    expect(valueOf(page(2)).plugin.parameters).toMatchObject({ items: [{ id: 'p2' }] })
  })

  it('names a line that is too long, and how to go on after it', () => {
    expect.assertions(3)

    const { id: tabId } = opened({ customCode: `a\n${HUGE}\nb` })
    const text = (fromLine: number): ReturnType<typeof getPlugin> =>
      getPlugin({ tabId, text: { field: 'customCode', fromLine, lineCount: 9 } })

    expect(valueOf(text(1)).text).toMatchObject({ text: 'a\n', nextLine: 2 })
    expect(text(2)).toStrictEqual(tooLarge(/Line 2 .*fromLine 3.*Ask the user/))
    expect(valueOf(text(3)).text).toMatchObject({ text: 'b' })
  })

  it('counts a long line by its bytes, and gives the longest one that fits', () => {
    expect.assertions(3)

    const third = Math.floor(MCP_MAX_VALUE_BYTES / 3)
    const long = '街'.repeat(third)
    const fitting = '街'.repeat(third - 500)
    const { id: tabId } = opened({ customCode: `${long}\n${fitting}` })
    const text = (fromLine: number): ReturnType<typeof getPlugin> =>
      getPlugin({ tabId, text: { field: 'customCode', fromLine, lineCount: 1 } })

    const second = valueOf(text(2))

    expect(text(1)).toStrictEqual(tooLarge(/Line 1 .*fromLine 2.*Ask the user/))
    expect(second.text).toStrictEqual({ fromLine: 2, lineCount: 1, text: fitting })
    expect(sizeOf(second)).toBeLessThanOrEqual(MCP_MAX_VALUE_BYTES)
  })

  it('asks for two calls when a page and lines do not fit together', () => {
    expect.assertions(2)

    const half = 'x'.repeat(MCP_MAX_VALUE_BYTES * 0.6)
    const { id: tabId } = opened({ parameters: [parameter(0, { desc: half })], customCode: half })
    const page = { list: 'parameters', offset: 0 } as const
    const text = { field: 'customCode', fromLine: 1, lineCount: 1 } as const

    expect(getPlugin({ tabId, page, text })).toStrictEqual(tooLarge(/page and text in two calls/))
    expect([getPlugin({ tabId, page }).ok, getPlugin({ tabId, text }).ok]).toStrictEqual([
      true,
      true
    ])
  })

  it('says so when the header alone is too large', () => {
    const { meta } = createEmptyPlugin()
    const { id: tabId } = opened({ meta: { ...meta, description: HUGE } })

    expect(getPlugin({ tabId })).toStrictEqual(tooLarge(/header.*Ask the user/))
  })
})

/**
The description the published schema gives setCustomCode
*/
const codeNote = (): string => {
  const { operations } = MCP_TOOL_DESCRIPTORS.edit_plugin.inputSchema.properties
  const forms = operations.items?.oneOf ?? []
  return (
    forms.find(({ properties }) => properties?.['op']?.const === 'setCustomCode')?.description ?? ''
  )
}

// Each text that says where custom code runs
const CODE_PLACES: [title: string, told: () => string][] = [
  ['the note of setCustomCode', codeNote],
  ['the instructions of the server', () => MCP_INSTRUCTIONS]
]

/**
The constants the studio declares before the custom code of a plugin with these parameters
*/
async function declaredBefore(parameters: PluginParameter[]): Promise<string[]> {
  const { id: tabId } = opened({ parameters, customCode: '// mine' })
  const code = await readCode(tabId)
  return code
    .slice(0, code.indexOf('// mine'))
    .matchAll(/^ {4}const (\w+) = /gm)
    .map(([, name = '']) => name)
    .toArray()
}

describe('generate_code: what comes before the custom code', () => {
  beforeEach(prepare)

  it.each(CODE_PLACES)('is declared there as %s say, and need not be again', async (_, told) => {
    expect.assertions(3)

    const { id: tabId } = opened({
      parameters: [parameter(0, { name: 'move-speed' })],
      customCode: '// mine'
    })
    const names = told()
      .matchAll(/\bconst (\w+)/g)
      .map(([, name]) => name)
      .toArray()
    const code = await readCode(tabId)
    const before = code.slice(0, code.indexOf('// mine'))

    expect(names).toStrictEqual(['PLUGIN_NAME', 'params', 'moveSpeed'])
    expect(names.filter((name) => !before.includes(`    const ${String(name)} = `))).toStrictEqual(
      []
    )
    expect(before).toContain('(() => {')
  })

  it.each(CODE_PLACES)(
    'is less without parameters or with dividers only, as %s say',
    async (_, told) => {
      expect.assertions(3)

      const dividers = ['--- Speed ---', '=== Look ==='].map((name, index) =>
        parameter(index, { name })
      )

      await expect(declaredBefore([])).resolves.toStrictEqual(['PLUGIN_NAME'])
      await expect(declaredBefore(dividers)).resolves.toStrictEqual(['PLUGIN_NAME', 'params'])
      expect(told()).toMatch(
        /after const PLUGIN_NAME and, if the plugin has parameters, const params and a constant for each .*but dividers, whose name has --- or ===\./
      )
    }
  )
})

describe('generate_code', () => {
  beforeEach(prepare)

  it('gives the file a save writes byte for byte, with its size and hash', async () => {
    expect.assertions(3)

    const plugin = opened({
      parameters: [parameter(1)],
      customCode: CODE.slice(0, CODE.indexOf('\n', 100_000))
    })
    const code = generatePlugin(plugin)
    const { window: none, ...summary } = await askCode({ tabId: plugin.id })

    expect(none).toBeUndefined()
    expect(summary).toStrictEqual({
      length: code.length,
      lineCount: code.split('\n').length - (code.endsWith('\n') ? 1 : 0),
      sha256: sha256(code),
      needsConfirmation: false
    })

    await expect(readCode(plugin.id)).resolves.toBe(code)
  })

  it('gives a thousand short lines in one answer', async () => {
    expect.assertions(3)

    const { properties } = MCP_TOOL_DESCRIPTORS.generate_code.inputSchema
    const customCode = times(1000, (index) => `const step${String(index)} = ${String(index)}`)
    const { id: tabId } = opened({ customCode: customCode.join('\n') })
    const { lineCount, window } = await askCode({
      tabId,
      window: { fromLine: 1, lineCount: MOST_LINES }
    })

    expect(properties.window.properties?.['lineCount']?.maximum).toBe(MOST_LINES)
    expect(window).not.toHaveProperty('nextLine')
    expect(window?.lineCount).toBe(lineCount)
  })

  it('gives the text of a file read in raw mode as it is', async () => {
    expect.assertions(3)

    const { id: tabId, rawSource = '' } = imported(150_000)

    expect(rawSource.length).toBeGreaterThan(MCP_MAX_VALUE_BYTES * 2)
    await expect(readCode(tabId)).resolves.toBe(rawSource)
    await expect(askCode({ tabId })).resolves.toMatchObject({
      sha256: sha256(rawSource),
      needsConfirmation: false
    })
  })

  it('says that a save needs the user while raw mode is off and none was confirmed', async () => {
    expect.assertions(2)

    const { id: tabId } = imported(100)
    useUIStore.setState({ rawModeByPluginId: { [tabId]: false } })

    await expect(askCode({ tabId })).resolves.toMatchObject({ needsConfirmation: true })

    useUIStore.getState().confirmStructuralSave(tabId)

    await expect(askCode({ tabId })).resolves.toMatchObject({ needsConfirmation: false })
  })

  it('tells why the game cannot run the code', async () => {
    expect.assertions(3)

    const broken = opened({ customCode: 'const = 1;' })
    const later = opened({ customCode: 'const last = [1].at?.(-1);\nclass A { static { last; } }' })
    const fine = await askCode({ tabId: opened().id })
    const { parseError, engineResidual } = await askCode({ tabId: broken.id })

    expect({ parseError, engineResidual }).toStrictEqual({
      parseError: expect.stringMatching(/Unexpected token/) as unknown,
      engineResidual: undefined
    })
    expect(fine).not.toHaveProperty('parseError')

    const { engineResidual: lacking } = await askCode({ tabId: later.id })

    expect(lacking?.length).toBeGreaterThan(0)
  })

  it('names a line that is too long', async () => {
    expect.assertions(1)

    const { id: tabId } = opened({ customCode: `// ${HUGE}` })
    const { lineCount } = await askCode({ tabId })
    const refusals = await Promise.all(
      times(lineCount, async (index) =>
        generateCode({ tabId, window: { fromLine: index + 1, lineCount: 1 } })
      )
    )

    expect(refusals.filter(({ ok }) => !ok)).toStrictEqual([
      tooLarge(/^Line \d.*fromLine \d.*Ask the user/)
    ])
  })
})

const NO_MAIN_BLOCK = 'var a = 1;\n'

describe('generate_code: a plugin raw mode cannot save', () => {
  beforeEach(prepare)

  it.each([
    ['source-missing', { rawSource: '' }, {}],
    ['header-without-main-block', { rawSource: NO_MAIN_BLOCK }, { meta: 'changed' }],
    ['duplicate-struct', {}, { structs: [struct(1), { ...struct(2), name: 'Shape1' }] }],
    ['unparsable-source', { rawSource: '/*:\n */\nvar = ;\n' }, { parameters: [parameter(1)] }]
  ] as const)('is refused as %s, with the reason and a next step', async (kind, read, edit) => {
    expect.assertions(1)

    const { id: tabId } = imported(100, read)
    const store = usePluginStore.getState()
    const { plugin } = store
    store.setPlugin(
      'meta' in edit
        ? { ...plugin, meta: { ...plugin.meta, description: edit.meta } }
        : {
            ...plugin,
            ...('structs' in edit && { structs: [...edit.structs] }),
            ...('parameters' in edit && { parameters: [...edit.parameters] })
          },
      true
    )

    await expect(generateCode({ tabId })).resolves.toStrictEqual({
      ok: false,
      kind,
      message: expect.stringMatching(/Read_Plugin\.js.*call generate_code again/) as unknown
    })
  })
})

describe('validate_plugin', () => {
  beforeEach(prepare)

  it('gives the errors and warnings of the studio', () => {
    const { id: tabId } = opened({
      parameters: [parameter(1, { name: '' }), parameter(2, { name: 'a b' })]
    })

    expect(valueOf(validateOpenPlugin({ tabId }))).toStrictEqual({
      errors: ['Parameter name cannot be empty'],
      warnings: ['Parameter "a b" is not a valid JS identifier (will still work in MZ)']
    })
  })

  it('says how many it leaves out when there are more than an answer holds', () => {
    expect.assertions(4)

    // Each name twice, and each no identifier
    const parameters = times(2000, (index) =>
      parameter(index, { name: `a ${LONG_NAME}${String(index % 1000)}` })
    )
    const { id: tabId } = opened({ parameters })
    const {
      errors,
      warnings,
      errorsLeftOut = 0,
      warningsLeftOut = 0
    } = valueOf(validateOpenPlugin({ tabId }))

    expect(errors.length).toBeGreaterThan(MCP_MAX_VALUE_BYTES / 100)
    expect(errorsLeftOut).toBeGreaterThan(0)
    expect(errors.length + errorsLeftOut).toBe(1000)
    expect(warnings.length + warningsLeftOut).toBe(2000)
  })
})

describe('get_studio_state', () => {
  beforeEach(prepare)

  it('says how many plugins it leaves out when more are open than an answer holds', () => {
    expect.assertions(3)

    const { meta } = createEmptyPlugin()
    usePluginStore.setState({
      openPlugins: times(1000, (index) => ({
        ...createEmptyPlugin(),
        meta: { ...meta, name: `Plugin_${String(index)}` }
      }))
    })
    const value = valueOf(getStudioState())

    expect(value.tabs.length).toBeGreaterThan(100)
    expect(value.tabs.length + (value.tabsLeftOut ?? 0)).toBe(1000)
    expect(sizeOf(value)).toBeLessThanOrEqual(MCP_MAX_VALUE_BYTES)
  })
})

const KINDS = [
  'switches',
  'variables',
  'actors',
  'items',
  'maps',
  'skills',
  'weapons',
  'armors',
  'enemies',
  'states',
  'animations',
  'tilesets',
  'commonEvents',
  'classes',
  'troops'
] as const

describe('get_project_data', () => {
  beforeEach(prepare)

  it('publishes every list of a project', () => {
    const { properties } = MCP_TOOL_DESCRIPTORS.get_project_data.inputSchema

    expect(properties.kind.enum).toStrictEqual([...KINDS])
  })

  it.each(KINDS)('gives the ids and names of the %s, and nothing else of them', (kind) => {
    const entries = [{ id: 1, name: 'One', note: 'a note', parentId: 0 }]
    useProjectStore.setState({ project: { ...sampleProject(), [kind]: entries } })

    expect(valueOf(getProjectData({ kind }))).toStrictEqual({
      kind,
      entries: { total: 1, offset: 0, items: [{ id: 1, name: 'One' }] }
    })
  })

  it('gives a long list from page to page', async () => {
    expect.assertions(1)

    const switches = times(5000, (index) => ({ id: index + 1, name: `Switch "${String(index)}"` }))
    useProjectStore.setState({ project: { ...sampleProject(), switches } })

    await expect(
      walk((offset) => valueOf(getProjectData({ kind: 'switches', offset })).entries)
    ).resolves.toStrictEqual(switches)
  })

  it('names an entry that is too large, and asks for a project when none is open', () => {
    expect.assertions(2)

    expect(getProjectData({ kind: 'actors' })).toStrictEqual({
      ok: false,
      kind: 'no-project',
      message: expect.stringMatching(/Ask the user to open .*get_project_data again/) as unknown
    })

    const switches = [{ id: 7, name: HUGE }]
    useProjectStore.setState({ project: { ...sampleProject(), switches } })

    expect(getProjectData({ kind: 'switches' })).toStrictEqual(
      tooLarge(/7.*offset 1\. Ask the user/)
    )
  })
})

const switchesFound = (search: string, offset = 0): McpPage<{ id: number; name: string }> =>
  valueOf(getProjectData({ kind: 'switches', search, offset })).entries

describe('get_project_data with a text to search for', () => {
  beforeEach(prepare)

  it('gives only the entries whose name has the text searched for, in any case', () => {
    expect.assertions(2)

    const switches = times(2000, (index) => ({ id: index + 1, name: `Door ${String(index)}` }))
    const named = { id: 2001, name: '街のÉcole DOOR 1999b' }
    useProjectStore.setState({ project: { ...sampleProject(), switches: [...switches, named] } })

    expect(switchesFound('door 1999')).toStrictEqual({
      total: 2,
      offset: 0,
      items: [{ id: 2000, name: 'Door 1999' }, named]
    })
    expect(switchesFound('街のéCOLE')).toStrictEqual({ total: 1, offset: 0, items: [named] })
  })

  it('takes the text searched for as it is, not as a pattern, and an empty one as none', () => {
    expect.assertions(2)

    const switches = [
      { id: 1, name: 'a.b' },
      { id: 2, name: 'axb' }
    ]
    useProjectStore.setState({ project: { ...sampleProject(), switches } })

    expect(switchesFound('A.B').items).toStrictEqual([switches[0]])
    expect(switchesFound('').items).toStrictEqual(switches)
  })

  it('gives many matches from page to page, counted among themselves', async () => {
    expect.assertions(2)

    const switches = times(6000, (index) => ({
      id: index + 1,
      name: `${index % 2 === 0 ? 'Door' : 'Gate'} ${String(index)}`
    }))
    useProjectStore.setState({ project: { ...sampleProject(), switches } })
    const first = switchesFound('gate')

    expect(first).toMatchObject({ total: 3000, nextOffset: first.items.length })
    await expect(walk((offset) => switchesFound('gate', offset))).resolves.toStrictEqual(
      switches.filter(({ name }) => name.startsWith('Gate'))
    )
  })

  it('says that no name has the text, and not that the list is empty', () => {
    expect.assertions(2)

    const switches = [{ id: 1, name: 'Door' }]
    useProjectStore.setState({ project: { ...sampleProject(), switches } })
    const none = { total: 0, offset: 0, items: [] }

    expect(valueOf(getProjectData({ kind: 'switches', search: 'gate' }))).toStrictEqual({
      kind: 'switches',
      entries: none,
      searched: 1
    })
    expect(valueOf(getProjectData({ kind: 'actors', search: 'gate' }))).toStrictEqual({
      kind: 'actors',
      entries: none,
      searched: 0
    })
  })
})

describe('list_project_plugins', () => {
  beforeEach(prepare)

  it('gives the files of the open project, from page to page', async () => {
    expect.assertions(2)

    const files = times(5000, (index) => `Plugin_${String(index)}.js`)
    vi.mocked(globalThis.api.plugin.list).mockResolvedValue(files)
    useProjectStore.setState({ project: sampleProject() })

    await expect(
      walk(async (offset) => valueOf(await listProjectPlugins({ offset })).files)
    ).resolves.toStrictEqual(files)
    expect(globalThis.api.plugin.list).toHaveBeenCalledWith('/project')
  })

  it('asks for a project when none is open', async () => {
    expect.assertions(2)

    await expect(listProjectPlugins({})).resolves.toStrictEqual({
      ok: false,
      kind: 'no-project',
      message: expect.stringMatching(/Ask the user to open .*list_project_plugins again/) as unknown
    })
    expect(globalThis.api.plugin.list).not.toHaveBeenCalled()
  })

  it('gives the reason when main cannot list them', async () => {
    expect.assertions(1)

    vi.mocked(globalThis.api.plugin.list).mockRejectedValue(new Error('no luck'))
    useProjectStore.setState({ project: sampleProject() })

    await expect(listProjectPlugins({})).resolves.toStrictEqual({
      ok: false,
      kind: 'failed',
      message: expect.stringMatching(/no luck\. .*list_project_plugins again/) as unknown
    })
  })
})

describe('a tab that is not open', () => {
  beforeEach(prepare)

  it.each(['get_plugin', 'generate_code', 'validate_plugin'] as const)(
    'is refused by %s, which says where the open ones are',
    async (tool) => {
      expect.assertions(1)

      const closed = opened()
      usePluginStore.getState().closePlugin(closed.id)

      await expect(runTool(tool, { tabId: closed.id })).resolves.toStrictEqual({
        ok: false,
        kind: 'no-such-tab',
        message: expect.stringMatching(/get_studio_state/) as unknown
      })
    }
  )
})

/**
Most bytes the answer to a client may have. It holds a value twice, once as an object and once
as text, where escaping it a second time at most doubles it.
*/
const MOST_RESPONSE_BYTES = 3 * MCP_MAX_VALUE_BYTES + 4096

const JAPANESE = textOf(
  60_000,
  (index) => `$gameMessage.add('街の人${String(index)}は𠮷野家の前に立っている') // 夏\n`
)

describe('an answer in Japanese', () => {
  beforeEach(prepare)

  it('stays under the limit in bytes, and its pages are the whole of it', async () => {
    expect.assertions(3)

    answers.length = 0
    const { meta } = createEmptyPlugin()
    const parameters = times(1000, (index) => parameter(index, { desc: '移動の速さ𠮷'.repeat(5) }))
    const plugin = opened({
      meta: { ...meta, help: JAPANESE },
      parameters,
      customCode: JAPANESE
    })
    const { id: tabId } = plugin
    const switches = times(5000, (index) => ({ id: index + 1, name: `扉${String(index)}が開いた` }))
    useProjectStore.setState({ project: { ...sampleProject(), switches } })

    const read = {
      parameters: await readList(tabId, 'parameters'),
      help: await readText(tabId, { field: 'help' }),
      code: await readCode(tabId),
      switches: await walk((offset) => {
        const { entries } = answered(
          'get_project_data',
          getProjectData({ kind: 'switches', offset })
        )
        return entries
      })
    }

    expect(read).toStrictEqual({
      parameters,
      help: JAPANESE,
      code: generatePlugin(plugin),
      switches
    })

    const sizes = answers.map(({ value }) => sizeOf(value))
    const largest = Math.max(...sizes)
    process.stdout.write(
      `calls ${String(sizes.length)}, largest value ${String(largest)} bytes of UTF-8\n`
    )

    expect(largest).toBeGreaterThan(MCP_MAX_VALUE_BYTES * 0.9)
    expect(largest).toBeLessThanOrEqual(MCP_MAX_VALUE_BYTES)
  })
})

describe('the size of an answer', () => {
  beforeEach(prepare)

  it('stays under its limit for every part of a very large plugin and project', async () => {
    expect.assertions(5)

    answers.length = 0
    const quotes = `${'"'.repeat(150)}\n`.repeat(600)
    const plugins = [large(), imported(100_000), opened({ customCode: `/*\n${quotes}*/` })]
    for (const { id: tabId } of plugins) {
      askPlugin({ tabId })
      for (const list of ['parameters', 'commands', 'structs'] as const) await readList(tabId, list)
      for (const field of ['customCode', 'help'] as const) await readText(tabId, { field })
      await askCode({ tabId, window: { fromLine: 1, lineCount: MOST_LINES } })
      answered('validate_plugin', validateOpenPlugin({ tabId }))
    }
    const names = times(5000, (index) => `Plugin_${String(index)}.js`)
    vi.mocked(globalThis.api.plugin.list).mockResolvedValue(names)
    const switches = names.map((name, index) => ({ id: index, name }))
    useProjectStore.setState({ project: { ...sampleProject(), switches } })
    answered('get_studio_state', getStudioState())
    answered('get_project_data', getProjectData({ kind: 'switches' }))
    answered('list_project_plugins', await listProjectPlugins({}))

    const largest = { value: 0, response: 0 }
    for (const { tool, value } of answers) {
      const params = { name: tool, arguments: SAMPLE_ARGUMENTS[tool] }
      const body = await bodyFor({ method: 'tools/call', params }, value)
      largest.value = Math.max(largest.value, sizeOf(value))
      largest.response = Math.max(largest.response, sizeOf(body))
    }
    const published = sizeOf(await bodyFor({ method: 'tools/list' }))
    process.stdout.write(
      `calls ${String(answers.length)}\nlargest value ${String(largest.value)} bytes\nlargest response ${String(largest.response)} bytes\ntools/list ${String(published)} bytes\n`
    )

    expect(new Set(answers.map(({ tool }) => tool)).size).toBe(6)
    // The parts are as large as they may be, not merely small
    expect(largest.value).toBeGreaterThan(MCP_MAX_VALUE_BYTES * 0.9)
    expect(largest.value).toBeLessThanOrEqual(MCP_MAX_VALUE_BYTES)
    expect(largest.response).toBeLessThanOrEqual(MOST_RESPONSE_BYTES)
    expect(published).toBeLessThanOrEqual(MCP_MAX_VALUE_BYTES)
  })
})
