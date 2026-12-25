// Saves asked for by a client of the MCP server, each held against the file on disk. A save replaces
// only the file its tab last read or saved, as that left it; any other is refused, with the kind of
// reason, without a question to the user and without a word of the file that stood in the way.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Page } from '@playwright/test'
import type { PersistedKey } from '../../src/renderer/src/stores/persist'
import type { FileBase, SaveResult } from '../../src/shared/ipc-types'
import type { McpEditOperation, McpToolRequest } from '../../src/shared/mcp-tools'
import { fixturePath } from '../../tests/helpers/fixture-project'
import {
  dialogCalls,
  expect,
  field,
  fixtureProjectFor,
  flushSavedState,
  holdMessageBox,
  loadFixtureProject,
  openProject,
  pluginsDirectory,
  queueDialog,
  restoreV160Profile,
  save,
  savedTabs,
  settle,
  test,
  type LaunchedApp
} from '../fixtures/app'
import {
  callTool,
  changedFiles,
  connectClient,
  enableMcp,
  listAt,
  projectManifest,
  sha256,
  textAt,
  toolAnswer
} from '../fixtures/mcp'

const PLUGIN_KEY: PersistedKey = 'mz-plugin-studio-plugin'
const NAME = 'Saved_By_A_Client'
const BROKEN = 'let broken = ;'

// What another program wrote: no line of it may reach a client
const FOREIGN = '// Only the disk has this remark\nconst onlyOnDisk = 1\n'

const HERE = 'here'
const IN_DOM = 'tests/dom/mcp-save.test.ts'

// Every state a save can find its tab and file in, and where its outcome is proven
const STATES = {
  'the tab is not open': IN_DOM,
  'no project is open': IN_DOM,
  'the plugin has no name': IN_DOM,
  'nobody confirmed writing the file anew': IN_DOM,
  'no code can be built': IN_DOM,
  'no file is there': HERE,
  'the file is as the tab left it': HERE,
  'the file is not the one of the tab': HERE,
  'the file changed': HERE,
  'the tab cannot tell whether the file changed': HERE,
  'the new code would break the file': HERE,
  'the user edits the tab during the save': IN_DOM,
  'the user is being asked about the same file': HERE,
  'the app quits during the save': 'tests/integration/save-guard.test.ts'
} as const

type State = keyof typeof STATES

const covered = new Set<
  { [K in State]: (typeof STATES)[K] extends typeof HERE ? K : never }[State]
>()

/**
Prints how many states this file covered, and where to look for those it leaves to others
*/
function printCovered(): void {
  const elsewhere = Object.entries(STATES).filter(([, place]) => place !== HERE)
  const places = Map.groupBy(elsewhere, ([, place]) => place)
    .entries()
    .map(([place, states]) => `${place}: ${states.map(([state]) => state).join(', ')}`)
  process.stdout.write(
    `save states covered ${String(covered.size)} / ${String(Object.keys(STATES).length)}; ` +
      `not here but in ${places.toArray().join('; in ')}\n`
  )
  expect(covered.size).toBeGreaterThan(0)
}

interface Session {
  twin: LaunchedApp
  client: Client
  project: string
}

const connect = async (twin: LaunchedApp, project: string): Promise<Session> => ({
  twin,
  client: await connectClient(await enableMcp(twin)),
  project
})

/**
What a tool that has to work answers
*/
async function call({ client }: Session, request: McpToolRequest): Promise<unknown> {
  const { isError, value } = await callTool(client, request)
  expect(isError ? value : 'no refusal', request.tool).toBe('no refusal')
  return value
}

const createPlugin = async (session: Session): Promise<string> =>
  textAt(await call(session, { tool: 'create_plugin', args: { meta: { name: NAME } } }), 'tabId')

const openFile = async (session: Session, filename: string): Promise<string> =>
  textAt(await call(session, { tool: 'open_project_plugin', args: { filename } }), 'tabId')

async function edit(session: Session, tabId: string, operation: McpEditOperation): Promise<void> {
  await call(session, { tool: 'edit_plugin', args: { tabId, operations: [operation] } })
}

const describeAs = (description: string): McpEditOperation => ({
  op: 'updateMeta',
  changes: { description }
})

const fileOf = ({ project }: Session, name: string): string =>
  path.join(pluginsDirectory(project), `${name}.js`)

/**
What a save can change: the files, what the tab knows of its own, and what the user sees
*/
async function situation(
  { twin: { app, page }, project }: Session,
  tabId: string
): Promise<{
  files: ReturnType<typeof projectManifest>
  dirty: unknown
  base: unknown
  dialogs: number
  toasts: string[]
}> {
  await flushSavedState(page)
  const { tabs } = await savedTabs(page, PLUGIN_KEY)
  const tab = tabs.get(tabId)
  const { length: dialogs } = await dialogCalls(app)
  return {
    files: projectManifest(project),
    dirty: field(tab, 'dirty'),
    base: field(tab, 'base'),
    dialogs,
    toasts: await page.getByTestId('toast-viewport').locator(':scope > *').allTextContents()
  }
}

/**
Has a client save the tab, and gives all that it got for it beside what the save changed. A message
to the user that was there before counts as changed when it names the tab's file: it is the new one.
*/
async function saveByClient(
  session: Session,
  tabId: string,
  file = 'no file'
): Promise<{ raw: unknown; base: unknown; dirty: unknown; changed: object }> {
  const before = await situation(session, tabId)
  const raw: unknown = await session.client.callTool({ name: 'save_plugin', arguments: { tabId } })
  const after = await situation(session, tabId)
  return {
    raw,
    base: before.base,
    dirty: before.dirty,
    changed: {
      writes: changedFiles(before.files, after.files),
      dirty: after.dirty,
      base: after.base,
      dialogs: after.dialogs - before.dialogs,
      toasts: after.toasts.filter(
        (toast) => toast.includes(` ${file}`) || !before.toasts.includes(toast)
      )
    }
  }
}

/**
Has a client save the tab into `<name>.js`, which must then hold the code the tab stands for, and
the user must have one message about it
*/
async function expectSaved(session: Session, tabId: string, name: string): Promise<void> {
  const file = fileOf(session, name)
  const code = await call(session, { tool: 'generate_code', args: { tabId } })
  const { raw, dirty, changed } = await saveByClient(session, tabId, `${name}.js`)
  expect(toolAnswer(raw)).toStrictEqual({
    isError: false,
    value: { file, dirtyAfter: false }
  })
  const written = sha256(file)
  expect(written).toBe(textAt(code, 'sha256'))
  expect(changed).toStrictEqual({
    writes: [`js/plugins/${name}.js`],
    dirty: false,
    base: { path: file, sha256: written },
    dialogs: 0,
    toasts: [
      dirty === true
        ? `A connected program saved ${name}.js, including any unsaved changes you had made.`
        : `A connected program saved ${name}.js.`
    ]
  })
}

/**
Has a client ask for a save that must be refused as `kind` and leave everything as it was. Gives
all that the client got, and the file the tab knew before and knows still.
*/
async function expectRefused(
  session: Session,
  tabId: string,
  kind: string
): Promise<{ raw: unknown; base: unknown }> {
  const { raw, base, changed } = await saveByClient(session, tabId)
  const { isError, value } = toolAnswer(raw)
  expect({ isError, value }).toStrictEqual({
    isError: true,
    value: { kind, message: expect.stringContaining('was not written') as unknown }
  })
  expect(changed).toStrictEqual({ writes: [], dirty: true, base, dialogs: 0, toasts: [] })
  return { raw, base }
}

/**
Checks that nothing of `FOREIGN`, the file on disk, is anywhere in what the client got
*/
function expectNothingOfTheDisk(raw: unknown): void {
  const sent = JSON.stringify(raw)
  expect(sent).toContain('was not written')
  const lines = FOREIGN.split('\n').filter(Boolean)
  expect(lines.length).toBeGreaterThan(0)
  expect(['diskText', ...lines].filter((part) => sent.includes(part))).toEqual([])
}

/**
Main's own answer to the page for a save over the file `<name>.js` that is not as `base` says
*/
const refusedByMain = async (
  { twin: { page }, project }: Session,
  name: string,
  base: FileBase
): Promise<SaveResult> =>
  page.evaluate(
    async (asked) =>
      globalThis.api.plugin.save(asked.project, asked.filename, '// Nothing', { base: asked.base }),
    { project, filename: `${name}.js`, base }
  )

test.afterAll(printCovered)

test('writes a new file and its own again, but no code that would break it', async ({ twin }) => {
  const session = await connect(twin, await loadFixtureProject(twin.app, twin.page))
  const file = fileOf(session, NAME)
  const tabId = await createPlugin(session)
  expect(existsSync(file)).toBe(false)
  await expectSaved(session, tabId, NAME)
  covered.add('no file is there')

  const first = sha256(file)
  await edit(session, tabId, describeAs('Second'))
  await expectSaved(session, tabId, NAME)
  expect(sha256(file)).not.toBe(first)
  // A file the studio only read keeps every byte
  const read = await openFile(session, 'Fixture_HandWritten_CRLF.js')
  await expectSaved(session, read, 'Fixture_HandWritten_CRLF')
  const tracked = readFileSync(fixturePath('js', 'plugins', 'Fixture_HandWritten_CRLF.js'))
  expect(readFileSync(fileOf(session, 'Fixture_HandWritten_CRLF')).equals(tracked)).toBe(true)
  covered.add('the file is as the tab left it')

  await edit(session, tabId, { op: 'setCustomCode', code: BROKEN })
  const { raw } = await expectRefused(session, tabId, 'would-break')
  // The line it names is the one at fault
  const [, line] =
    /at line (\d+) of the new code/.exec(textAt(toolAnswer(raw).value, 'message')) ?? []
  const window = { fromLine: Number(line), lineCount: 1 }
  const faulty = await call(session, { tool: 'generate_code', args: { tabId, window } })
  expect(textAt(faulty, 'window', 'text')).toContain(BROKEN)
  await edit(session, tabId, { op: 'setCustomCode', code: 'let repaired = 1' })
  await expectSaved(session, tabId, NAME)
  covered.add('the new code would break the file')
})

test('leaves a file the tab does not know, and tells the client nothing of its text', async ({
  twin
}) => {
  const session = await connect(twin, await loadFixtureProject(twin.app, twin.page))
  const other = fileOf(session, NAME)
  writeFileSync(other, FOREIGN)
  const made = await createPlugin(session)
  const unrelated = await expectRefused(session, made, 'exists-unrelated')
  expect(unrelated.base).toBeUndefined()
  expectNothingOfTheDisk(unrelated.raw)
  // Though main sends the page all of it, asked for a tab of another file
  const known = fileOf(session, 'Fixture_HandWritten')
  const base = { path: known, sha256: sha256(known) }
  expect(await refusedByMain(session, NAME, base)).toMatchObject({
    conflict: 'exists-unrelated',
    diskText: FOREIGN
  })
  await expectRefused(session, made, 'exists-unrelated')
  expect(readFileSync(other, 'utf8')).toBe(FOREIGN)
  // Under another name it has a file of its own
  await edit(session, made, { op: 'updateMeta', changes: { name: `${NAME}_2` } })
  await expectSaved(session, made, `${NAME}_2`)
  covered.add('the file is not the one of the tab')

  const original = readFileSync(known)
  const read = await openFile(session, 'Fixture_HandWritten.js')
  await edit(session, read, describeAs('Not saved yet'))
  writeFileSync(known, FOREIGN)
  const changed = await expectRefused(session, read, 'changed-on-disk')
  expect(changed.base).toStrictEqual(base)
  expectNothingOfTheDisk(changed.raw)
  expect(await refusedByMain(session, 'Fixture_HandWritten', base)).toMatchObject({
    conflict: 'changed-on-disk',
    diskText: FOREIGN
  })
  await expectRefused(session, read, 'changed-on-disk')
  expect(readFileSync(known, 'utf8')).toBe(FOREIGN)
  // The tab still goes by the bytes it read, so with those back the save goes through
  writeFileSync(known, original)
  await expectSaved(session, read, 'Fixture_HandWritten')
  covered.add('the file changed')
})

test('leaves a file it only knows the path of, after an update of the app', async ({ twin }) => {
  const { app, page } = twin
  // The earlier version kept where a tab was saved, not what it wrote there
  const project = await restoreV160Profile(twin, [PLUGIN_KEY])
  await openProject(app, page, project)
  const session = await connect(twin, project)
  const name = 'Synthetic_Tool'
  const file = fileOf(session, name)
  writeFileSync(file, FOREIGN)
  const state = await call(session, { tool: 'get_studio_state', args: {} })
  const tab = listAt(state, 'tabs').find((open) => field(open, 'name') === name)
  const tabId = textAt(tab, 'tabId')
  await edit(session, tabId, describeAs('Not saved yet'))
  const { raw, base } = await expectRefused(session, tabId, 'unconfirmed')
  expect(field(base, 'sha256')).toBeNull()
  expect(path.relative(textAt(base, 'path'), file)).toBe('')
  expectNothingOfTheDisk(raw)
  await expectRefused(session, tabId, 'unconfirmed')
  expect(readFileSync(file, 'utf8')).toBe(FOREIGN)
  covered.add('the tab cannot tell whether the file changed')
})

// The user presses Ctrl+S on code that does not compile and is asked. Before the answer a client
// corrects that code and saves it, which nothing stands against: the file is still the tab's own.
test('is not undone by the answer to a question asked before it', async ({ twin }) => {
  const { app, page } = twin
  const session = await connect(twin, await loadFixtureProject(app, page))
  const file = fileOf(session, NAME)
  const tabId = await createPlugin(session)
  await expectSaved(session, tabId, NAME)
  await edit(session, tabId, { op: 'setCustomCode', code: BROKEN })
  await page.getByTestId('plugin-tab').click()
  const { length: earlier } = await dialogCalls(app)

  const question = await holdMessageBox(app)
  const overwrite = 1
  await queueDialog(app, 'showMessageBox', overwrite)
  await queueDialog(app, 'showMessageBox', 'cancel')
  await save(page)
  await question.opened()
  await edit(session, tabId, { op: 'setCustomCode', code: 'let repaired = 1' })
  await expectSaved(session, tabId, NAME)
  const repaired = sha256(file)

  await question.release()
  await expect.poll(async () => dialogCalls(app)).toHaveLength(earlier + 2)
  await settle(page)
  const calls = await dialogCalls(app)
  const [first, second, ...more] = calls.slice(earlier).map(({ options }) => options)
  expect(textAt(first, 'message')).toContain('Saving would stop')
  expect(listAt(first, 'buttons')[overwrite]).toBe('Overwrite')
  expect(textAt(second, 'message')).toContain('has changed on disk since')
  expect(more).toEqual([])
  expect(sha256(file)).toBe(repaired)
  // The tab knows the file the client wrote, not the one the user was asked about
  const { dirty, base } = await situation(session, tabId)
  expect({ dirty, base }).toStrictEqual({ dirty: false, base: { path: file, sha256: repaired } })
  covered.add('the user is being asked about the same file')
})

/**
Lets the page lose the focus with its window. Playwright has every page believe that it has the
focus; a session that turns this on and off again ends it, for as long as it is attached.
*/
async function endFocusEmulation(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false })
}

/**
Whether the page has the focus, and whether the time of each message shown runs or waits
*/
const messageTimes = async (page: Page): Promise<{ isFocused: boolean; times: string[] }> =>
  page.evaluate(() => {
    const { document, CSSAnimation } = globalThis
    const bars = document
      .getAnimations()
      .filter((shown) => shown instanceof CSSAnimation && shown.animationName === 'progress-shrink')
    return { isFocused: document.hasFocus(), times: bars.map(({ playState }) => playState) }
  })

// Only where the test has the screen to itself: Windows decides which program may take the focus
if (process.platform === 'linux') {
  test('has its message wait until the user is back in the window', async ({ twin }) => {
    const { app, page } = twin
    const session = await connect(twin, await loadFixtureProject(app, page))
    const tabId = await createPlugin(session)
    await endFocusEmulation(page)

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.blur()
    })
    await expect.poll(async () => messageTimes(page)).toEqual({ isFocused: false, times: [] })
    await expectSaved(session, tabId, NAME)
    await expect
      .poll(async () => messageTimes(page))
      .toEqual({ isFocused: false, times: ['paused'] })

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.focus()
    })
    await expect
      .poll(async () => messageTimes(page))
      .toEqual({ isFocused: true, times: ['running'] })
  })
}

/**
The project folder the studio has open
*/
const openFolder = async (session: Session): Promise<string> =>
  textAt(await call(session, { tool: 'get_studio_state', args: {} }), 'project', 'path')

/**
Asks the studio to open `folder`, which it does when it `isThere` and refuses with a message when not
*/
async function chooseFolder(session: Session, folder: string, isThere: boolean): Promise<void> {
  const { app, page } = session.twin
  await openProject(app, page, folder, { expectLoaded: false })
  if (isThere) {
    await expect.poll(async () => openFolder(session)).toBe(folder)
  } else {
    await expect(page.getByTestId('toast-viewport')).toContainText(folder)
    await settle(page)
  }
}

test('takes a project folder in another letter case for what the system says it is', async ({
  twin
}) => {
  const { app, page } = twin
  const project = await fixtureProjectFor(app)
  await openProject(app, page, project)
  const session = await connect(twin, project)
  const tabId = await openFile(session, 'Fixture_HandWritten.js')
  await edit(session, tabId, describeAs('Saved through the other name'))
  const before = projectManifest(project)

  // The same folder where letter case does not count, and none at all where it does
  const isSame = process.platform === 'win32'
  const recased = path.join(path.dirname(project), path.basename(project).toUpperCase())
  expect(recased).not.toBe(project)
  expect(existsSync(recased)).toBe(isSame)
  await chooseFolder(session, recased, isSame)
  expect(await openFolder(session)).toBe(isSame ? recased : project)
  expect(changedFiles(before, projectManifest(project))).toEqual([])
  process.stdout.write(
    `project folder in another letter case: ${isSame ? 'opened, the same one' : 'refused, not there'}\n`
  )

  // The tab read its file under the first name, and saves it under the one now open
  const saved = await call(session, { tool: 'save_plugin', args: { tabId } })
  const file = fileOf(session, 'Fixture_HandWritten')
  expect(field(saved, 'dirtyAfter')).toBe(false)
  expect(path.relative(textAt(saved, 'file'), file)).toBe('')
  expect(readFileSync(file, 'utf8')).toContain('Saved through the other name')
  expect(changedFiles(before, projectManifest(project))).toEqual([
    'js/plugins/Fixture_HandWritten.js'
  ])
  expect(existsSync(recased)).toBe(isSame)
  covered.add('the file is as the tab left it')
})
