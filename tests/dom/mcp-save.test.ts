// save_plugin: writes an open plugin into the open project through main's own file check, on a
// temporary folder, and tells the client what the user would have seen. A save that needs an answer
// is refused, and no answer holds a character of the file that stood in its way.
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import log from 'electron-log/renderer'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { savePluginFile } from '../../src/main/ipc/plugin'
import { compileCheck } from '../../src/main/services/syntax-check'
import { generatePlugin } from '../../src/renderer/src/lib/generator'
import { MCP_EXECUTORS } from '../../src/renderer/src/lib/mcp/executor'
import {
  commitPending,
  startHistoryRecording,
  useHistoryStore
} from '../../src/renderer/src/stores/history-store'
import {
  usePluginStore,
  useProjectStore,
  useToastStore,
  useUIStore
} from '../../src/renderer/src/stores'
import { IPC_CHANNELS } from '../../src/shared/ipc-types'
import type { McpToolResult } from '../../src/shared/mcp-tools'
import { createEmptyPlugin, type PluginDefinition } from '../../src/shared/types/plugin'
import { afterAllTests } from '../helpers/after-all-tests'
import { sampleProject } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { createMainApi, viaIpc } from './support/main-api'
import { resetStores } from './support/reset-stores'

const HEADER = '/*:\n * @target MZ\n * @plugindesc First\n */\n'
const SOURCE = `${HEADER}(() => {\n  const own = 1\n})()\n`
// A text only the file on disk holds
const MARK = 'only_the_disk_holds_this'
// A fault whose line main cannot read, as the file's name has two lines
const NO_LINE = compileCheck('let broken = ;', 'two\nlines.js')
const FOREIGN = `// ${MARK}\nconst theirs = 1\n`

// The states of a save this file covers, by their number in the design's list of 14
const ROWS = 14
const covered = new Set<number>()

// Describe blocks run in shuffled order: the count prints once the last counting one ends
const counting = { describes: 0, ended: 0 }

/**
The `afterAll` listener of a describe whose tests cover states
*/
function countStates(): () => void {
  counting.describes += 1
  return afterAllTests(() => {
    counting.ended += 1
    if (counting.ended < counting.describes) return []
    process.stdout.write(`save states covered ${String(covered.size)} / ${String(ROWS)}\n`)
    return covered.size > 0 ? [] : ['no state of a save was covered']
  })
}

const temporary = { root: '' }

/**
A fresh project, open in the studio; returns its removal
*/
async function prepare(): Promise<() => Promise<void>> {
  resetStores()
  const root = await mkdtemp(path.join(tmpdir(), 'mcp-save-'))
  temporary.root = root
  await mkdir(path.join(root, 'js', 'plugins'), { recursive: true })
  vi.stubGlobal('api', createMainApi())
  useProjectStore.setState({ project: sampleProject(root) })
  return async () => {
    unstubGlobals()
    await rm(root, { recursive: true, force: true })
  }
}

const fileOf = (name: string): string => path.join(temporary.root, 'js', 'plugins', name)
const textOf = async (name: string): Promise<string> => readFile(fileOf(name), 'utf8')
const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

const save = async (tabId: string): Promise<McpToolResult> => MCP_EXECUTORS.save_plugin({ tabId })

type Change = (plugin: PluginDefinition) => Partial<PluginDefinition>

/**
Edits an open plugin as the user does in its tab, then shows another one
*/
function change(id: string, edit: Change): void {
  const store = usePluginStore.getState()
  store.setActivePlugin(id)
  const { plugin } = usePluginStore.getState()
  store.setPlugin({ ...plugin, ...edit(plugin) }, true)
  showAnother()
}

function showAnother(): void {
  const another = createEmptyPlugin()
  usePluginStore.getState().openPlugin({ ...another, id: 'shown' })
}

/**
Opens a new plugin named `name` behind the tab shown
*/
function openNew(name: string, customCode = ''): string {
  const plugin = createEmptyPlugin()
  showAnother()
  usePluginStore
    .getState()
    .openPlugin(
      { ...plugin, meta: { ...plugin.meta, name }, customCode },
      { activate: false, unsaved: true }
    )
  return plugin.id
}

/**
Writes `Read_Plugin.js` with `source` and opens it behind the tab shown
*/
async function openFile(source: string): Promise<string> {
  await writeFile(fileOf('Read_Plugin.js'), source)
  const loaded = await globalThis.api.plugin.load(temporary.root, 'Read_Plugin.js')
  showAnother()
  usePluginStore.getState().openPlugin(loaded.plugin, {
    base: { path: loaded.path, sha256: loaded.sha256 },
    activate: false
  })
  return loaded.plugin.id
}

const describeAs =
  (description: string): Change =>
  ({ meta }) => ({ meta: { ...meta, description } })

const addSpeed: Change = () => ({
  parameters: [{ id: 'p1', name: 'speed', text: 'Speed', desc: '', type: 'number', default: 1 }]
})

const addTwoShapes: Change = () => ({
  structs: ['s1', 's2'].map((id) => ({ id, name: 'Shape', parameters: [] }))
})

const breakTemplateText: Change = ({ structs }) => ({
  structs: structs.map((struct) => ({
    ...struct,
    parameters: struct.parameters.map((parameter) => ({ ...parameter, desc: 'a`b' }))
  }))
})

/**
Opens `source` and makes `edit` in its tab
*/
function edited(source: string, edit: Change): () => Promise<string> {
  return async () => {
    const id = await openFile(source)
    change(id, edit)
    return id
  }
}

/**
What of the app the user would see change
*/
const shownState = (): unknown[] => [
  usePluginStore.getState(),
  useHistoryStore.getState(),
  useUIStore.getState(),
  useToastStore.getState().toasts
]

/**
What the user works with: the tab shown, its undo steps, the panels, and nothing asked
*/
function shownWork(): object {
  const { plugin, activePluginId, isDirty } = usePluginStore.getState()
  return {
    plugin,
    activePluginId,
    isDirty,
    stacks: useHistoryStore.getState().stacks,
    ui: useUIStore.getState(),
    asked: vi.mocked(globalThis.api.dialog.message).mock.calls.length
  }
}

/**
What the app tells the user, oldest first
*/
const told = (): object[] =>
  useToastStore.getState().toasts.map(({ type, message }) => ({ type, message }))

const YOURS_TOO = ', including any unsaved changes you had made'

/**
What the user is told of a client's save of `file`
*/
const savedNotice = (file: string, more: string): object => ({
  type: 'info',
  message: `A connected program saved ${file}${more}.`
})

const NEW_SYNTAX =
  'Saved, but RPG Maker MZ cannot run this code. Its engine does not know: the regular expression flag d.'

/**
What the user is told of a client's save of `file`, a new plugin whose code the game cannot run
*/
const faultNotice = (file: string, faults: string): object => ({
  type: 'warning',
  message: `A connected program saved ${file}${YOURS_TOO}. ${faults}`
})

function tabOf(id: string): PluginDefinition {
  const tab = usePluginStore.getState().openPlugins.find((open) => open.id === id)
  if (tab === undefined) throw new Error(`no open tab ${id}`)
  return tab
}

/**
Refuses the save of a tab, and checks that nothing in the app changed and nobody was asked
*/
async function refusedSave(tabId: string): Promise<McpToolResult> {
  const before = shownState()
  const result = await save(tabId)

  for (const [index, state] of shownState().entries()) expect(state).toBe(before[index])

  expect(globalThis.api.dialog.message).not.toHaveBeenCalled()

  return result
}

/**
Each state main never hears of: its number, the refusal's kind, a tab in it, and what the refusal
tells the client to do
*/
const REFUSED: readonly (readonly [number, string, () => string | Promise<string>, RegExp])[] = [
  [1, 'no-such-tab', () => 'gone', /get_studio_state/],
  [
    2,
    'no-project',
    () => {
      useProjectStore.getState().clearProject()
      return openNew('New_Plugin')
    },
    /Ask the user to open one.*save_plugin again/
  ],
  [3, 'no-plugin-name', () => openNew(''), /updateMeta.*edit_plugin.*save_plugin again/],
  [
    4,
    'needs-confirmation',
    async () => {
      const id = await openFile(SOURCE)
      useUIStore.getState().setRawModeForPlugin(id, false)
      return id
    },
    /raw mode is off.*Only the user.*Ctrl\+S/
  ],
  [
    5,
    'source-missing',
    async () => {
      const id = await openFile(SOURCE)
      change(id, () => ({ rawSource: '' }))
      return id
    },
    /Ask the user.*Reload from project.*save_plugin again/
  ],
  [
    5,
    'header-without-main-block',
    edited('var a = 1;\n', describeAs('Changed')),
    /no main annotation block.*Ask the user/
  ],
  [
    5,
    'unparsable-source',
    edited('/*:\n */\nvar = ;\n', addSpeed),
    /cannot add.*edit_plugin.*save_plugin again/
  ],
  [
    5,
    'invalid-output',
    edited(
      `${HEADER}const help = \`\n/*~struct~Pos:\n * @param x\n * @type number\n */\n\`;\n`,
      breakTemplateText
    ),
    /generate_code.*edit_plugin.*save_plugin again/
  ],
  [5, 'duplicate-struct', edited(SOURCE, addTwoShapes), /updateStruct.*save_plugin again/]
]

describe('save_plugin: what is refused before main is asked', () => {
  beforeEach(prepare)

  afterAll(countStates())

  it.each(REFUSED)('state %i: %s, with the next step', async (row, kind, arrange, next) => {
    expect.hasAssertions()

    const tabId = await arrange()

    await expect(refusedSave(tabId)).resolves.toStrictEqual({
      ok: false,
      kind,
      message: expect.stringMatching(next) as unknown
    })
    expect(globalThis.api.plugin.save).not.toHaveBeenCalled()

    covered.add(row)
  })
})

/**
Checks that no text of the file on disk is in the refusal, though main's answer to the same request
holds it when `isGiven`
*/
async function expectNoDiskText(result: McpToolResult, isGiven: boolean): Promise<void> {
  const [request] = vi.mocked(globalThis.api.plugin.save).mock.calls
  const answered = request === undefined ? undefined : await savePluginFile(...request)

  expect(answered).toMatchObject({ success: false })
  expect(JSON.stringify(answered).includes(MARK)).toBe(isGiven)
  expect(JSON.stringify(result)).not.toContain(MARK)
  expect(new Set(Object.keys(result))).toStrictEqual(new Set(['ok', 'kind', 'message']))
}

describe('save_plugin: a file main does not replace', () => {
  beforeEach(prepare)

  it('leaves a file the tab never had, and offers another name or the user', async () => {
    expect.hasAssertions()

    await writeFile(fileOf('New_Plugin.js'), FOREIGN)
    const result = await refusedSave(openNew('New_Plugin'))

    expect(result).toStrictEqual({
      ok: false,
      kind: 'exists-unrelated',
      message: expect.stringMatching(
        /^js\/plugins\/New_Plugin\.js was not written: .*Ask the user.*Ctrl\+S.*another name/
      ) as unknown
    })

    await expectNoDiskText(result, true)

    await expect(textOf('New_Plugin.js')).resolves.toBe(FOREIGN)
  })

  it('leaves a file changed since the tab read it, and sends the client to the user', async () => {
    expect.hasAssertions()

    const id = await openFile(SOURCE)
    change(id, describeAs('Changed'))
    await writeFile(fileOf('Read_Plugin.js'), FOREIGN)
    const result = await refusedSave(id)

    expect(result).toStrictEqual({
      ok: false,
      kind: 'changed-on-disk',
      message: expect.stringMatching(
        /^js\/plugins\/Read_Plugin\.js was not written: .*Ask the user.*Ctrl\+S.*get_plugin/
      ) as unknown
    })

    await expectNoDiskText(result, true)

    await expect(textOf('Read_Plugin.js')).resolves.toBe(FOREIGN)
    // Trying again is no way around it
    await expect(refusedSave(id)).resolves.toStrictEqual(result)
    await expect(textOf('Read_Plugin.js')).resolves.toBe(FOREIGN)
  })

  it('leaves a file the tab cannot tell the state of', async () => {
    expect.hasAssertions()

    await writeFile(fileOf('Read_Plugin.js'), `${SOURCE}// ${MARK}\n`)
    const { plugin } = await globalThis.api.plugin.load(temporary.root, 'Read_Plugin.js')
    usePluginStore.getState().openPlugin(plugin)
    const result = await refusedSave(plugin.id)

    expect(result).toStrictEqual({
      ok: false,
      kind: 'unconfirmed',
      message: expect.stringMatching(/cannot tell.*Only the user.*Ctrl\+S/) as unknown
    })

    await expectNoDiskText(result, true)
  })
})

describe('save_plugin: what the log says of a refusal', () => {
  beforeEach(prepare)

  it("names the plugin, as the log of the app's own saves does", async () => {
    expect.hasAssertions()

    const read = await openFile(SOURCE)
    change(read, describeAs('Changed'))
    await writeFile(fileOf('Read_Plugin.js'), FOREIGN)
    await writeFile(fileOf('New_Plugin.js'), FOREIGN)
    vi.mocked(log.warn).mockClear()
    await refusedSave(read)
    await refusedSave(openNew('New_Plugin'))

    expect(log.warn).toHaveBeenCalledTimes(2)
    expect(log.warn).toHaveBeenCalledWith('[save] refused', 'Read_Plugin.js', 'changed-on-disk')
    expect(log.warn).toHaveBeenLastCalledWith('[save] refused', 'New_Plugin', 'exists-unrelated')
  })
})

describe('save_plugin: a file main cannot write', () => {
  beforeEach(prepare)

  it('leaves a file that compiles when the new code would not, and says where', async () => {
    expect.hasAssertions()

    const disk = `const ${MARK} = 1\n`
    const code = 'let broken = ;'
    await writeFile(fileOf('New_Plugin.js'), disk)
    const id = openNew('New_Plugin', code)
    usePluginStore.setState({
      baseByPluginId: { [id]: { path: fileOf('New_Plugin.js'), sha256: sha(disk) } }
    })
    const lines = generatePlugin(tabOf(id)).split('\n')
    const line = lines.findIndex((text) => text.includes(code)) + 1
    const next = new RegExp(
      `at line ${String(line)} of the new code.*generate_code.*get_plugin.*edit_plugin.*save_plugin again`
    )
    const result = await refusedSave(id)

    expect(result).toStrictEqual({
      ok: false,
      kind: 'would-break',
      message: expect.stringMatching(next) as unknown
    })

    await expectNoDiskText(result, false)

    await expect(textOf('New_Plugin.js')).resolves.toBe(disk)
  })

  it('names no line when main cannot tell it', async () => {
    expect.hasAssertions()

    vi.mocked(globalThis.api.plugin.save).mockResolvedValueOnce({
      success: false,
      path: fileOf('New_Plugin.js'),
      conflict: 'would-break',
      diskSha256: 'a1',
      ...(NO_LINE && { syntaxError: NO_LINE })
    })

    const result = await refusedSave(openNew('New_Plugin'))

    expect(result).toStrictEqual({
      ok: false,
      kind: 'would-break',
      message: expect.not.stringMatching(/at line/) as unknown
    })
  })

  it('gives the reason when the write fails, and what to do about a bad name', async () => {
    expect.hasAssertions()

    vi.mocked(globalThis.api.plugin.save).mockRejectedValueOnce(new Error('no space left'))

    await expect(refusedSave(openNew('New_Plugin'))).resolves.toStrictEqual({
      ok: false,
      kind: 'failed',
      message: expect.stringMatching(
        /^js\/plugins\/New_Plugin\.js was not written: no space left\. .*save_plugin again/
      ) as unknown
    })

    vi.mocked(globalThis.api.plugin.save).mockClear()

    await expect(refusedSave(openNew('a/b'))).resolves.toStrictEqual({
      ok: false,
      kind: 'invalid-arguments',
      message: expect.stringMatching(
        /^js\/plugins\/a\/b\.js was not written: Invalid filename: .*updateMeta.*save_plugin again/
      ) as unknown
    })
    expect(globalThis.api.plugin.save).not.toHaveBeenCalled()
  })
})

describe('save_plugin', () => {
  beforeEach(prepare)

  it('writes a new plugin, records its file and leaves the user at work', async () => {
    expect.hasAssertions()

    const id = openNew('New_Plugin', 'const a = 1')
    const code = generatePlugin(tabOf(id))
    const stop = startHistoryRecording(usePluginStore)
    usePluginStore.getState().updateMeta({ description: 'typed' })
    const before = shownWork()
    const result = await save(id)
    const { baseByPluginId, dirtyByPluginId } = usePluginStore.getState()

    expect(result).toStrictEqual({
      ok: true,
      value: { file: fileOf('New_Plugin.js'), dirtyAfter: false }
    })
    await expect(textOf('New_Plugin.js')).resolves.toBe(code)
    expect({ baseByPluginId, dirtyByPluginId }).toStrictEqual({
      baseByPluginId: { [id]: { path: fileOf('New_Plugin.js'), sha256: sha(code) } },
      dirtyByPluginId: { shown: true }
    })
    expect({ work: shownWork(), told: told() }).toStrictEqual({
      work: before,
      told: [savedNotice('New_Plugin.js', YOURS_TOO)]
    })

    // The user's own edit still waits to be recorded as one step
    commitPending('shown')
    stop()

    expect(useHistoryStore.getState().stacks['shown']?.past).toHaveLength(2)
  })
})

describe('save_plugin: what the client hears of a file it wrote', () => {
  beforeEach(prepare)

  it('keeps the code of a file it read, and can save it again', async () => {
    expect.hasAssertions()

    const id = await openFile(SOURCE)
    for (const description of ['Second', 'Third']) {
      change(id, describeAs(description))

      await expect(save(id)).resolves.toMatchObject({ ok: true, value: { dirtyAfter: false } })

      const written = await textOf('Read_Plugin.js')

      expect(written).toContain(` * @plugindesc ${description}\n`)
      expect(written.endsWith(SOURCE.slice(HEADER.length))).toBe(true)
    }
  })

  it('writes a file anew once the user agreed to that', async () => {
    expect.hasAssertions()

    const id = await openFile(SOURCE)
    useUIStore.getState().setRawModeForPlugin(id, false)
    useUIStore.getState().confirmStructuralSave(id)

    await expect(save(id)).resolves.toMatchObject({ ok: true })
    await expect(textOf('Read_Plugin.js')).resolves.toContain('const PLUGIN_NAME')
  })

  it('tells what keeps the game from running the file it wrote', async () => {
    expect.hasAssertions()

    await expect(save(openNew('New_Engine', 'const word = /a/d;'))).resolves.toStrictEqual({
      ok: true,
      value: {
        file: fileOf('New_Engine.js'),
        engineResidual: ['the regular expression flag d'],
        dirtyAfter: false
      }
    })
    const broken = openNew('Broken', 'let broken = ;')
    const lines = generatePlugin(tabOf(broken)).split('\n')
    const line = lines.findIndex((text) => text.includes('let broken = ;')) + 1

    await expect(save(broken)).resolves.toStrictEqual({
      ok: true,
      value: {
        file: fileOf('Broken.js'),
        syntaxWarning: { line, message: "Unexpected token ';'" },
        parseError: expect.stringMatching(/^Unexpected token/) as unknown,
        dirtyAfter: false
      }
    })
    expect(told()).toStrictEqual([
      faultNotice('New_Engine.js', NEW_SYNTAX),
      faultNotice(
        'Broken.js',
        `Saved, but the file does not compile (line ${String(line)}): Unexpected token ';'`
      )
    ])
  })

  it('leaves the line of a fault out when main cannot tell it', async () => {
    expect.hasAssertions()

    vi.mocked(globalThis.api.plugin.save).mockResolvedValueOnce({
      success: true,
      path: fileOf('New_Plugin.js'),
      sha256: 'a1',
      ...(NO_LINE && { syntaxWarning: NO_LINE })
    })

    await expect(save(openNew('New_Plugin'))).resolves.toMatchObject({
      ok: true,
      value: { syntaxWarning: { message: NO_LINE?.message } }
    })
    await expect(save(openNew('Other_Plugin'))).resolves.not.toHaveProperty('value.syntaxWarning')
  })
})

describe('save_plugin: what the user is told', () => {
  beforeEach(prepare)

  it('says nothing of unsaved changes when the tab had none', async () => {
    expect.hasAssertions()

    await expect(save(await openFile(SOURCE))).resolves.toMatchObject({ ok: true })
    expect(told()).toStrictEqual([savedNotice('Read_Plugin.js', '')])
  })

  it('has one message for each file, and the last save of a file is the one it tells of', async () => {
    expect.hasAssertions()

    const id = await openFile(SOURCE)
    await save(id)
    await save(openNew('New_Plugin'))
    change(id, describeAs('Changed'))
    await save(id)

    expect(told()).toStrictEqual([
      savedNotice('Read_Plugin.js', YOURS_TOO),
      savedNotice('New_Plugin.js', YOURS_TOO)
    ])
  })

  it('still tells of the unsaved changes after a second save, until its message is closed', async () => {
    expect.hasAssertions()

    const id = await openFile(SOURCE)
    change(id, describeAs('Half done'))
    await save(id)
    await save(id)

    expect(told()).toStrictEqual([savedNotice('Read_Plugin.js', YOURS_TOO)])

    useToastStore.getState().dismissAll()
    await save(id)

    expect(told()).toStrictEqual([savedNotice('Read_Plugin.js', '')])
  })
})

/**
Has main write the next save, into `file`, and say `found` of its code
*/
function mainFinds(file: string, found: object): void {
  vi.mocked(globalThis.api.plugin.save).mockResolvedValueOnce({
    success: true,
    path: fileOf(file),
    sha256: 'a1',
    ...found
  })
}

describe('save_plugin: what the user is told of code the game cannot run', () => {
  beforeEach(prepare)

  it('is warned of what only the check for the game finds', async () => {
    expect.hasAssertions()

    mainFinds('Broken.js', {})
    const result = await save(openNew('Broken', 'let broken = ;'))
    const parseError = result.ok ? result.value['parseError'] : ''

    expect(parseError).toMatch(/^Unexpected token/)
    expect(told()).toStrictEqual([
      faultNotice(
        'Broken.js',
        `Saved, but the code is not valid JavaScript for RPG Maker MZ (${String(parseError)}), so the game cannot run it.`
      )
    ])
  })

  it("reads two faults as two sentences, the compiler's words without a full stop last", async () => {
    expect.hasAssertions()

    mainFinds('New_Engine.js', { syntaxWarning: NO_LINE })
    await save(openNew('New_Engine', 'const word = /a/d;'))

    expect(told()).toStrictEqual([
      faultNotice(
        'New_Engine.js',
        `${NEW_SYNTAX} Saved, but the file does not compile: ${String(NO_LINE?.message)}`
      )
    ])
  })

  it('has one message for the file, which a later save without a fault takes back', async () => {
    expect.hasAssertions()

    const id = openNew('New_Plugin', 'const word = /a/d;')
    await save(id)

    expect(told()).toStrictEqual([faultNotice('New_Plugin.js', NEW_SYNTAX)])

    change(id, () => ({ customCode: 'const word = /a/;' }))
    await save(id)

    expect(told()).toStrictEqual([savedNotice('New_Plugin.js', YOURS_TOO)])
  })
})

describe('save_plugin: a plugin the user changes while it is written', () => {
  beforeEach(prepare)

  afterAll(countStates())

  it('is saved as it was, and the client hears that more is unsaved', async () => {
    expect.hasAssertions()

    const gate = Promise.withResolvers<undefined>()
    vi.mocked(globalThis.api.plugin.save).mockImplementationOnce(
      viaIpc(IPC_CHANNELS.PLUGIN_SAVE, async (...args: Parameters<typeof savePluginFile>) => {
        await gate.promise
        return savePluginFile(...args)
      })
    )
    const id = openNew('New_Plugin')
    const saving = save(id)
    await expect.poll(() => vi.mocked(globalThis.api.plugin.save).mock.calls.length).toBe(1)
    change(id, describeAs('Typed meanwhile'))
    gate.resolve(undefined)

    await expect(saving).resolves.toStrictEqual({
      ok: true,
      value: { file: fileOf('New_Plugin.js'), dirtyAfter: true }
    })
    await expect(textOf('New_Plugin.js')).resolves.not.toContain('Typed meanwhile')
    expect({
      dirty: usePluginStore.getState().dirtyByPluginId[id],
      told: told()
    }).toStrictEqual({
      dirty: true,
      told: [
        savedNotice(
          'New_Plugin.js',
          `${YOURS_TOO}. Changes made during the save are not in the file yet`
        )
      ]
    })

    // The next save writes what was left out
    await expect(save(id)).resolves.toMatchObject({ value: { dirtyAfter: false } })
    await expect(textOf('New_Plugin.js')).resolves.toContain('Typed meanwhile')

    covered.add(12)
  })
})
