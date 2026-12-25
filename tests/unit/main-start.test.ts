// One running app per profile: main asks for the lock before anything else, a start that is
// refused it only quits, and the app that holds it answers with its window. That window loads the
// page from its own origin, on a profile's first start by way of the page that takes over what an
// earlier version saved, or from the dev server
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import log from 'electron-log/main'
import { APP_PAGE_URL, HANDOVER_APP_URL } from '../../src/shared/app-origin'

type IpcListener = (event: { senderFrame: unknown }, ...args: unknown[]) => unknown

const record = vi.hoisted(() => {
  type Listener = (event: { preventDefault: () => void }) => void
  const state = { hasLock: true, isMinimized: false, isDestroyed: false, userData: '' }
  // When the app is ready, unless a test puts a later moment here
  const ready: { promise: Promise<unknown> } = { promise: Promise.resolve() }
  // The page the window shows, as a request's sender gives it
  const mainFrame = { url: '' }
  const ipcHandlers = new Map<string, IpcListener>()
  // Every call main makes on electron, in order, by name
  const calls: string[] = []
  const appListeners = new Map<string, Listener>()
  const pageListeners = new Map<string, () => void>()
  const called =
    <T>(name: string, answer: T) =>
    (): T => {
      calls.push(name)
      return answer
    }
  const lists = { appListeners, pageListeners, ipcHandlers }
  return { state, ready, mainFrame, calls, called, ...lists }
})

const BrowserWindow = vi.hoisted(() => {
  const { state, mainFrame, calls, called, pageListeners } = record
  return class {
    readonly on = (event: string, listener: () => void): void => {
      calls.push('listen')
      pageListeners.set(event, listener)
    }

    readonly webContents = {
      on: (event: string, listener: () => void) => {
        pageListeners.set(event, listener)
      },
      send: (channel: string) => {
        calls.push(`window.send ${channel}`)
      },
      mainFrame,
      setWindowOpenHandler: called('setHandler', undefined),
      executeJavaScript: called('window.runTask', Promise.resolve('copied'))
    }

    readonly restore = called('window.restore', undefined)
    readonly focus = called('window.focus', undefined)
    readonly isMinimized = (): boolean => state.isMinimized
    readonly isMaximized = (): boolean => false
    readonly isDestroyed = (): boolean => state.isDestroyed

    constructor() {
      calls.push('window.create')
    }

    async loadURL(url: string): Promise<void> {
      calls.push(`window.load ${url}`)
      await Promise.resolve()
      mainFrame.url = url
    }
  }
})

const fake = vi.hoisted(() => {
  const { state, ready, calls, called, appListeners, ipcHandlers } = record
  const app = {
    requestSingleInstanceLock: () => {
      calls.push('app.requestSingleInstanceLock')
      return state.hasLock
    },
    whenReady: async () => {
      calls.push('app.whenReady')
      await ready.promise
    },
    quit: called('app.quit', undefined),
    getVersion: called('app.getVersion', '0.0.0'),
    getPath: () => {
      calls.push('app.getPath')
      return state.userData
    },
    on: (event: string, listener: (event: { preventDefault: () => void }) => void) => {
      calls.push('app.on')
      appListeners.set(event, listener)
    }
  }
  const ipcMain = {
    handle: (channel: string, listener: IpcListener) => {
      calls.push('ipcMain.handle')
      ipcHandlers.set(channel, listener)
    },
    on: called('ipcMain.on', undefined),
    listeners: () => [called('ipcMain.listener', undefined)],
    removeAllListeners: called('ipcMain.removeAllListeners', undefined),
    removeHandler: called('ipcMain.removeHandler', undefined)
  }
  const webRequest = {
    onHeadersReceived: called('session.onHeadersReceived', undefined),
    onBeforeRequest: called('session.onBeforeRequest', undefined)
  }
  const electron = {
    app,
    BrowserWindow,
    dialog: {},
    Menu: {
      setApplicationMenu: (menu: unknown) => {
        calls.push(`menu ${String(menu)}`)
      }
    },
    ipcMain,
    net: { fetch: called('net.fetch', undefined) },
    protocol: {
      registerSchemesAsPrivileged: (schemes: unknown) => {
        calls.push(`protocol.register ${JSON.stringify(schemes)}`)
      },
      handle: (scheme: string) => {
        calls.push(`protocol.handle ${scheme}`)
      }
    },
    session: {
      defaultSession: {
        webRequest,
        getStoragePath: () => state.userData,
        setSpellCheckerLanguages: (languages: string[]) => {
          calls.push(`session.setSpellCheckerLanguages ${JSON.stringify(languages)}`)
        },
        flushStorageData: called('session.flush', undefined)
      }
    },
    shell: {}
  }
  const toolkit = {
    electronApp: { setAppUserModelId: called('setAppUserModelId', undefined) },
    optimizer: { watchWindowShortcuts: called('watchWindowShortcuts', undefined) },
    is: { dev: false }
  }
  return { ...record, electron, toolkit }
})

vi.mock<Record<keyof typeof fake.electron, unknown>>(import('electron'), () => fake.electron)
vi.mock<Record<keyof typeof fake.toolkit, unknown>>(
  import('@electron-toolkit/utils'),
  () => fake.toolkit
)

/**
The work on the profile that main started and does not wait for
*/
const started = vi.hoisted((): Promise<unknown>[] => [])
vi.mock(import('../../src/main/storage-handover'), async (importOriginal) => {
  const actual = await importOriginal()
  const track = async <T>(work: Promise<T>): Promise<T> => {
    started.push(work)
    return work
  }
  return {
    ...actual,
    startHandoverRead: async (...params) => track(actual.startHandoverRead(...params)),
    carryStorage: async (...params) => track(actual.carryStorage(...params))
  }
})

/**
When this process was created: a member of `process` that only Electron adds
*/
const CREATED_AT = 1_798_209_263_359

async function startMain(): Promise<void> {
  Object.assign(process, { getCreationTime: () => CREATED_AT })
  await import('../../src/main/index')
}

/**
Starts main, waits for its window, and answers the calls a second start then causes on it
*/
async function secondStart(): Promise<string[]> {
  await startMain()
  await expect.poll(() => fake.calls).toContain(`window.load ${APP_PAGE_URL}`)
  const before = fake.calls.length
  fake.appListeners.get('second-instance')?.({ preventDefault: vi.fn<() => void>() })
  return fake.calls.slice(before).filter((call) => !call.startsWith('log '))
}

const info: MockInstance<(...params: unknown[]) => void> = vi.mocked(log.info)
const FOCUS_LINE = 'Second start on this profile: focused the main window'
const STATUS_FILE = 'storage-handover.json'
const DEV_URL = 'http://localhost:5173/'
const REGISTERED =
  'protocol.register [{"scheme":"app","privileges":{"standard":true,"secure":true}}]'

const profile = (...names: string[]): string => path.join(fake.state.userData, ...names)

/**
A fresh main on a profile whose handover is over
*/
function prepare(): void {
  vi.resetModules()
  const userData = mkdtempSync(path.join(tmpdir(), 'main-start-'))
  Object.assign(fake.state, { hasLock: true, isMinimized: false, isDestroyed: false, userData })
  writeFileSync(profile(STATUS_FILE), '{"handover":"confirmed"}')
  fake.ready.promise = Promise.resolve()
  fake.mainFrame.url = ''
  fake.toolkit.is.dev = false
  fake.calls.length = 0
  fake.appListeners.clear()
  fake.pageListeners.clear()
  fake.ipcHandlers.clear()
  // Main's own log lines, in order between its calls on electron
  info.mockImplementation((line) => {
    fake.calls.push(`log ${String(line)}`)
  })
}

/**
Removes the profile once nothing writes to it any more: a file that lands in it during the removal
fails the removal
*/
async function finish(): Promise<void> {
  vi.unstubAllEnvs()
  await Promise.all(started.splice(0))
  rmSync(fake.state.userData, { recursive: true, force: true })
}

/**
Makes the profile one an earlier version left: its database, and no status file
*/
function saveEarlierProfile(): void {
  rmSync(profile(STATUS_FILE))
  mkdirSync(profile('Local Storage', 'leveldb'), { recursive: true })
  writeFileSync(profile('Local Storage', 'leveldb', 'CURRENT'), 'MANIFEST-000001\n')
}

/**
Starts main, lets the app become ready, and answers what main did in the same turn: a step it had
to wait for is not there yet
*/
async function becomeReady(): Promise<string[]> {
  const ready = Promise.withResolvers<string>()
  fake.ready.promise = ready.promise
  await startMain()
  const before = fake.calls.length
  ready.resolve('now')
  await ready.promise
  // The fake's own wait for the app, then main's for it
  await Promise.resolve()
  await Promise.resolve()
  return fake.calls.slice(before)
}

/**
How main answers a request from the main frame at `url`
*/
async function answerTo(url: string): Promise<unknown> {
  fake.mainFrame.url = url
  try {
    return await fake.ipcHandlers.get('window-is-maximized')?.({ senderFrame: fake.mainFrame })
  } catch (error) {
    return error instanceof Error ? error.message : error
  }
}

const loads = (calls: string[]): string[] =>
  calls.filter((call) => call.startsWith('window.load') || call === 'log Main window created')

describe('main start', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('only quits when another start holds the lock', async () => {
    expect.hasAssertions()

    fake.state.hasLock = false

    await startMain()

    expect(fake.calls).toStrictEqual(['app.requestSingleInstanceLock', 'app.quit'])
  })

  it('leaves an earlier profile alone when another start holds the lock', async () => {
    expect.assertions(2)

    fake.state.hasLock = false
    saveEarlierProfile()

    await startMain()

    expect(fake.calls).toStrictEqual(['app.requestSingleInstanceLock', 'app.quit'])
    expect(readdirSync(fake.state.userData)).toStrictEqual(['Local Storage'])
  })

  it('asks for the lock before it does anything else with the app', async () => {
    expect.hasAssertions()

    await startMain()

    expect(fake.calls[0]).toBe('app.requestSingleInstanceLock')
    expect(fake.calls).toContain('app.whenReady')
    expect(fake.calls).not.toContain('app.quit')
  })

  it('restores the minimized window, then focuses it, on a second start', async () => {
    expect.hasAssertions()

    fake.state.isMinimized = true

    await expect(secondStart()).resolves.toStrictEqual(['window.restore', 'window.focus'])
    expect(log.info).toHaveBeenCalledWith(FOCUS_LINE)
  })

  it('focuses a window that is not minimized as it is', async () => {
    expect.hasAssertions()

    await expect(secondStart()).resolves.toStrictEqual(['window.focus'])
  })

  it('leaves a window that already closed alone', async () => {
    expect.hasAssertions()

    fake.state.isDestroyed = true

    await expect(secondStart()).resolves.toStrictEqual([])
    expect(log.info).not.toHaveBeenCalledWith(FOCUS_LINE)
  })
})

describe('main start: page load', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('makes the origin privileged and copies the earlier database before the app is ready', async () => {
    expect.assertions(3)

    saveEarlierProfile()
    fake.ready.promise = Promise.withResolvers<never>().promise
    await startMain()

    expect(fake.calls.filter((call) => call.startsWith('protocol.'))).toStrictEqual([REGISTERED])
    expect(fake.calls).toContain('log origin handover: copy copied')
    expect(fake.calls).not.toContain('window.create')
  })

  it('takes the default menu away once the app is ready, before it creates the window', async () => {
    expect.hasAssertions()

    await startMain()
    const steps = ['app.whenReady', 'menu null', 'window.create']

    expect(fake.calls.filter((call) => steps.includes(call))).toStrictEqual(steps)
  })

  it('serves the origin and loads the handover page in the turn the app becomes ready', async () => {
    expect.assertions(3)

    saveEarlierProfile()
    const calls = await becomeReady()

    expect(loads(calls)).toStrictEqual([
      `window.load ${HANDOVER_APP_URL}`,
      'log Main window created'
    ])
    expect(calls.filter((call) => call.startsWith('protocol.'))).toStrictEqual([
      'protocol.handle app'
    ])
    expect(calls).toContain('session.onBeforeRequest')
  })

  it('opens the app page once the handover is over, and keeps that for later starts', async () => {
    expect.assertions(2)

    saveEarlierProfile()
    await startMain()
    await expect.poll(() => fake.calls).toContain(`window.load ${APP_PAGE_URL}`)

    expect(readFileSync(profile(STATUS_FILE), 'utf8')).toBe('{"handover":"confirmed"}')
  })

  it('loads the app page at once when the handover is over, and copies nothing', async () => {
    expect.assertions(4)

    const calls = await becomeReady()

    expect(loads(calls)).toStrictEqual([`window.load ${APP_PAGE_URL}`, 'log Main window created'])
    expect(calls).toContain('protocol.handle app')
    expect(fake.calls.filter((call) => call.startsWith('log origin handover'))).toStrictEqual([])
    expect(readdirSync(fake.state.userData)).toStrictEqual([STATUS_FILE])
  })

  it('leaves the spell checker no language before it opens the window', async () => {
    expect.assertions(1)

    const calls = await becomeReady()
    const steps = ['session.setSpellCheckerLanguages []', 'window.create']

    expect(calls.filter((call) => steps.includes(call))).toStrictEqual(steps)
  })

  it('answers only the app page', async () => {
    expect.assertions(2)

    await becomeReady()

    await expect(answerTo(APP_PAGE_URL)).resolves.toBe(false)
    await expect(answerTo(HANDOVER_APP_URL)).resolves.toBe('Access denied: sender')
  })

  it('leaves the origin and the saved data alone under the dev server', async () => {
    expect.assertions(5)

    fake.toolkit.is.dev = true
    vi.stubEnv('ELECTRON_RENDERER_URL', DEV_URL)
    saveEarlierProfile()
    const calls = await becomeReady()

    expect(fake.calls[0]).toBe('app.requestSingleInstanceLock')
    expect(loads(calls)).toStrictEqual([`window.load ${DEV_URL}`, 'log Main window created'])
    expect(fake.calls.filter((call) => /protocol|handover/.test(call))).toStrictEqual([])
    expect(calls).not.toContain('session.onBeforeRequest')
    expect(readdirSync(fake.state.userData)).toStrictEqual(['Local Storage'])
  })

  it('answers only the dev server under it', async () => {
    expect.assertions(2)

    fake.toolkit.is.dev = true
    vi.stubEnv('ELECTRON_RENDERER_URL', DEV_URL)
    await becomeReady()

    await expect(answerTo(DEV_URL)).resolves.toBe(false)
    await expect(answerTo(APP_PAGE_URL)).resolves.toBe('Access denied: sender')
  })
})

async function isAnswered(url: string): Promise<boolean> {
  try {
    await fetch(url)
    return true
  } catch {
    return false
  }
}

const MCP_KEY = 'a1'.repeat(32)

const listeningLine = (): string =>
  fake.calls.find((call) => call.startsWith('log [mcp] Listening on 127.0.0.1:')) ?? ''

/**
Starts main with its MCP server turned on; answers the server's log line and its address
*/
async function startListening(): Promise<{ line: string; url: string }> {
  const settings = { enabled: true, key: MCP_KEY }
  writeFileSync(profile('mcp-server.json'), JSON.stringify(settings))
  await startMain()
  await expect.poll(listeningLine).not.toBe('')
  const line = listeningLine()
  return { line, url: `http://127.0.0.1:${line.split(':').at(-1) ?? ''}/mcp` }
}

/**
Quits the app as Electron does, which asks again when it was held back; answers whether it was
*/
function isQuitHeldBack(): boolean {
  const preventDefault = vi.fn<() => void>()
  fake.appListeners.get('will-quit')?.({ preventDefault })
  return preventDefault.mock.calls.length > 0
}

/**
Has the page take calls, and a client make one that the page gets and never answers
*/
async function callInWindow(url: string): Promise<{ answer: Promise<string> }> {
  fake.mainFrame.url = APP_PAGE_URL
  await fake.ipcHandlers.get('mcp:attach')?.({ senderFrame: fake.mainFrame })
  const request = async (): Promise<string> => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${MCP_KEY}`,
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2025-11-25'
      },
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_studio_state"}}'
    })
    return response.text()
  }
  const answer = request()
  await expect.poll(() => fake.calls).toContain('window.send mcp:tool-call')
  return { answer }
}

const mcpSettings = (): unknown => JSON.parse(readFileSync(profile('mcp-server.json'), 'utf8'))

/**
Waits for the app to go on with the quit it held back, by which it is done with its settings file
*/
async function expectQuit(): Promise<void> {
  await expect.poll(() => fake.calls).toContain('app.quit')
}

describe('main start: MCP server', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('starts it after the window when it is turned on, and ends it with the app', async () => {
    expect.assertions(7)

    const { line, url } = await startListening()

    expect(fake.calls.indexOf('log Main window created')).toBeLessThan(fake.calls.indexOf(line))
    expect(mcpSettings()).toMatchObject({ pid: process.pid, pidCreatedAt: CREATED_AT })
    // Without the key it is turned away, which also shows it is there
    await expect(fetch(url)).resolves.toMatchObject({ status: 405 })

    isQuitHeldBack()

    await expect.poll(async () => isAnswered(url)).toBe(false)
    await expectQuit()

    expect(mcpSettings()).toMatchObject({ pid: process.pid, pidCreatedAt: CREATED_AT })
  })

  it('answers a running call before the app goes, and holds the app back only once', async () => {
    expect.assertions(7)

    const { url } = await startListening()
    const { answer } = await callInWindow(url)

    expect(isQuitHeldBack()).toBe(true)
    await expect(answer).resolves.toContain('server-off')
    await expect.poll(() => fake.calls).toContain('app.quit')
    expect(isQuitHeldBack()).toBe(false)
    expect(fake.calls.filter((call) => call === 'app.quit')).toHaveLength(1)
  })

  it('asks to quit again only when the event it held back is over, as Electron ignores it before', async () => {
    expect.assertions(3)

    await startMain()

    expect(isQuitHeldBack()).toBe(true)

    // The event is over once every promise that settles by itself has
    for (let turn = 0; turn < 100; turn += 1) await Promise.resolve()

    expect(fake.calls).not.toContain('app.quit')
    await expect.poll(() => fake.calls).toContain('app.quit')
  })

  it.each(['did-start-loading', 'render-process-gone', 'closed'])(
    'answers a running call when its page is gone: %s',
    async (event) => {
      expect.assertions(5)

      const { url } = await startListening()
      const { answer } = await callInWindow(url)
      fake.pageListeners.get(event)?.()

      await expect(answer).resolves.toContain('not-ready')

      isQuitHeldBack()

      await expect.poll(async () => isAnswered(url)).toBe(false)
      await expectQuit()
    }
  )
})
