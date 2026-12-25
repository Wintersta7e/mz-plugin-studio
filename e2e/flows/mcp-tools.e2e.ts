// The MCP server of the running app, asked as its clients ask it: every tool and every edit does
// its work without a dialog, only a save writes, and only its one file; the tab in use stays as the
// user has it; the server is on only once the user agreed, and no call runs in a window not ready.
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import path from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { ElectronApplication, Page } from '@playwright/test'
import {
  appendTemplateCode,
  getAllTemplates,
  getTemplate,
  getTemplateDefaults
} from '../../src/renderer/src/lib/generator/templates/index'
import { IPC_CHANNELS, type McpConfigureChange } from '../../src/shared/ipc-types'
import {
  MCP_SETTINGS_FILE,
  type McpEditOperation,
  type McpStatus,
  type McpToolRequest
} from '../../src/shared/mcp-tools'
import {
  dialogCalls,
  expect,
  field,
  flushSavedState,
  isRecord,
  launchTwin,
  loadFixtureProject,
  newPlugin,
  only,
  projectKept,
  queueDialog,
  stubDialogs,
  teardown,
  test,
  type LaunchedApp
} from '../fixtures/app'
import {
  accessOf,
  callOnce,
  callTool,
  changedFiles,
  connectClient,
  enableMcp,
  listAt,
  listedTemplates,
  projectManifest,
  readSettingsFile,
  settingsFile,
  sha256,
  statusFor,
  textAt,
  type ToolAnswer
} from '../fixtures/mcp'
import { listListeningSockets } from '../fixtures/sockets'

const NAME = 'Written_By_A_Client'
const TEMPLATE = {
  op: 'insertTemplate',
  templateId: 'audio-se-player',
  values: { filename: 'Cursor9' }
} as const satisfies McpEditOperation
const OWN_CODE = 'const visits = 1'

const parameter = (
  name: string
): Extract<McpEditOperation, { op: 'addParameter' }>['parameter'] => ({
  id: name,
  name,
  text: name,
  desc: '',
  type: 'string',
  default: ''
})

// One list per operation at least, in an order in which each finds what it needs
const OPERATIONS: readonly McpEditOperation[] = [
  { op: 'updateMeta', changes: { description: 'Every edit there is' } },
  { op: 'addParameter', parameter: parameter('first') },
  { op: 'addParameter', parameter: parameter('second') },
  { op: 'addParameter', parameter: parameter('third') },
  { op: 'addParameter', parameter: parameter('fourth') },
  { op: 'updateParameter', parameterId: 'first', changes: { desc: 'Changed' } },
  { op: 'reorderParameters', fromIndex: 0, toIndex: 1 },
  { op: 'removeParameter', parameterId: 'third' },
  { op: 'removeParameters', parameterIds: ['fourth'] },
  { op: 'addCommand', command: { id: 'go', name: 'go', text: 'Go', desc: '', args: [] } },
  { op: 'addCommand', command: { id: 'stop', name: 'stop', text: 'Stop', desc: '', args: [] } },
  { op: 'updateCommand', commandId: 'go', changes: { text: 'Go there' } },
  { op: 'removeCommand', commandId: 'stop' },
  { op: 'addCommandArg', commandId: 'go', arg: parameter('where') },
  { op: 'addCommandArg', commandId: 'go', arg: parameter('when') },
  { op: 'updateCommandArg', commandId: 'go', argId: 'where', changes: { desc: 'Changed' } },
  { op: 'removeCommandArg', commandId: 'go', argId: 'when' },
  { op: 'addStruct', struct: { id: 'point', name: 'Point', parameters: [] } },
  { op: 'addStruct', struct: { id: 'line', name: 'Line', parameters: [] } },
  { op: 'updateStruct', structId: 'point', changes: { name: 'Place' } },
  { op: 'removeStruct', structId: 'line' },
  { op: 'addStructParam', structId: 'point', parameter: parameter('x') },
  { op: 'addStructParam', structId: 'point', parameter: parameter('y') },
  { op: 'updateStructParam', structId: 'point', paramId: 'x', changes: { desc: 'Changed' } },
  { op: 'removeStructParam', structId: 'point', paramId: 'y' },
  { op: 'setCustomCode', code: 'const visits = 0' },
  { op: 'replaceCode', oldText: 'visits = 0', newText: 'visits = 1' },
  TEMPLATE
]

const configure = async (page: Page, change: McpConfigureChange): Promise<McpStatus> =>
  page.evaluate(async (asked) => globalThis.api.mcp.configure(asked), change)

type Call = (request: McpToolRequest, writes?: readonly string[]) => Promise<unknown>

/**
Makes calls that have to work, and checks what each left behind: the files of the project it
wrote, the profile's two files that hold what the user allowed, and the dialogs it opened
*/
async function checkedCalls(
  { app, userDataDir }: LaunchedApp,
  client: Client,
  project: string,
  used: Set<string>
): Promise<Call> {
  const allowed = [path.join(userDataDir, 'project-roots.json'), settingsFile(userDataDir)]
  const kept = allowed.map((file) => sha256(file))
  const { length: asked } = await dialogCalls(app)
  return async (request, writes = []) => {
    const before = projectManifest(project)
    const { isError, value } = await callTool(client, request)
    const { length: dialogs } = await dialogCalls(app)
    expect({
      tool: request.tool,
      refusal: isError ? value : 'none',
      writes: changedFiles(before, projectManifest(project)),
      kept: allowed.map((file) => sha256(file)),
      dialogs: dialogs - asked
    }).toStrictEqual({ tool: request.tool, refusal: 'none', writes, kept, dialogs: 0 })
    used.add(request.tool)
    return value
  }
}

// What the count of each kind is measured against
const ALL_OF = { tools: 'registered ', operations: '' }

/**
Checks that all the server publishes of a kind was used, and prints both counts
*/
function expectAllUsed(
  kind: keyof typeof ALL_OF,
  used: ReadonlySet<string>,
  published: string[]
): void {
  process.stdout.write(
    `${kind} exercised ${String(used.size)} / ${ALL_OF[kind]}${String(published.length)}\n`
  )
  expect(published.length).toBeGreaterThan(0)
  expect(used).toEqual(new Set(published))
}

/**
Runs every other tool, the edits one by one, on a plugin of its own; `published` names the edits
*/
async function useEveryTool(call: Call, published: string[]): Promise<void> {
  const made = await call({ tool: 'create_plugin', args: { meta: { name: NAME } } })
  const tabId = textAt(made, 'tabId')
  const state = await call({ tool: 'get_studio_state', args: {} })
  expect(listAt(state, 'tabs')).toEqual([
    { tabId, name: NAME, dirty: true, rawMode: false, active: false }
  ])
  const data = await call({ tool: 'get_project_data', args: { kind: 'switches' } })
  const switches = listAt(data, 'entries', 'items')
  expect(switches.length).toBeGreaterThan(0)
  const search = textAt(switches[0], 'name').toUpperCase()
  const named = await call({ tool: 'get_project_data', args: { kind: 'switches', search } })
  expect(listAt(named, 'entries', 'items')).toContainEqual(switches[0])
  expect(field(named, 'searched')).toBe(switches.length)
  const files = await call({ tool: 'list_project_plugins', args: {} })
  expect(listAt(files, 'files', 'items')).toContain('Fixture_Generated.js')
  await call({ tool: 'open_project_plugin', args: { filename: 'Fixture_Generated.js' } })

  const edits = new Set<string>()
  for (const operation of OPERATIONS) {
    const edited = await call({ tool: 'edit_plugin', args: { tabId, operations: [operation] } })
    expect(field(edited, 'applied'), operation.op).toBe(1)
    edits.add(operation.op)
  }
  expectAllUsed('operations', edits, published)
  const text = { field: 'customCode', fromLine: 1, lineCount: 400 } as const
  const code = await call({ tool: 'get_plugin', args: { tabId, text } })
  const template = getTemplate(TEMPLATE.templateId)
  const inserted = template?.generate({
    ...getTemplateDefaults(TEMPLATE.templateId),
    ...TEMPLATE.values
  })
  expect(textAt(code, 'text', 'text')).toBe(appendTemplateCode(OWN_CODE, inserted ?? ''))
  const plugin = await call({ tool: 'get_plugin', args: { tabId } })
  expect(plugin).toMatchObject({
    plugin: {
      meta: { description: 'Every edit there is' },
      parameters: { items: [{ id: 'second' }, { id: 'first', desc: 'Changed' }] },
      commands: {
        items: [{ id: 'go', text: 'Go there', args: [{ id: 'where', desc: 'Changed' }] }]
      },
      structs: {
        items: [{ id: 'point', name: 'Place', parameters: [{ id: 'x', desc: 'Changed' }] }]
      }
    }
  })
  const found = await call({ tool: 'validate_plugin', args: { tabId } })
  expect(listAt(found, 'errors')).toEqual([])
  const generated = await call({ tool: 'generate_code', args: { tabId } })
  const saved = await call({ tool: 'save_plugin', args: { tabId } }, [`js/plugins/${NAME}.js`])
  expect(sha256(textAt(saved, 'file'))).toBe(textAt(generated, 'sha256'))
}

/**
Where the key turns up although it must not, as names of places, never as the key. Copies the
connection and takes a new key, so that every answer of main to the page is among the places.
*/
async function placesWithKey({ app, page, userDataDir }: LaunchedApp): Promise<string[]> {
  const keys = [readSettingsFile(userDataDir).key]
  const answers = await page.evaluate(async () => {
    const { mcp } = globalThis.api
    return JSON.stringify(
      await Promise.all([mcp.copyConnection(), mcp.status(), mcp.configure({ enabled: true })])
    )
  })
  // Compared in main, and wiped, so that the key is in no trace and on no clipboard afterwards
  const isCopied = await app.evaluate(async ({ app: self, clipboard }, name) => {
    const fs = process.getBuiltinModule('node:fs')
    const settings: unknown = JSON.parse(
      fs.readFileSync(`${self.getPath('userData')}/${name}`, 'utf8')
    )
    const key: unknown =
      typeof settings === 'object' && settings !== null ? Reflect.get(settings, 'key') : undefined
    const text = await clipboard.readText()
    clipboard.clear()
    return typeof key === 'string' && key !== '' && text.includes(key)
  }, MCP_SETTINGS_FILE)
  expect(isCopied, 'the clipboard has the key').toBe(true)
  await queueDialog(app, 'showMessageBox', 'confirm')
  const renewed = JSON.stringify(await configure(page, { newKey: true }))
  keys.push(readSettingsFile(userDataDir).key)
  expect(new Set(keys).size).toBe(2)

  await flushSavedState(page)
  const stored = await page.evaluate(() => JSON.stringify(localStorage))
  expect(stored).toContain('mz-plugin-studio-plugin')
  const log = readFileSync(path.join(userDataDir, 'logs', 'main.log'), 'utf8')
  expect(log).toContain('[mcp] save_plugin: ok')
  expect(log).toContain('[mcp] New access key')
  const places = { answers, renewed, 'local storage': stored, log }
  return Object.entries(places)
    .filter(([, text]) => keys.some((key) => text.includes(key)))
    .map(([place]) => place)
}

test('runs every tool and every edit, writes only on a save, and keeps its key to itself', async ({
  twin
}) => {
  const { app, page, userDataDir } = twin
  const project = await loadFixtureProject(app, page)
  await projectKept(userDataDir, project)
  const client = await connectClient(await enableMcp(twin))
  const used = new Set<string>()
  const call = await checkedCalls(twin, client, project, used)

  const listed = await listedTemplates(call)
  const templates = getAllTemplates().map(({ id }) => id)
  process.stdout.write(
    `templates listed ${String(listed.length)} / registered ${String(templates.length)}\n`
  )
  expect(listed.length).toBeGreaterThan(0)
  expect(listed.map((template) => field(template, 'id'))).toEqual(templates)
  const { templateId } = TEMPLATE
  const chosen = await call({ tool: 'list_templates', args: { templateId } })
  expect(field(field(chosen, 'template'), 'fields')).toEqual(getTemplate(templateId)?.fields)
  const { tools } = await client.listTools()
  const editTool = tools.find(({ name }) => name === 'edit_plugin')
  const operations = listAt(editTool?.inputSchema, 'properties', 'operations', 'items', 'oneOf')
  await useEveryTool(
    call,
    operations.map((operation) => textAt(operation, 'properties', 'op', 'const'))
  )
  expectAllUsed(
    'tools',
    used,
    tools.map(({ name }) => name)
  )
  // No plugin was shown, so the Code tab and its template dialog never were either
  await expect(page.getByTestId('editor-tab-code')).toHaveCount(0)

  await client.close()
  expect(await placesWithKey(twin)).toEqual([])
})

interface OpenTab {
  tabId: string
  active: boolean
}

async function openTabs(client: Client): Promise<OpenTab[]> {
  const { value } = await callTool(client, { tool: 'get_studio_state', args: {} })
  return listAt(value, 'tabs').map((tab) => ({
    tabId: textAt(tab, 'tabId'),
    active: field(tab, 'active') === true
  }))
}

test('edits a tab behind the one in use, and leaves that one as the user has it', async ({
  twin
}) => {
  const { app, page } = twin
  await loadFixtureProject(app, page)
  const client = await connectClient(await enableMcp(twin))
  await newPlugin(page)
  await page.getByTestId('editor-tab-meta').click()
  const description = page.getByTestId('meta-description')
  const front = only(await openTabs(client))

  const file = { tool: 'open_project_plugin', args: { filename: 'Fixture_Generated.js' } } as const
  const opened = await callTool(client, file)
  const behind = textAt(opened.value, 'tabId')
  // Not yet a step of the tab's undo history, which waits for the typing to pause
  await description.fill('Half a thou')
  const changes = { description: 'From a client' }
  const edited = await callTool(client, {
    tool: 'edit_plugin',
    args: { tabId: behind, operations: [{ op: 'updateMeta', changes }] }
  })
  expect(edited).toMatchObject({ isError: false, value: { applied: 1 } })
  await expect(description).toHaveValue('Half a thou')
  await expect(description).toBeFocused()
  const created = await callTool(client, { tool: 'create_plugin', args: {} })
  const again = await callTool(client, file)
  expect(again.value).toEqual({ tabId: behind, alreadyOpen: true })
  expect(await openTabs(client)).toEqual([
    { tabId: front.tabId, active: true },
    { tabId: behind, active: false },
    { tabId: textAt(created.value, 'tabId'), active: false }
  ])
  await expect(description).toBeFocused()

  // Each tab takes back its own change and no other. The click on the tab leaves the text field,
  // whose own undo has the key while it is in use
  const tabs = page.getByTestId('plugin-tab')
  await tabs.nth(0).click()
  await page.keyboard.press('Control+z')
  await expect(description).toHaveValue('')
  await page.keyboard.press('Control+Shift+z')
  await expect(description).toHaveValue('Half a thou')
  await tabs.nth(1).click()
  await expect(description).toHaveValue(changes.description)
  await page.keyboard.press('Control+z')
  await expect(description).toHaveValue('Generated fixture plugin')
  await tabs.nth(0).click()
  await expect(description).toHaveValue('Half a thou')
  await client.close()
})

/**
The sockets the app listens on, those the test library has it open among them
*/
async function socketsOf(app: ElectronApplication): Promise<Set<string>> {
  const { pid } = app.process()
  if (pid === undefined) throw new Error('the app has no process')
  const { processes, unread, sockets } = await listListeningSockets(pid)
  process.stdout.write(
    `sockets: processes ${String(processes)}, not readable ${String(unread.length)} ` +
      `(${unread.map(({ name }) => name).join(', ')}), found ${String(sockets.length)}\n`
  )
  return new Set(sockets.map(({ address, port }) => `${address}:${String(port)}`))
}

/**
Has main note of each message box whether it belongs to the app's window: one that does not can end up
behind that window, which then waits for an answer nobody can see is wanted
*/
async function watchParents(app: ElectronApplication): Promise<() => Promise<boolean[]>> {
  const noted = await app.evaluateHandle(({ BrowserWindow, dialog }) => {
    const parents: boolean[] = []
    const showMessageBox = dialog.showMessageBox.bind(dialog)
    Object.assign(dialog, {
      showMessageBox: async (...args: unknown[]): Promise<unknown> => {
        parents.push(args[0] === BrowserWindow.getAllWindows()[0])
        const answer: unknown = await Reflect.apply(showMessageBox, undefined, args)
        return answer
      }
    })
    return parents
  })
  return async () => noted.jsonValue()
}

test('listens only once the user agreed, and not on a port another program has', async ({
  twin
}) => {
  const { app, page, userDataDir } = twin
  const parents = await watchParents(app)
  await queueDialog(app, 'showMessageBox', 'cancel')
  expect(await configure(page, { enabled: true })).toEqual({ state: 'off', isCancelled: true })
  expect(await parents(), "whether each question is the window's own").toEqual([true])
  expect(existsSync(settingsFile(userDataDir))).toBe(false)
  const without = await socketsOf(app)

  const { port } = await enableMcp(twin)
  const own = `127.0.0.1:${String(port)}`
  expect(without).not.toContain(own)
  expect(await socketsOf(app)).toEqual(new Set([...without, own]))
  // Only these two of the settings, as the file has the key
  const settings: unknown = JSON.parse(readFileSync(settingsFile(userDataDir), 'utf8'))
  const [pid, createdAt] = await app.evaluate(() => [process.pid, process.getCreationTime()])
  expect(createdAt).toBeGreaterThan(0)
  expect(field(settings, 'pid')).toBe(pid)
  expect(field(settings, 'pidCreatedAt')).toBe(Math.floor(createdAt ?? 0))

  expect(await configure(page, { enabled: false })).toEqual({ state: 'off' })
  const other = createServer()
  try {
    other.listen(port, '127.0.0.1')
    await once(other, 'listening')
    await queueDialog(app, 'showMessageBox', 'confirm')
    expect(await configure(page, { enabled: true })).toEqual({ state: 'port-in-use' })
    expect(await socketsOf(app)).toEqual(without)

    const moved = accessOf(await configure(page, { newPort: true }), userDataDir)
    expect(moved.port).not.toBe(port)
    expect(moved.url).toBe(`http://127.0.0.1:${String(moved.port)}/mcp`)
    expect(await statusFor(moved.url, moved.key)).toBe(200)
  } finally {
    other.close()
  }
})

const STATE = { tool: 'get_studio_state', args: {} } as const

const kindOf = ({ isError, value }: ToolAnswer): string =>
  isError ? textAt(value, 'kind') : 'answered'

/**
What a call gets now, or that nothing listens yet
*/
async function attempt(access: { url: string; key: string }): Promise<string> {
  try {
    return kindOf(await callOnce(access, STATE))
  } catch (error) {
    if (isRecord(error) && error['code'] === 'ECONNREFUSED') return 'no server'
    throw error
  }
}

test('comes back on its port without asking, and lets in only the newest key', async ({ twin }) => {
  const { app, page, userDataDir } = twin
  const first = await enableMcp(twin)
  const parents = await watchParents(app)
  await queueDialog(app, 'showMessageBox', 'cancel')
  const kept = { state: 'listening', url: first.url, isCancelled: true }
  expect(await configure(page, { newKey: true })).toEqual(kept)
  expect(readSettingsFile(userDataDir).key === first.key, 'the key is the old one').toBe(true)
  expect(await statusFor(first.url, first.key)).toBe(200)

  await queueDialog(app, 'showMessageBox', 'confirm')
  const status = await configure(page, { newKey: true })
  expect(await parents(), "whether each question is the window's own").toEqual([true, true])
  const access = accessOf(status, userDataDir)
  expect(access.port).toBe(first.port)
  expect([await statusFor(access.url, first.key), await statusFor(access.url, access.key)]).toEqual(
    [401, 200]
  )
  const closed = app.waitForEvent('close')
  await page.getByTestId('title-bar-close').click()
  await closed

  // Calls all through the start. Whether one falls between the first listening and the page's
  // readiness is up to the machine, so the count is printed, not checked: the queue's own tests
  // have the certain proof. Whatever comes, no call is answered and then refused.
  const answers: string[] = []
  const starting = { isOver: false }
  const start = async (): Promise<LaunchedApp> => {
    try {
      return await launchTwin({ userDataDir })
    } finally {
      starting.isOver = true
    }
  }
  const launching = start()
  while (!starting.isOver) answers.push(await attempt(access))
  const next = await launching
  try {
    await stubDialogs(next.app)
    await expect.poll(async () => attempt(access)).toBe('answered')
    expect(await next.page.evaluate(async () => globalThis.api.mcp.status())).toEqual(status)
    expect(await dialogCalls(next.app)).toEqual([])
    const order = ['no server', 'not-ready', 'answered']
    const counts = order.map(
      (kind) => `${kind} ${String(answers.filter((answer) => answer === kind).length)}`
    )
    process.stdout.write(`calls during the start: ${counts.join(', ')}\n`)
    expect(answers).toEqual(
      answers.toSorted((left, right) => order.indexOf(left) - order.indexOf(right))
    )
    expect(answers.filter((answer) => !order.includes(answer))).toEqual([])
  } finally {
    await teardown(next.app)
  }
})

/**
Has main leave the page's next request for the project's plugin list without an answer; returns
the wait for that request
*/
async function holdPluginList(app: ElectronApplication): Promise<() => Promise<void>> {
  const held = await app.evaluateHandle(({ ipcMain }, channel) => {
    const asked = Promise.withResolvers<undefined>()
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async () => {
      asked.resolve(undefined)
      return new Promise(() => {
        // Never answered: the page that asked is gone before anything could be
      })
    })
    return asked
  }, IPC_CHANNELS.PLUGIN_LIST)
  return async () => {
    await held.evaluate(async ({ promise }) => promise)
  }
}

test('fails the call a reload cuts off, and takes none until the page is back', async ({
  twin
}) => {
  const { app, page } = twin
  await loadFixtureProject(app, page)
  const access = await enableMcp(twin)
  const list = { tool: 'list_project_plugins', args: {} } as const
  expect(kindOf(await callOnce(access, list))).toBe('answered')

  const listAsked = await holdPluginList(app)
  const running = callOnce(access, list)
  await listAsked()
  // With its scripts off the new page can never say that it is ready, however fast it loads
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setScriptExecutionDisabled', { value: true })
  await page.reload()
  const cut = await running
  expect(kindOf(cut)).toBe('not-ready')
  expect(textAt(cut.value, 'message')).toContain('while the call ran: outcome unknown')
  const early = await callOnce(access, STATE)
  expect(kindOf(early)).toBe('not-ready')
  expect(textAt(early.value, 'message')).toContain('not ready to run tools')

  await cdp.send('Emulation.setScriptExecutionDisabled', { value: false })
  await page.reload()
  await expect.poll(async () => attempt(access)).toBe('answered')
})
