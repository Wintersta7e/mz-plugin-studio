// edit_plugin of the MCP server: a client's list of operations is one step the user can undo, in the
// tab it names and no other; a list with one operation that cannot be made changes nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { editPlugin } from '../../src/renderer/src/lib/mcp/edit-tools'
import { generateCommandSkeleton, generatePlugin } from '../../src/renderer/src/lib/generator'
import { outputOfTab } from '../../src/renderer/src/lib/raw-mode'
import {
  commitPending,
  startHistoryRecording,
  useHistoryStore
} from '../../src/renderer/src/stores/history-store'
import { usePluginStore, useUIStore } from '../../src/renderer/src/stores'
import {
  MCP_MAX_VALUE_BYTES,
  MCP_TOOL_DESCRIPTORS,
  type McpEditName,
  type McpEditOperation,
  type McpToolResult
} from '../../src/shared/mcp-tools'
import {
  createEmptyPlugin,
  type PluginDefinition,
  type PluginParameter
} from '../../src/shared/types/plugin'
import { resetStores } from './support/reset-stores'

const SPEED: Omit<PluginParameter, 'id'> = {
  name: 'speed',
  text: 'Speed',
  desc: '',
  type: 'number',
  default: 1
}
const RUN = { id: 'c1', name: 'run', text: 'Run', desc: '', args: [{ ...SPEED, id: 'a1' }] }

/**
A plugin with one of each item
*/
function pluginNamed(id: string, fields: Partial<PluginDefinition> = {}): PluginDefinition {
  const plugin = createEmptyPlugin()
  return {
    ...plugin,
    id,
    meta: { ...plugin.meta, name: id },
    parameters: [{ ...SPEED, id: 'p1', min: 0, structType: 'Pace', rawType: 'Number' }],
    commands: [RUN],
    structs: [{ id: 's1', name: 'Pace', parameters: [{ ...SPEED, id: 'f1' }] }],
    customCode: generateCommandSkeleton(RUN),
    ...fields
  }
}

// Stops the undo recorder a test started
const recording: { stop?: () => void } = {}

/**
Tab `shown`, with an edit of the user not recorded yet, and tab `behind` it
*/
function openTwo(behind: Partial<PluginDefinition> = {}): PluginDefinition {
  recording.stop = startHistoryRecording(usePluginStore)
  const store = usePluginStore.getState()
  const plugin = pluginNamed('behind', behind)
  store.openPlugin(plugin, { base: { path: '/project/behind.js', sha256: 'b1' } })
  store.openPlugin(pluginNamed('shown'))
  store.updateMeta({ description: 'typed' })
  return plugin
}

function prepare(): void {
  vi.useFakeTimers()
  resetStores()
}

function finish(): void {
  recording.stop?.()
  delete recording.stop
  vi.useRealTimers()
}

const behind = (): PluginDefinition | undefined =>
  usePluginStore.getState().openPlugins.find((p) => p.id === 'behind')

const past = (id: string): unknown[] => useHistoryStore.getState().stacks[id]?.past ?? []

const edit = async (operations: McpEditOperation[], tabId = 'behind'): Promise<McpToolResult> =>
  editPlugin({ tabId, operations })

/**
Takes one step of the history of the tab shown, as the app's undo and redo do
*/
function step(direction: 'undo' | 'redo'): PluginDefinition {
  const store = usePluginStore.getState()
  const found = useHistoryStore.getState()[direction](store.plugin)
  if (found === null) throw new Error(`nothing to ${direction}`)
  store.setPlugin({ ...found }, true)
  return usePluginStore.getState().plugin
}

/**
Everything an edit could change
*/
const everything = (): unknown[] => [
  usePluginStore.getState(),
  useHistoryStore.getState(),
  useUIStore.getState()
]

describe('edit_plugin', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('makes five operations behind the tab shown one step to undo and to redo', async () => {
    expect.assertions(5)

    const before = openTwo()
    const result = await edit([
      { op: 'updateMeta', changes: { author: 'Client' } },
      { op: 'addParameter', parameter: { ...SPEED, id: 'mine' } },
      { op: 'updateParameter', parameterId: 'mine', changes: { max: 9 } },
      { op: 'addStruct', struct: { name: 'Other', parameters: [] } },
      { op: 'setCustomCode', code: '// new' }
    ])
    const after = behind()

    expect(result).toStrictEqual({
      ok: true,
      value: { applied: 5, createdIds: ['mine', after?.structs[1]?.id] }
    })
    expect(after).toMatchObject({
      meta: { author: 'Client' },
      parameters: [{ id: 'p1' }, { ...SPEED, id: 'mine', max: 9 }],
      structs: [{ id: 's1' }, { name: 'Other' }],
      customCode: '// new'
    })
    expect(past('behind')).toHaveLength(2)

    usePluginStore.getState().setActivePlugin('behind')

    expect(step('undo')).toStrictEqual(before)
    expect(step('redo')).toStrictEqual(after)
  })

  it('leaves the tab shown, its undo steps and its edit not recorded yet alone', async () => {
    expect.assertions(4)

    openTwo()
    const { plugin, activePluginId } = usePluginStore.getState()
    const steps = past('shown')
    await edit([{ op: 'removeParameter', parameterId: 'p1' }])

    expect(usePluginStore.getState()).toMatchObject({ activePluginId, isDirty: true })
    expect(usePluginStore.getState().plugin).toBe(plugin)
    expect(past('shown')).toBe(steps)

    commitPending('shown')

    expect(past('shown')).toHaveLength(2)
  })

  it('in the tab shown keeps an edit not recorded yet as a step of its own', async () => {
    expect.assertions(3)

    openTwo()
    await edit([{ op: 'updateMeta', changes: { description: 'listed' } }], 'shown')

    expect(usePluginStore.getState().plugin.meta.description).toBe('listed')
    expect(step('undo').meta.description).toBe('typed')
    expect(step('undo').meta.description).toBe('')
  })
})

describe('what an operation of edit_plugin changes', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('renames a command where the custom code registers it, in the same step', async () => {
    expect.assertions(3)

    const before = openTwo()
    await edit([
      { op: 'updateCommand', commandId: 'c1', changes: { name: 'walk' } },
      { op: 'updateCommand', commandId: 'c1', changes: { text: 'Walk' } }
    ])

    expect(behind()).toMatchObject({
      commands: [{ ...RUN, name: 'walk', text: 'Walk' }],
      customCode: generateCommandSkeleton({ ...RUN, name: 'walk' })
    })
    expect(past('behind')).toHaveLength(2)

    usePluginStore.getState().setActivePlugin('behind')

    expect(step('undo')).toStrictEqual(before)
  })

  it('renames a command that no code registers in the header only', async () => {
    expect.assertions(1)

    openTwo({ customCode: '// nothing yet' })
    await edit([{ op: 'updateCommand', commandId: 'c1', changes: { name: 'walk' } }])

    expect(behind()).toMatchObject({
      commands: [{ name: 'walk' }],
      customCode: '// nothing yet'
    })
  })

  it('takes away the fields to clear, and with a type its text from the file', async () => {
    expect.assertions(3)

    openTwo()
    await edit([
      { op: 'updateParameter', parameterId: 'p1', changes: { desc: 'x', clear: ['min', 'max'] } },
      { op: 'updateMeta', changes: { clear: ['orderAfter', 'requiredAssets'] } }
    ])

    expect(behind()?.parameters).toStrictEqual([
      { ...SPEED, id: 'p1', desc: 'x', structType: 'Pace', rawType: 'Number' }
    ])
    expect(Object.keys(behind()?.meta ?? {})).not.toContain('orderAfter')

    await edit([{ op: 'updateParameter', parameterId: 'p1', changes: { clear: ['structType'] } }])

    expect(behind()?.parameters).toStrictEqual([
      { ...SPEED, id: 'p1', desc: 'x', rawType: undefined }
    ])
  })

  it('gives an id to each argument and field that has none, also in a list that replaces one', async () => {
    expect.assertions(3)

    openTwo()
    const unnamed = [SPEED, SPEED]
    await edit([
      { op: 'addCommand', command: { name: 'go', text: 'Go', desc: '', args: unnamed } },
      { op: 'updateCommand', commandId: 'c1', changes: { args: unnamed } },
      { op: 'updateStruct', structId: 's1', changes: { parameters: unnamed } }
    ])
    const { commands = [], structs = [] } = behind() ?? {}
    const lists = [commands[0]?.args, commands[1]?.args, structs[0]?.parameters]
    const ids = lists.flatMap((list) => list?.map(({ id }) => id))

    expect(lists.map((list) => list?.length)).toStrictEqual([2, 2, 2])
    expect(ids.filter((id) => typeof id !== 'string' || id === '')).toStrictEqual([])
    expect(new Set(ids).size).toBe(6)
  })
})

/**
Code of `count` lines, each unlike the others
*/
const linesOfCode = (count: number): string =>
  Array.from(
    { length: count },
    (_, index) => `const step${String(index)} = $gameMap.width() + ${String(index)}`
  ).join('\n')

/**
A piece of code to replace: the code, the text looked for, the new text, and the code after it
*/
const REPLACED: [title: string, code: string, oldText: string, newText: string, after: string][] = [
  ['a piece of one line', 'let a = 1\nlet b = 2', 'b = 2', 'b = 3', 'let a = 1\nlet b = 3'],
  ['all of the code', 'let a = 1', 'let a = 1', 'let b = 2', 'let b = 2'],
  ['nothing in its place', 'one()\ntwo()\n', 'two()\n', '', 'one()\n'],
  [
    'new text that a pattern would read as its own signs',
    "s.replace(/x/, 'y')",
    "'y'",
    "'$&$1$$$`'",
    "s.replace(/x/, '$&$1$$$`')"
  ],
  ['old text that would be a pattern', 'a.b(c)\naxb(c)', 'a.b(c)', 'd', 'd\naxb(c)'],
  ['text that repeats itself but is there once', 'x = aa\r\n}', 'aa', 'b', 'x = b\r\n}'],
  [
    'Japanese text',
    "// 街の人\nsay('こんにちは𠮷')",
    'こんにちは𠮷',
    'さようなら',
    "// 街の人\nsay('さようなら')"
  ],
  [
    'lines given with LF where the code has CRLF',
    'one()\r\ntwo()\r\nthree()\r\n',
    'one()\ntwo()\n',
    'two()\none()\n',
    'two()\r\none()\r\nthree()\r\n'
  ],
  [
    'lines given with CRLF where the code has LF',
    'one()\ntwo()\nthree()\n',
    'two()\r\nthree()',
    'three()\r\ntwo()',
    'one()\nthree()\ntwo()\n'
  ],
  [
    'one line by two where the code has CRLF',
    'one()\r\ntwo()',
    'two()',
    'two()\nthree()',
    'one()\r\ntwo()\r\nthree()'
  ],
  [
    'the LF lines of code that has both line ends',
    'one()\r\ntwo()\r\n\nthree()\nfour()\n',
    'three()\nfour()',
    'four()\nthree()',
    'one()\r\ntwo()\r\n\nfour()\nthree()\n'
  ],
  [
    'the CRLF lines of code that has both line ends',
    'one()\ntwo()\r\nthree()\r\n',
    'two()\nthree()',
    'three()\ntwo()',
    'one()\nthree()\r\ntwo()\r\n'
  ]
]

describe('edit_plugin with a piece of the custom code to replace', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('changes one line of a long code with a short call, as one step to undo', async () => {
    expect.assertions(5)

    const code = linesOfCode(1000)
    const before = openTwo({ customCode: code })
    const operation: McpEditOperation = {
      op: 'replaceCode',
      oldText: 'const step500 = $gameMap.width()',
      newText: 'const step500 = $gameMap.height()'
    }
    const whole: McpEditOperation = { op: 'setCustomCode', code }
    const sizes = [whole, operation].map((one) => JSON.stringify(one).length)
    process.stdout.write(`characters to change one line: ${sizes.join(' before, ')} now\n`)

    await expect(edit([operation])).resolves.toStrictEqual({
      ok: true,
      value: { applied: 1, createdIds: [] }
    })
    expect(sizes[1]).toBeLessThan(500)
    expect(behind()?.customCode?.split('\n')).toStrictEqual(
      code.split('\n').with(500, 'const step500 = $gameMap.height() + 500')
    )
    expect(past('behind')).toHaveLength(2)

    usePluginStore.getState().setActivePlugin('behind')

    expect(step('undo')).toStrictEqual(before)
  })

  it.each(REPLACED)('replaces %s', async (_, customCode, oldText, newText, after) => {
    expect.assertions(2)

    openTwo({ customCode })

    await expect(edit([{ op: 'replaceCode', oldText, newText }])).resolves.toMatchObject({
      ok: true
    })
    expect(behind()?.customCode).toBe(after)
  })

  it('looks for each piece in the code as the operations before it left it', async () => {
    expect.assertions(3)

    openTwo({ customCode: 'one()' })
    const operations: McpEditOperation[] = [
      { op: 'replaceCode', oldText: 'one()', newText: 'two()\nthree()' },
      { op: 'replaceCode', oldText: 'three()', newText: 'four()' }
    ]

    await expect(edit(operations)).resolves.toMatchObject({ ok: true, value: { applied: 2 } })
    expect(behind()?.customCode).toBe('two()\nfour()')
    expect(past('behind')).toHaveLength(2)
  })

  it('leaves no step to undo and no unsaved mark when the new text is the old one', async () => {
    expect.assertions(2)

    openTwo({ customCode: 'one()\r\ntwo()' })
    const before = everything()
    const same = 'one()\ntwo()'

    await expect(
      edit([{ op: 'replaceCode', oldText: same, newText: same }])
    ).resolves.toMatchObject({ ok: true })
    expect(everything().map((state, index) => state === before[index])).toStrictEqual([
      true,
      true,
      true
    ])
  })

  it('changes nothing when the second piece is not there after the first is replaced', async () => {
    expect.assertions(2)

    openTwo({ customCode: 'one()' })
    const before = everything()
    const operation: McpEditOperation = { op: 'replaceCode', oldText: 'one()', newText: 'two()' }

    const result = await edit([operation, operation])

    expect(result.ok ? '' : `${result.kind}: ${result.message}`).toMatch(
      /^not-found: Operation 1 \(replaceCode\)/
    )
    expect(everything().map((state, index) => state === before[index])).toStrictEqual([
      true,
      true,
      true
    ])
  })
})

describe('the answer of edit_plugin', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('to a list that changes nothing leaves no step to undo and no unsaved mark', async () => {
    expect.assertions(2)

    openTwo()
    const before = everything()

    await expect(edit([{ op: 'updateMeta', changes: { name: 'behind' } }])).resolves.toStrictEqual({
      ok: true,
      value: { applied: 1, createdIds: [] }
    })
    expect(everything().map((state, index) => state === before[index])).toStrictEqual([
      true,
      true,
      true
    ])
  })

  it('says how many new ids did not fit into the answer', async () => {
    expect.assertions(4)

    openTwo()
    const count = 3000
    const result = await edit(
      Array.from({ length: count }, () => ({ op: 'addParameter', parameter: SPEED }))
    )
    const { createdIds, createdIdsLeftOut } = result.ok ? result.value : {}
    const given = count - Number(createdIdsLeftOut)

    expect(given).toBeGreaterThan(1000)
    expect(given).toBeLessThan(count)
    expect(createdIds).toHaveLength(given)
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(MCP_MAX_VALUE_BYTES + 100)
  })
})

const AUTHOR: McpEditOperation = { op: 'updateMeta', changes: { author: 'Client' } }
const FROM_FILE = { importedFrom: 'behind.js', rawSource: '/*:\n * @target MZ\n */\n' }
const TWIN = { ...SPEED, id: 'twin' }

/**
What a client could send, how it is refused, and in which plugin
*/
const REFUSED: [string, string, McpEditOperation, RegExp, Partial<PluginDefinition>?][] = [
  [
    'an id the plugin does not have',
    'not-found',
    { op: 'updateParameter', parameterId: 'gone', changes: { desc: 'x' } },
    /names an id or a position the plugin does not have.*Call get_plugin/
  ],
  [
    'one unknown id among known ones',
    'not-found',
    { op: 'removeParameters', parameterIds: ['p1', 'gone'] },
    /names an id or a position.*Call get_plugin/
  ],
  [
    'an id its list has already',
    'invalid-arguments',
    { op: 'addParameter', parameter: { ...SPEED, id: 'p1' } },
    /an id that its list has already.*Leave the id out/
  ],
  [
    'the same id twice in one list',
    'invalid-arguments',
    { op: 'addStruct', struct: { name: 'Other', parameters: [TWIN, TWIN] } },
    /cannot keep: struct\.parameters \(the same id twice\)/
  ],
  [
    'the same argument id twice',
    'invalid-arguments',
    { op: 'updateCommand', commandId: 'c1', changes: { args: [TWIN, TWIN] } },
    /cannot keep: changes\.args \(the same id twice\)/
  ],
  [
    'a field of the wrong type',
    'invalid-arguments',
    { op: 'addParameter', parameter: Object.assign({ min: 0 }, SPEED, { min: 'low' }) },
    /cannot keep: parameter\.min\./
  ],
  [
    'a type there is not',
    'invalid-arguments',
    { op: 'addParameter', parameter: Object.assign({}, SPEED, { type: 'nonsense' }) },
    /cannot keep: parameter\./
  ],
  [
    'a header field of the wrong type',
    'invalid-arguments',
    { op: 'updateMeta', changes: Object.assign({ url: '' }, { url: 5 }) },
    /cannot keep: changes\.url\./
  ],
  [
    'a field both set and cleared',
    'invalid-arguments',
    { op: 'updateParameter', parameterId: 'p1', changes: { min: 1, clear: ['max', 'min'] } },
    /both sets and clears min.*not in both/
  ],
  [
    'a template',
    'unknown-template',
    { op: 'insertTemplate', templateId: 'any', values: {} },
    /names a template there is not.*Call list_templates without templateId/
  ],
  [
    'the code of a file in raw mode',
    'read-only',
    { op: 'setCustomCode', code: '' },
    /raw mode keeps.*turn raw mode off.*costs: .*no code but the custom code.*other plugins no longer reach.*generate_code/,
    FROM_FILE
  ],
  [
    'a piece of code there is not',
    'not-found',
    { op: 'replaceCode', oldText: 'three()', newText: 'x' },
    /gives an oldText the custom code does not have at that point.*may have changed.*Read it again with get_plugin.*not from generate_code/,
    { customCode: 'one()\ntwo()' }
  ],
  [
    'a piece of the code of a plugin that has none',
    'not-found',
    { op: 'replaceCode', oldText: 'one()', newText: 'x' },
    /gives an oldText the custom code does not have/,
    { customCode: '' }
  ],
  [
    'a piece of code there is twice',
    'invalid-arguments',
    { op: 'replaceCode', oldText: 'one()\n', newText: 'x' },
    /gives an oldText the custom code has 2 times at that point.*lines around it/,
    { customCode: 'one()\r\none()\ntwo()' }
  ],
  [
    'text that overlaps itself, which has no first place to prefer',
    'invalid-arguments',
    { op: 'replaceCode', oldText: '}\n}', newText: '}' },
    /gives an oldText the custom code has 2 times at that point.*lines around it/,
    { customCode: 'if (a) {\nif (b) {\nif (c) {\n}\n}\n}' }
  ],
  [
    'text that overlaps itself where the code has CRLF',
    'invalid-arguments',
    { op: 'replaceCode', oldText: '}\n}', newText: '}' },
    /gives an oldText the custom code has 3 times at that point.*lines around it/,
    { customCode: '}\r\n}\r\n}\r\n}' }
  ],
  [
    'a piece of the code of a file in raw mode',
    'read-only',
    { op: 'replaceCode', oldText: 'one()', newText: 'x' },
    /raw mode keeps.*turn raw mode off.*costs: .*no code but the custom code.*other plugins no longer reach.*generate_code/,
    { ...FROM_FILE, customCode: 'one()' }
  ],
  [
    'the header of a file without a main block',
    'read-only',
    { op: 'removeStruct', structId: 's1' },
    /no main annotation block.*turn raw mode off.*costs: .*no code but the custom code.*other plugins no longer reach.*generate_code/,
    { ...FROM_FILE, rawSource: 'const a = 1\n' }
  ]
]

describe('edit_plugin with an operation that cannot be made', () => {
  beforeEach(prepare)

  afterEach(finish)

  it.each(REFUSED)(
    'changes nothing and names it: %s',
    async (_, kind, operation, message, fields) => {
      expect.assertions(4)

      openTwo(fields)
      const list = kind === 'read-only' && operation.op === 'removeStruct' ? [] : [AUTHOR, AUTHOR]
      const before = everything()
      const result = await edit([...list, operation, AUTHOR])
      const text = result.ok ? '' : result.message

      expect(result).toMatchObject({ ok: false, kind })
      expect(text).toMatch(message)
      expect(text).toMatch(
        new RegExp(
          String.raw`^Operation ${String(list.length)} \(${operation.op}\), counting from 0, .*None of the operations was applied\. [A-Z]`
        )
      )
      expect(everything().map((state, index) => state === before[index])).toStrictEqual([
        true,
        true,
        true
      ])
    }
  )

  it.each([
    ['a tab that is closed', (): string => 'gone'],
    ['the empty editor while no tab is open', (): string => usePluginStore.getState().plugin.id]
  ])('answers no-such-tab for %s', async (_, id) => {
    expect.assertions(1)

    await expect(edit([AUTHOR], id())).resolves.toMatchObject({ ok: false, kind: 'no-such-tab' })
  })
})

/**
Each operation, and whether raw mode keeps the user from it in the editor
*/
const RAW_MODE_KEEPS: { [K in McpEditName]: [McpEditOperation<K>, boolean] } = {
  updateMeta: [{ op: 'updateMeta', changes: { author: 'x' } }, false],
  addParameter: [{ op: 'addParameter', parameter: SPEED }, false],
  updateParameter: [{ op: 'updateParameter', parameterId: 'p1', changes: { desc: 'x' } }, false],
  removeParameter: [{ op: 'removeParameter', parameterId: 'p1' }, false],
  removeParameters: [{ op: 'removeParameters', parameterIds: ['p1'] }, false],
  reorderParameters: [{ op: 'reorderParameters', fromIndex: 0, toIndex: 0 }, false],
  addCommand: [{ op: 'addCommand', command: { ...RUN, id: 'c2' } }, false],
  updateCommand: [{ op: 'updateCommand', commandId: 'c1', changes: { desc: 'x' } }, false],
  removeCommand: [{ op: 'removeCommand', commandId: 'c1' }, false],
  addCommandArg: [{ op: 'addCommandArg', commandId: 'c1', arg: SPEED }, false],
  updateCommandArg: [
    { op: 'updateCommandArg', commandId: 'c1', argId: 'a1', changes: { desc: 'x' } },
    false
  ],
  removeCommandArg: [{ op: 'removeCommandArg', commandId: 'c1', argId: 'a1' }, false],
  addStruct: [{ op: 'addStruct', struct: { name: 'x', parameters: [] } }, false],
  updateStruct: [{ op: 'updateStruct', structId: 's1', changes: { name: 'x' } }, false],
  removeStruct: [{ op: 'removeStruct', structId: 's1' }, false],
  addStructParam: [{ op: 'addStructParam', structId: 's1', parameter: SPEED }, false],
  updateStructParam: [
    { op: 'updateStructParam', structId: 's1', paramId: 'f1', changes: { desc: 'x' } },
    false
  ],
  removeStructParam: [{ op: 'removeStructParam', structId: 's1', paramId: 'f1' }, false],
  setCustomCode: [{ op: 'setCustomCode', code: 'x' }, true],
  replaceCode: [{ op: 'replaceCode', oldText: 'run', newText: 'walk' }, true],
  insertTemplate: [{ op: 'insertTemplate', templateId: 'x', values: {} }, true]
}

/**
Whether a tab made of `fields` refuses an operation as read-only
*/
async function isReadOnly(
  operation: McpEditOperation,
  fields: Partial<PluginDefinition>
): Promise<boolean> {
  resetStores()
  usePluginStore.getState().openPlugin(pluginNamed('behind', fields))
  const result = await edit([operation])
  return !result.ok && result.kind === 'read-only'
}

/**
Whether a tab made of `fields` refuses each operation as read-only
*/
async function readOnlyAnswers(
  operations: readonly McpEditOperation[],
  fields: Partial<PluginDefinition>
): Promise<boolean[]> {
  const answers: boolean[] = []
  for (const operation of operations) answers.push(await isReadOnly(operation, fields))
  return answers
}

describe('edit_plugin of a plugin read from a file', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('refuses in raw mode exactly what the editor keeps read-only', async () => {
    expect.assertions(4)

    const { operations: list } = MCP_TOOL_DESCRIPTORS.edit_plugin.inputSchema.properties
    const published = list.items?.oneOf ?? []
    const names = published.map(({ properties }) => properties?.['op']?.const)
    const rows = Object.values(RAW_MODE_KEEPS)
    const operations = rows.map(([operation]) => operation)
    process.stdout.write(`operations checked ${String(rows.length)}\n`)

    expect(new Set(rows.map(([{ op }]) => op))).toStrictEqual(new Set(names))
    await expect(readOnlyAnswers(operations, FROM_FILE)).resolves.toStrictEqual(
      rows.map(([, isKept]) => isKept)
    )

    // Without a main annotation block raw mode can save no part of the header either
    const blockless = { ...FROM_FILE, rawSource: 'const a = 1\n' }

    await expect(readOnlyAnswers(operations, blockless)).resolves.toStrictEqual(
      rows.map(() => true)
    )
    await expect(readOnlyAnswers(operations, {})).resolves.toStrictEqual(rows.map(() => false))
  })

  it.each<McpEditOperation>([
    { op: 'updateMeta', changes: { localizations: { ja: { help: 'x' } } } },
    { op: 'updateMeta', changes: { clear: ['localizations'] } }
  ])('refuses its translated texts in raw mode: %j', async (operation) => {
    expect.assertions(2)

    await expect(isReadOnly(operation, FROM_FILE)).resolves.toBe(true)
    await expect(isReadOnly(operation, {})).resolves.toBe(false)
  })
})

describe('edit_plugin: a new name of an argument', () => {
  beforeEach(prepare)

  afterEach(finish)

  it.each([
    ['on', true],
    ['off', false]
  ])(
    'reaches the header but not where the code reads it, with raw mode %s',
    async (_, isRawMode) => {
      expect.assertions(4)

      const customCode =
        "PluginManager.registerCommand(PLUGIN_NAME, 'run', (args) => walk(Number(args.speed)))"
      const made = pluginNamed('behind', { customCode })
      const file = { importedFrom: 'behind.js', rawSource: generatePlugin(made) }
      usePluginStore.getState().openPlugin(isRawMode ? { ...made, ...file } : made)

      await expect(
        edit([{ op: 'updateCommandArg', commandId: 'c1', argId: 'a1', changes: { name: 'pace' } }])
      ).resolves.toMatchObject({ ok: true })

      const tab = behind()
      const output = tab === undefined ? undefined : outputOfTab(tab)
      const code = output?.ok === true ? output.code : ''

      expect(code).toContain('@arg pace')
      expect(code).toContain('args.speed')
      expect(code).not.toContain('args.pace')
    }
  )
})
