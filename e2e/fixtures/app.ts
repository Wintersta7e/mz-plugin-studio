// The only module that launches the app. Plain functions, callable outside a Playwright test,
// wrapped below as the `twin` and `release` fixtures: a fresh profile per launch, native dialogs
// answered from per-method queues (twin), and a bounded teardown that kills the process tree
// before deleting files.
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import {
  _electron,
  test as base,
  expect,
  type Browser,
  type BrowserType,
  type CDPSession,
  type ElectronApplication,
  type JSHandle,
  type Locator,
  type Page,
  type TestInfo
} from '@playwright/test'
import type {
  BaseWindow,
  MessageBoxOptions,
  MessageBoxSyncOptions,
  OpenDialogOptions,
  SaveDialogOptions
} from 'electron'
import type { API } from '../../src/shared/ipc-types'
import { APP_PAGE_URL } from '../../src/shared/app-origin'
import type { PersistedKey } from '../../src/renderer/src/stores/persist'
import { copyFixtureProject } from '../../tests/helpers/fixture-project'
import { PERSISTED_KEYS, readPayloads } from '../../tests/helpers/persisted-payloads'
import {
  isRunning,
  killTree,
  removeDirectory,
  TEARDOWN_BOUND_MS,
  type TeardownOptions
} from './teardown'
import type { Theme } from '../visual/states'

export { isWithin, TEARDOWN_BOUND_MS } from './teardown'

export interface Artifacts {
  release: string
  twin: string
  // Each build's fuse wire as the prepare step read it
  releaseWire: Record<string, unknown>
  twinWire: Record<string, unknown>
}

export interface LaunchedApp {
  app: ElectronApplication
  page: Page
  userDataDir: string
  pageErrors: string[]
  failedRequests: string[]
}

/**
One event of a raw DevTools protocol connection; `sessionId` names the attached target
*/
export interface CdpEvent {
  method: string
  params: Record<string, unknown>
  sessionId?: string
}

/**
A DevTools protocol connection of its own, which also sees the targets attached below a page
*/
export interface Cdp {
  send(method: string, params?: object, sessionId?: string): Promise<Record<string, unknown>>
  on(listener: (event: CdpEvent) => void): void
  close(): void
}

export interface LaunchedRelease {
  browser: Browser
  /**
  The main process, from which every other one of the app descends
  */
  pid: number
  /**
  Where the DevTools endpoint listens that the launch asked for; a user's start has none
  */
  devToolsPort: number
  page: Page
  cdp: Cdp
  userDataDir: string
  pageErrors: string[]
  /**
  A fresh copy of the fixture project, deleted at teardown
  */
  fixtureProject(leaf?: string): Promise<string>
  /**
  Kills the process tree, waits for it and only then deletes the launch's directories
  */
  close(): Promise<void>
}

export type DialogMethod =
  'showOpenDialog' | 'showSaveDialog' | 'showMessageBox' | 'showMessageBoxSync'

/**
A message-box answer: the box's cancelId, the one other button of two, or a button index
*/
export type ButtonAnswer = 'cancel' | 'confirm' | number

export interface DialogAnswers {
  showOpenDialog: { canceled: boolean; filePaths: string[] }
  showSaveDialog: { canceled: boolean; filePath?: string }
  showMessageBox: ButtonAnswer
  showMessageBoxSync: ButtonAnswer
}

// The options each dialog method takes, as Electron types them
interface DialogOptions {
  showOpenDialog: OpenDialogOptions
  showSaveDialog: SaveDialogOptions
  showMessageBox: MessageBoxOptions
  showMessageBoxSync: MessageBoxSyncOptions
}

/**
One recorded dialog call: its method and the options the app passed it
*/
export type DialogCall = {
  [M in DialogMethod]: { method: M; options: DialogOptions[M]; error?: string }
}[DialogMethod]

/**
A file written in the main process just before the dialog answers
*/
export interface WriteBefore {
  path: string
  content: string
}

// One queued answer of the dialog stub
interface QueuedAnswer {
  answer: unknown
  writeBefore: WriteBefore | undefined
}

// The dialog stub's queues and records, kept in the main process
interface DialogState {
  queues: Partial<Record<DialogMethod, QueuedAnswer[]>>
  calls: DialogCall[]
  uncaught: string[]
}

declare global {
  // The preload script's bridge, as callbacks evaluated in the renderer see it
  var api: API
  // The dialog stub's state, as callbacks evaluated in the main process see it
  var e2eDialogs: DialogState | undefined
}

// No host name resolves, so the app runs as it would with no network
export const OFFLINE_ARGS = ['--host-resolver-rules=MAP * ~NOTFOUND']

// Fixed arguments of every twin launch
export const TWIN_ARGS = [
  '--force-device-scale-factor=1',
  '--force-prefers-reduced-motion',
  ...OFFLINE_ARGS
]

// Main-process global holding the dialog stub's queues and records
const DIALOG_STATE = 'e2eDialogs' satisfies keyof typeof globalThis

interface Launch {
  userDataDir: string
  // Removed at teardown, after the process tree is gone
  directories: string[]
  done: boolean
  // Held from the launch on: Playwright stops answering `app.process()` once the app closed
  child: ChildProcess
}

const launches = new Map<ElectronApplication, Launch>()

/**
True for any object, so parsed JSON can be read key by key
*/
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
True for any array, whose items are then read as unknown
*/
export function isList(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

/**
The value under `key` when `value` is an object, else undefined
*/
export function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined
}

/**
The one item of `items`; throws when it holds none or more than one
*/
export function only<T>(items: readonly T[]): T {
  const [item, ...rest] = items
  if (item === undefined || rest.length > 0) {
    throw new Error(`expected one item, got ${String(items.length)}`)
  }
  return item
}

/**
Reads the manifest `npm run e2e:prepare` writes, from the repository root
*/
export function readArtifacts(): Artifacts {
  const manifest = path.join(process.cwd(), 'dist', 'e2e-artifacts.json')
  if (!existsSync(manifest)) {
    throw new Error(`no ${manifest}: run npm run e2e:prepare first`)
  }
  const parsed: unknown = JSON.parse(readFileSync(manifest, 'utf8'))
  const release = field(parsed, 'release')
  const twin = field(parsed, 'twin')
  const releaseWire = field(parsed, 'releaseWire')
  const twinWire = field(parsed, 'twinWire')
  if (
    typeof release !== 'string' ||
    typeof twin !== 'string' ||
    !isRecord(releaseWire) ||
    !isRecord(twinWire)
  ) {
    throw new Error(`${manifest} is not an artifact manifest: run npm run e2e:prepare again`)
  }
  return { release, twin, releaseWire, twinWire }
}

/**
The run's temp root, created by the global setup
*/
export function runRoot(): string {
  const { E2E_RUN_ROOT: root = '' } = process.env
  if (root === '')
    throw new Error('E2E_RUN_ROOT is unset: run the suite through its Playwright config')
  return root
}

/**
The folders of the release and twin builds: a live process started from either is the app's
*/
export function appDirectories(): string[] {
  const { release, twin } = readArtifacts()
  return [path.dirname(release), path.dirname(twin)]
}

// What a refused folder removal names as its holders
const teardownOptions = (): TeardownOptions => ({ appDirectories: appDirectories() })

/**
The environment every app is started with. On Linux the app's single-instance lock keeps its
socket in a folder under TMPDIR, which a killed app leaves behind: the run's root takes it along
*/
function appEnvironment(): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] => entry[1] !== undefined
  )
  return { ...Object.fromEntries(inherited), TMPDIR: runRoot() }
}

/**
Waits until the window shows the page at `url`: the first start on a profile opens the page that
takes over an earlier version's saved state before the app's own
*/
async function waitForPage(page: Page, url: string = APP_PAGE_URL): Promise<void> {
  await page.waitForURL(url, { waitUntil: 'commit' })
  await page.waitForLoadState('domcontentloaded')
}

export async function launchTwin(
  options: { userDataDir?: string; args?: string[] } = {}
): Promise<LaunchedApp> {
  const { twin } = readArtifacts()
  const directories: string[] = []
  let userDataDirectory = options.userDataDir
  if (userDataDirectory === undefined) {
    userDataDirectory = mkdtempSync(path.join(runRoot(), 'profile-'))
    directories.push(userDataDirectory)
  }
  let app: ElectronApplication
  try {
    app = await _electron.launch({
      executablePath: twin,
      args: [`--user-data-dir=${userDataDirectory}`, ...TWIN_ARGS, ...(options.args ?? [])],
      env: appEnvironment(),
      chromiumSandbox: true
    })
  } catch (error) {
    for (const directory of directories) rmSync(directory, { recursive: true, force: true })
    throw error
  }
  launches.set(app, {
    userDataDir: userDataDirectory,
    directories,
    done: false,
    child: app.process()
  })

  const pageErrors: string[] = []
  const failedRequests: string[] = []
  const watched = new WeakSet<Page>()
  const watch = (page: Page): void => {
    if (watched.has(page)) return
    watched.add(page)
    page.on('pageerror', (error) => {
      pageErrors.push(error.message)
    })
    page.on('requestfailed', (request) => {
      failedRequests.push(`${request.url()}: ${request.failure()?.errorText ?? 'failed'}`)
    })
  }
  app.on('window', watch)
  for (const page of app.windows()) watch(page)
  await app.context().tracing.start({ screenshots: true, snapshots: true })
  const page = await app.firstWindow()
  watch(page)
  await waitForPage(page)
  return { app, page, userDataDir: userDataDirectory, pageErrors, failedRequests }
}

/**
Replaces the main process's native dialogs with stubs answering from per-method queues. The
app calls `dialog.<method>` at call time, so replacing the module's properties reaches it.
*/
export async function stubDialogs(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }, key) => {
    // Declared here: the callback runs in the main process and reaches nothing of this module.
    // Callers pass (window, options) or (options): the options come last
    type DialogArgs<O> = [window: BaseWindow, options: O] | [options: O]
    type BoxOptions = MessageBoxOptions | MessageBoxSyncOptions
    const state: DialogState = { queues: {}, calls: [], uncaught: [] }
    Reflect.set(globalThis, key, state)
    const fs = process.getBuiltinModule('node:fs')

    const optionsOf = <O>(args: DialogArgs<O>): O => (args.length === 2 ? args[1] : args[0])
    const answer = (call: DialogCall, resolve = (raw: unknown): unknown => raw): unknown => {
      try {
        const entry = state.queues[call.method]?.shift()
        if (entry === undefined) throw new Error(`e2e dialog stub: empty queue for ${call.method}`)
        const value = resolve(entry.answer)
        if (entry.writeBefore) fs.writeFileSync(entry.writeBefore.path, entry.writeBefore.content)
        state.calls.push(call)
        return value
      } catch (error) {
        state.calls.push({ ...call, error: String(error) })
        throw error
      }
    }
    const button =
      (method: DialogMethod, options: BoxOptions) =>
      (raw: unknown): number => {
        if (typeof raw === 'number') return raw
        const { buttons = [], cancelId } = options
        if (cancelId === undefined) {
          throw new Error(`e2e dialog stub: ${method} answered ${String(raw)}, but has no cancelId`)
        }
        if (raw === 'cancel') return cancelId
        if (buttons.length !== 2) {
          throw new Error(
            `e2e dialog stub: ${method} confirmed with ${String(buttons.length)} buttons, not 2`
          )
        }
        return cancelId === 0 ? 1 : 0
      }

    // A throwing answer rejects the returned promise
    Object.assign(dialog, {
      showOpenDialog: async (...args: DialogArgs<OpenDialogOptions>) =>
        Promise.try(() => answer({ method: 'showOpenDialog', options: optionsOf(args) })),
      showSaveDialog: async (...args: DialogArgs<SaveDialogOptions>) =>
        Promise.try(() => answer({ method: 'showSaveDialog', options: optionsOf(args) })),
      showMessageBox: async (...args: DialogArgs<MessageBoxOptions>) =>
        Promise.try(() => {
          const options = optionsOf(args)
          return {
            response: answer(
              { method: 'showMessageBox', options },
              button('showMessageBox', options)
            ),
            checkboxChecked: false
          }
        }),
      showMessageBoxSync: (...args: DialogArgs<MessageBoxSyncOptions>) => {
        const options = optionsOf(args)
        return answer(
          { method: 'showMessageBoxSync', options },
          button('showMessageBoxSync', options)
        )
      }
    })
    // Recorded instead of Electron's own error box
    process.on('uncaughtException', (error) => {
      state.uncaught.push(String(error.stack ?? error))
    })
  }, DIALOG_STATE)
}

export async function queueDialog<M extends DialogMethod>(
  app: ElectronApplication,
  method: M,
  answer: DialogAnswers[M],
  writeBefore?: WriteBefore
): Promise<void> {
  const isQueued = await app.evaluate(
    (_electron, { method, entry }) => {
      const state = globalThis.e2eDialogs
      if (state === undefined) return false
      const queue: QueuedAnswer[] = state.queues[method] ?? []
      queue.push(entry)
      state.queues[method] = queue
      return true
    },
    { method, entry: { answer, writeBefore } }
  )
  if (!isQueued) throw new Error('e2e dialog stub: queueDialog before stubDialogs')
}

/**
Keeps the next message box open until `release`: it is answered from the queue, and counted among
the calls, only then
*/
export async function holdMessageBox(
  app: ElectronApplication
): Promise<{ opened: () => Promise<void>; release: () => Promise<void> }> {
  const held = await app.evaluateHandle(({ dialog }) => {
    const opened = Promise.withResolvers<undefined>()
    const released = Promise.withResolvers<undefined>()
    const showMessageBox = dialog.showMessageBox.bind(dialog)
    Object.assign(dialog, {
      showMessageBox: async (...args: unknown[]): Promise<unknown> => {
        Object.assign(dialog, { showMessageBox })
        opened.resolve(undefined)
        await released.promise
        const answer: unknown = Reflect.apply(showMessageBox, undefined, args)
        return answer
      }
    })
    return { opened, released }
  })
  return {
    opened: async () => {
      await held.evaluate(async ({ opened }) => opened.promise)
    },
    release: async () => {
      await held.evaluate(({ released }) => {
        released.resolve(undefined)
      })
    }
  }
}

export async function dialogCalls(app: ElectronApplication): Promise<DialogCall[]> {
  return app.evaluate(() => globalThis.e2eDialogs?.calls ?? [])
}

/**
Fails naming every dialog method that was called on an empty queue, failed to answer or kept
unused answers, and every uncaught main-process error; then clears them, so each is reported
once.
*/
export async function assertDialogsDrained(app: ElectronApplication): Promise<void> {
  const problems = await app.evaluate(() => {
    const state = globalThis.e2eDialogs
    if (state === undefined) return []
    const found: string[] = []
    for (const { method, error } of state.calls) {
      if (error !== undefined) found.push(`${method}: ${error}`)
    }
    for (const [method, queue] of Object.entries(state.queues)) {
      if (queue.length > 0) found.push(`${method}: ${String(queue.length)} unused answer(s)`)
    }
    for (const error of state.uncaught) found.push(`uncaught in main: ${error}`)
    state.calls = state.calls.filter(({ error }) => error === undefined)
    state.queues = {}
    state.uncaught = []
    return found
  })
  if (problems.length > 0) throw new Error(`e2e dialogs not drained:\n  ${problems.join('\n  ')}`)
}

export async function openProject(
  app: ElectronApplication,
  page: Page,
  projectPath: string,
  { expectLoaded = true }: { expectLoaded?: boolean } = {}
): Promise<void> {
  await queueDialog(app, 'showOpenDialog', { canceled: false, filePaths: [projectPath] })
  await page.getByTestId('open-project').click()
  if (expectLoaded) {
    await expect(page.getByTestId('status-project')).toContainText(projectTitle(projectPath))
  }
}

/**
Waits until the profile keeps `projectPath` as the project folder opened last: main opens a project
before it has saved that list, which the next start on the profile reads
*/
export async function projectKept(userDataDirectory: string, projectPath: string): Promise<void> {
  const file = path.join(userDataDirectory, 'project-roots.json')
  await expect
    .poll(() => {
      if (!existsSync(file)) return
      const kept: unknown = JSON.parse(readFileSync(file, 'utf8'))
      return kept
    })
    .toEqual({ roots: [projectPath] })
}

/**
The game title the status bar shows once the project is open
*/
export function projectTitle(projectPath: string): string {
  const system = path.join(projectPath, 'data', 'System.json')
  const title = field(JSON.parse(readFileSync(system, 'utf8')), 'gameTitle')
  if (typeof title !== 'string') throw new TypeError(`${system} names no game title`)
  return title
}

/**
A fresh copy of the fixture project, deleted at the app's teardown
*/
export async function fixtureProjectFor(app: ElectronApplication, leaf?: string): Promise<string> {
  const launch = launches.get(app)
  if (launch === undefined) throw new Error('fixtureProjectFor: the app was not launched here')
  const project = await copyFixtureProject(leaf)
  launch.directories.push(path.dirname(project))
  return project
}

/**
Opens a fresh copy of the fixture project; the copy is deleted at the app's teardown
*/
export async function loadFixtureProject(
  app: ElectronApplication,
  page: Page,
  leaf?: string
): Promise<string> {
  const project = await fixtureProjectFor(app, leaf)
  await openProject(app, page, project)
  return project
}

export const pluginsDirectory = (project: string): string => path.join(project, 'js', 'plugins')

export const mtimeNs = (file: string): bigint => statSync(file, { bigint: true }).mtimeNs

/**
Lets every window unload without the unsaved-changes prompt, so a reload goes through
*/
export async function allowUnload(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.on('will-prevent-unload', (event) => {
        event.preventDefault()
      })
    }
  })
}

/**
Has the app write the state it saves for its next start now: the page reports itself hidden for
one `visibilitychange`, which the app answers by writing every change it still holds
*/
export async function flushSavedState(page: Page): Promise<void> {
  await page.evaluate(() => {
    const { document } = globalThis
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    try {
      document.dispatchEvent(new Event('visibilitychange'))
    } finally {
      Reflect.deleteProperty(document, 'visibilityState')
    }
  })
}

const SETTINGS_KEY: PersistedKey = 'mz-plugin-studio-settings'

/**
Writes the light theme into the persisted settings and reloads the window
*/
async function useLightTheme({ app, page }: LaunchedApp): Promise<void> {
  // A change the app still holds would be written over the light theme
  await flushSavedState(page)
  const stored = await page.evaluate((key) => localStorage.getItem(key), SETTINGS_KEY)
  // A fresh profile has stored no settings yet: the app reads absent fields as their defaults
  const parsed: unknown = stored === null ? { state: {}, version: 0 } : JSON.parse(stored)
  const settings = isRecord(parsed) ? parsed : {}
  const state = field(settings, 'state')
  const light = { ...settings, state: { ...(isRecord(state) && state), theme: 'light' } }
  await page.evaluate(
    ({ key, value }) => {
      localStorage.setItem(key, value)
    },
    { key: SETTINGS_KEY, value: JSON.stringify(light) }
  )
  await allowUnload(app)
  await page.reload()
  await page.waitForLoadState('domcontentloaded')
}

/**
Switches a fresh app, which starts dark, to `theme`
*/
export async function applyTheme(twin: LaunchedApp, theme: Theme): Promise<void> {
  if (theme === 'light') await useLightTheme(twin)
  await expect(twin.page.locator('html')).toHaveAttribute('data-theme', theme)
}

// The project path the captured profile names
const CAPTURED_PROJECT = '/fixture/mz-project'

/**
Writes the entries `keys` names of the captured 1.6.0 profile, pointed at a fresh copy of the
fixture project, and reloads into them. That release did not keep the text of the files its tabs
were read from. Gives the project, which is not open yet.
*/
export async function restoreV160Profile(
  { app, page }: LaunchedApp,
  keys: readonly PersistedKey[] = PERSISTED_KEYS
): Promise<string> {
  const project = await fixtureProjectFor(app)
  const payloads = readPayloads('v1.6.0')
  const escaped = JSON.stringify(project).slice(1, -1)
  const entries = keys.map((key) => {
    const value = payloads[key]
    if (value === undefined) throw new Error(`no captured value for ${key}`)
    return [key, value.replaceAll(CAPTURED_PROJECT, () => escaped)] as const
  })
  expect(entries.filter(([, value]) => value.includes(escaped)).length).toBeGreaterThan(0)

  // A change the app still holds would be written over the seed
  await flushSavedState(page)
  await page.evaluate((pairs) => {
    for (const [key, value] of pairs) localStorage.setItem(key, value)
  }, entries)
  await allowUnload(app)
  await page.reload()
  return project
}

/**
The open tabs the plugin store saved under `key`: the state of that key, which lists the tabs, and
each listed tab as the key it is saved under holds it
*/
export async function savedTabs(
  page: Page,
  key: string
): Promise<{ state: unknown; tabs: Map<string, unknown> }> {
  const saved = await page.evaluate((own) => {
    const tabKeys = Object.keys(localStorage).filter((stored) => stored.startsWith(`${own}.tab.`))
    return {
      index: localStorage.getItem(own),
      tabs: Object.fromEntries(tabKeys.map((stored) => [stored, localStorage.getItem(stored)]))
    }
  }, key)
  if (saved.index === null) throw new Error(`nothing saved under ${key}`)
  const state = field(JSON.parse(saved.index), 'state')
  const tabIds = field(state, 'tabIds')
  if (!isList(tabIds)) throw new TypeError(`no tab list saved under ${key}`)
  const tabs = new Map<string, unknown>()
  for (const id of tabIds) {
    const raw = typeof id === 'string' ? saved.tabs[`${key}.tab.${id}`] : undefined
    if (typeof id !== 'string' || typeof raw !== 'string') {
      throw new TypeError(`no saved tab for ${String(id)} under ${key}`)
    }
    tabs.set(id, field(JSON.parse(raw), 'tab'))
  }
  return { state, tabs }
}

/**
Waits until the renderer has handled every reply main sent before now: replies travel in
order, so the answer to a later round trip arrives after them. The app drops a save shortcut
pressed while an earlier save is still running.
*/
export async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => globalThis.api.window.isMaximized())
}

export async function save(page: Page): Promise<void> {
  await settle(page)
  await page.keyboard.press('Control+s')
}

/**
Saves and waits until the file's modification time moves past `before`
*/
export async function saveAndWaitForWrite(page: Page, file: string): Promise<void> {
  const before = mtimeNs(file)
  await save(page)
  await expect.poll(() => mtimeNs(file) > before).toBe(true)
}

/**
Opens a new plugin and waits until the previous tab's editor has left the page. That editor
fades out before the new one mounts, the only one on the page meanwhile: text filled into it
is lost when it goes.
*/
export async function newPlugin(page: Page): Promise<void> {
  // The main area holds one view at a time: the active tab's editor or the screen without one.
  // Found by tag, not role: a menu still closing hides the main area from role queries, which
  // then find no view, and the wait below would wait on nothing.
  const views = page.locator('main > *')
  await expect(views, 'the view the new plugin replaces').toHaveCount(1)
  const leaving = await views.elementHandle()
  await page.getByTestId('new-plugin').click()
  // Detached counts as hidden; a fading element at any opacity still counts as visible
  await leaving.waitForElementState('hidden')
}

/**
Waits until the code preview's rendered lines show each of `names`: the preview's text has then
caught up with the last edit, which reaches it after the edit is generated. The editor renders
only the lines in its view, so each name must sit in that view.
*/
export async function previewShows(page: Page, ...names: string[]): Promise<void> {
  const preview = page.getByTestId('code-preview')
  await expect
    .poll(async () => {
      const lines = await preview.evaluate((element) =>
        [...element.querySelectorAll('.view-line')].map((line) => line.textContent)
      )
      const missing = names.filter((name) =>
        lines.every((line) => !new RegExp(String.raw`\b${name}\b`).test(line))
      )
      return missing.length === 0 ? 'shown' : `[${missing.join(', ')}] not in view`
    })
    .toBe('shown')
}

/**
Resolves once every animation that ends has ended: a fading element scanned mid-fade shows a
contrast, and a zooming one measured mid-zoom a size, it never has at rest
*/
export async function animationsSettled(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          animation.playState !== 'running' ||
          animation.effect?.getComputedTiming().iterations === Infinity
      )
  )
}

/**
Lays the page out at `size`, whatever the window's own size. The size holds until the returned
session detaches. A window smaller than `size` shows only part of the page.
*/
export async function layOutAt(
  page: Page,
  size: Readonly<{ width: number; height: number }>
): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    ...size,
    deviceScaleFactor: 1,
    mobile: false
  })
  await expect
    .poll(async () =>
      page.evaluate(() => ({ width: globalThis.innerWidth, height: globalThis.innerHeight }))
    )
    .toEqual(size)
  return cdp
}

/**
Vouches for a test's own text, in the page
*/
export interface TestTrust {
  script(text: string): unknown
  address(url: string): unknown
  /**
  Asks the page for a policy named `name`; throws where the page does not list the name
  */
  makePolicy(name: string): unknown
}

/**
Lets a test put its own text past the page's Trusted Types, to reach the directive behind them.
The policy takes the name of the editor's HTML sanitizer, one the page allows and has not used:
the sanitizer makes its own with the first hover, so a test that calls this shows no hover.
*/
export async function trustTestText(page: Page): Promise<JSHandle<TestTrust>> {
  return page.evaluateHandle((): TestTrust => {
    const factory: unknown = Reflect.get(globalThis, 'trustedTypes')
    const call = (method: string, values: unknown[], target = factory): unknown => {
      const own: unknown =
        typeof target === 'object' && target !== null ? Reflect.get(target, method) : undefined
      if (typeof own !== 'function') throw new TypeError(`no ${method} here`)
      const result: unknown = Reflect.apply(own, target, values)
      return result
    }
    const rules = {
      createScript: (text: string): string => text,
      createScriptURL: (url: string): string => url
    }
    const makePolicy = (name: string): unknown => call('createPolicy', [name, rules])
    const policy = makePolicy('dompurify')
    return {
      script: (text) => call('createScript', [text], policy),
      address: (url) => call('createScriptURL', [url], policy),
      makePolicy
    }
  })
}

/**
Opens the Code tab and types `text` into its editor; returns that editor
*/
export async function typeInCodeTab(page: Page, text: string): Promise<Locator> {
  await page.getByTestId('editor-tab-code').click()
  const editor = page.getByRole('tabpanel').locator('.monaco-editor')
  await editor.click()
  await page.keyboard.type(text)
  return editor
}

// The labels the code editor starts its JavaScript and TypeScript language worker under
const LANGUAGE_WORKER_LABELS = new Set(['typescript', 'javascript'])

/**
The code editor's language workers the page runs, and an assertion message that names every
worker of the page as of `when`. The editor names each worker after the label it asks a worker for.
*/
export async function languageWorkers(
  page: Page,
  when: string
): Promise<{ names: string[]; message: string }> {
  const all = await Promise.all(
    page.workers().map(async (worker) =>
      worker.evaluate(() => {
        const name: unknown = Reflect.get(globalThis, 'name')
        return typeof name === 'string' ? name : ''
      })
    )
  )
  return {
    names: all.filter((name) => LANGUAGE_WORKER_LABELS.has(name)),
    message: `language workers ${when}; workers [${all.join(', ')}]`
  }
}

/**
Opens a project plugin from the Plugin Browser and waits until its tab is the active one
*/
export async function openFromBrowser(page: Page, file: string): Promise<void> {
  const panel = page.getByTestId('plugin-browser-panel')
  if (!(await panel.isVisible())) await page.getByTestId('plugin-browser-toggle').click()
  // A row reads the file name without `.js` first; fixture names are plain word characters
  const row = panel
    .getByTestId('plugin-browser-row')
    .filter({ hasText: new RegExp(String.raw`^${file.replace(/\.js$/, '')}(?!\w)`) })
  await row.click()
  await expect(row).toHaveAttribute('aria-current', 'page')
}

/**
The accessible name of every open tab, in order: the plugin's name, marked when unsaved
*/
export async function tabNames(page: Page): Promise<Element['ariaLabel'][]> {
  return page.getByTestId('plugin-tab').evaluateAll((tabs) => tabs.map((tab) => tab.ariaLabel))
}

/**
Copies the log the app wrote in its profile to `logPath`
*/
function copyLog(userDataDirectory: string, logPath: string): void {
  try {
    copyFileSync(path.join(userDataDirectory, 'logs', 'main.log'), logPath)
  } catch {
    // No log was written, or it cannot be read: a teardown goes on without it
  }
}

/**
Asserts the dialogs drained, lets the app close with its unload prompts answered "leave",
bounded, then kills the tree, waits for it and only then deletes the launch's directories.
Stopping the trace with `tracePath` keeps it there; `logPath` keeps the app's log there, when it
wrote one.
*/
export async function teardown(
  app: ElectronApplication,
  { tracePath, logPath }: { tracePath?: string; logPath?: string } = {}
): Promise<void> {
  const launch = launches.get(app)
  if (launch === undefined || launch.done) return
  launch.done = true
  let failure: unknown
  try {
    if (isRunning(launch.child)) {
      try {
        await assertDialogsDrained(app)
      } catch (error) {
        failure = error
      }
      try {
        await app.context().tracing.stop(tracePath === undefined ? {} : { path: tracePath })
      } catch {
        // A trace that cannot be stopped is lost; the teardown goes on
      }
      await app.evaluate(({ BrowserWindow }) => {
        for (const window of BrowserWindow.getAllWindows()) {
          window.removeAllListeners('close')
          window.webContents.removeAllListeners('will-prevent-unload')
          window.webContents.on('will-prevent-unload', (event) => {
            event.preventDefault()
          })
        }
      })
      let timer: NodeJS.Timeout | undefined
      try {
        await Promise.race([
          app.close(),
          new Promise((resolve) => {
            timer = setTimeout(resolve, TEARDOWN_BOUND_MS)
          })
        ])
      } finally {
        clearTimeout(timer)
      }
    }
  } catch (error) {
    failure ??= error
  } finally {
    await killTree(launch.child)
    // The app writes to its log until it is gone, and the log goes with the profile
    if (logPath !== undefined) copyLog(launch.userDataDir, logPath)
    for (const directory of launch.directories) await removeDirectory(directory, teardownOptions())
    launches.delete(app)
  }
  if (failure !== undefined) {
    throw failure instanceof Error ? failure : new Error('teardown failed', { cause: failure })
  }
}

// What a build prints on stderr once its DevTools endpoint listens, and what the twin prints first
// when it is to wait for a debugger of its main process
const DEVTOOLS_LINE = /DevTools listening on (ws:\/\/\S+)/
const DEBUGGER_LINE = /Debugger listening on (ws:\/\/\S+)/
export const RELEASE_START_MS = 30_000

/**
Opens a DevTools protocol connection to `endpoint`
*/
export async function connectCdp(endpoint: string): Promise<Cdp> {
  const socket = new WebSocket(endpoint)
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener(
      'open',
      () => {
        resolve()
      },
      { once: true }
    )
    socket.addEventListener(
      'error',
      () => {
        reject(new Error(`cannot connect to ${endpoint}`))
      },
      { once: true }
    )
  })
  let next = 0
  const pending = new Map<
    number,
    {
      method: string
      resolve: (value: Record<string, unknown>) => void
      reject: (error: Error) => void
    }
  >()
  const listeners: ((event: CdpEvent) => void)[] = []
  socket.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
    const message: unknown = JSON.parse(String(data))
    const id = field(message, 'id')
    if (typeof id !== 'number') {
      const method = field(message, 'method')
      const params = field(message, 'params')
      const sessionId = field(message, 'sessionId')
      const event: CdpEvent = {
        method: typeof method === 'string' ? method : '',
        params: isRecord(params) ? params : {},
        ...(typeof sessionId === 'string' && { sessionId })
      }
      for (const listener of listeners) listener({ ...event })
      return
    }
    const call = pending.get(id)
    pending.delete(id)
    const error = field(message, 'error')
    const result = field(message, 'result')
    if (error === undefined) call?.resolve(isRecord(result) ? result : {})
    else {
      const text = field(error, 'message')
      call?.reject(new Error(`${call.method}: ${typeof text === 'string' ? text : 'failed'}`))
    }
  })
  socket.addEventListener('close', () => {
    for (const { method, reject } of pending.values()) reject(new Error(`${method}: closed`))
    pending.clear()
  })
  return {
    async send(method, params = {}, sessionId) {
      next += 1
      const id = next
      socket.send(
        JSON.stringify({ id, method, params, ...(sessionId !== undefined && { sessionId }) })
      )
      return new Promise((resolve, reject) => {
        pending.set(id, { method, resolve, reject })
      })
    },
    on: (listener) => {
      listeners.push(listener)
    },
    close: () => {
      socket.close()
    }
  }
}

/**
Resolves with the endpoint a build prints in the form of `line`, or fails with its stderr
*/
async function printedEndpoint(child: ChildProcess, line: RegExp): Promise<string> {
  return new Promise((resolve, reject) => {
    let stderr = ''
    const fail = (why: string): void => {
      clearTimeout(timer)
      reject(new Error(`release build ${why}; stderr:\n${stderr}`))
    }
    const timer = setTimeout(() => {
      fail(`printed no endpoint in ${String(RELEASE_START_MS)} ms`)
    }, RELEASE_START_MS)
    child.once('exit', (code, signal) => {
      fail(`exited (${String(code ?? signal)}) before listening`)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
      const match = line.exec(stderr)
      if (match?.[1] === undefined) return
      clearTimeout(timer)
      child.removeAllListeners('exit')
      // Keeps reading, so a full pipe never blocks the app
      child.stderr?.removeAllListeners('data')
      child.stderr?.resume()
      resolve(match[1])
    })
  })
}

/**
Runs `prepare` with a connection to the main process of a build started with `--inspect-brk=0`,
before the first line of the app's own code, then lets it go on; resolves with its DevTools endpoint
*/
async function prepareMain(
  child: ChildProcess,
  prepare: (main: Cdp) => Promise<void>
): Promise<string> {
  const main = await connectCdp(await printedEndpoint(child, DEBUGGER_LINE))
  const paused = new Promise<void>((resolve) => {
    main.on(({ method }) => {
      if (method === 'Debugger.paused') resolve()
    })
  })
  await main.send('Runtime.enable')
  await main.send('Debugger.enable')
  await main.send('Runtime.runIfWaitingForDebugger')
  await paused
  await prepare(main)
  // Listens before the app goes on, so the line cannot be missed
  const [endpoint] = await Promise.all([
    printedEndpoint(child, DEVTOOLS_LINE),
    main.send('Debugger.resume')
  ])
  return endpoint
}

/**
The one place the release executable, or another build in its stead, is started without Playwright
*/
function spawnRelease(args: string[], executablePath = readArtifacts().release): ChildProcess {
  return spawn(executablePath, args, {
    // Leads its own process group on Linux, so the teardown reaches every process it starts
    detached: process.platform !== 'win32',
    env: appEnvironment(),
    stdio: ['ignore', 'ignore', 'pipe']
  })
}

export interface SecondStart {
  /**
  The exit code; undefined when it still ran at the bound, and was then killed
  */
  code: ChildProcess['exitCode'] | undefined
  stderr: string
}

/**
Starts the release executable again on a profile an app already runs on, and waits up to
`boundMs` for it to exit
*/
export async function startReleaseAgain(
  userDataDirectory: string,
  boundMs: number
): Promise<SecondStart> {
  const child = spawnRelease([`--user-data-dir=${userDataDirectory}`, ...OFFLINE_ARGS])
  let stderr = ''
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8')
  })
  const bound = new AbortController()
  const timer = setTimeout(() => {
    bound.abort()
  }, boundMs)
  try {
    await once(child, 'exit', { signal: bound.signal })
    return { code: child.exitCode, stderr }
  } catch (error) {
    if (!bound.signal.aborted) throw error
    return { code: undefined, stderr }
  } finally {
    clearTimeout(timer)
    await killTree(child)
  }
}

/**
Spawns the release executable itself, with the DevTools port production keeps allowed, and
attaches over it with `browsers`: no inspector fuse, no launch helper, the bytes that ship.
A test that has to change the main process before it runs starts the twin, or a copy of it, at
`executablePath` with `prepareMain`. Waits for the app's page, or for the one at `waitForUrl`.
Of `args`, one that the launch also passes itself replaces the launch's own.
*/
export async function launchRelease(
  browsers: BrowserType,
  options: {
    userDataDir?: string
    executablePath?: string
    prepareMain?: (main: Cdp) => Promise<void>
    waitForUrl?: string
    args?: string[]
  } = {}
): Promise<LaunchedRelease> {
  const directories: string[] = []
  let userDataDirectory = options.userDataDir
  if (userDataDirectory === undefined) {
    userDataDirectory = mkdtempSync(path.join(runRoot(), 'release-profile-'))
    directories.push(userDataDirectory)
  }
  const child = spawnRelease(
    [
      ...(options.prepareMain === undefined ? [] : ['--inspect-brk=0']),
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDirectory}`,
      ...OFFLINE_ARGS,
      ...(options.args ?? [])
    ],
    options.executablePath
  )
  let browser: Browser | undefined
  let cdp: Cdp | undefined
  let isClosed = false
  const close = async (): Promise<void> => {
    if (isClosed) return
    isClosed = true
    try {
      cdp?.close()
      await browser?.close()
    } catch {
      // The browser connection may already be gone; the kill below ends the app either way
    } finally {
      await killTree(child)
      for (const directory of directories) await removeDirectory(directory, teardownOptions())
    }
  }
  try {
    const endpoint = await (options.prepareMain === undefined
      ? printedEndpoint(child, DEVTOOLS_LINE)
      : prepareMain(child, options.prepareMain))
    const { pid } = child
    if (pid === undefined) throw new Error('the release build has no process')
    browser = await browsers.connectOverCDP(endpoint)
    cdp = await connectCdp(endpoint)
    // An attached browser exposes its default context first
    const context = browser.contexts().at(0)
    if (context === undefined) throw new Error('the release build exposes no browser context')
    const page = context.pages().at(0) ?? (await context.waitForEvent('page'))
    const pageErrors: string[] = []
    page.on('pageerror', (error) => {
      pageErrors.push(error.message)
    })
    await waitForPage(page, options.waitForUrl)
    return {
      browser,
      pid,
      devToolsPort: Number(new URL(endpoint).port),
      page,
      cdp,
      userDataDir: userDataDirectory,
      pageErrors,
      async fixtureProject(leaf) {
        const project = await copyFixtureProject(leaf)
        directories.push(path.dirname(project))
        return project
      },
      close
    }
  } catch (error) {
    await close()
    throw error
  }
}

/**
Copies each of `logs` that was written into the test's results
*/
async function attachLogs(testInfo: TestInfo, logs: readonly string[]): Promise<void> {
  for (const logPath of logs) {
    if (existsSync(logPath)) {
      await testInfo.attach(path.basename(logPath), { path: logPath, contentType: 'text/plain' })
    }
  }
}

export const test = base.extend<{
  twinArgs: string[]
  twin: LaunchedApp
  release: LaunchedRelease
}>({
  // Arguments a project of the config adds to the fixed ones
  twinArgs: [[], { option: true }],
  // Depends on the trace option so the config decides which traces are kept
  twin: async ({ trace, twinArgs }, provide, testInfo) => {
    const twin = await launchTwin({ args: twinArgs })
    await stubDialogs(twin.app)
    await provide(twin)
    const mode = typeof trace === 'string' ? trace : trace.mode
    const isFailed = testInfo.status !== testInfo.expectedStatus
    const isKeep = mode === 'on' || (isFailed && mode !== 'off')
    const errors: unknown[] = []
    const logs: string[] = []
    let n = 0
    // Also every app the test launched itself
    for (const app of launches.keys()) {
      n += 1
      const tracePath = isKeep ? testInfo.outputPath(`trace-${String(n)}.zip`) : undefined
      const logPath = path.join(runRoot(), `main-${String(n)}.log`)
      logs.push(logPath)
      try {
        await teardown(app, { logPath, ...(tracePath !== undefined && { tracePath }) })
      } catch (error) {
        errors.push(error)
      }
      if (tracePath !== undefined && existsSync(tracePath)) {
        testInfo.attachments.push({
          name: 'trace',
          path: tracePath,
          contentType: 'application/zip'
        })
      }
    }
    // A teardown that fails is a failed test too, so what to keep is known only here
    if (isFailed || errors.length > 0) await attachLogs(testInfo, logs)
    for (const logPath of logs) rmSync(logPath, { force: true })
    if (errors.length > 0) throw errors[0]
  },
  // Attaches with the worker's own browser library
  release: async ({ playwright }, provide) => {
    const release = await launchRelease(playwright.chromium)
    try {
      await provide(release)
    } finally {
      await release.close()
    }
  }
})

export { expect } from '@playwright/test'
