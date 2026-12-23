// One running app per profile: main asks for the lock before anything else, a start that is
// refused it only quits, and the app that holds it answers with its window
import { beforeEach, describe, expect, it, vi } from 'vitest'
import log from 'electron-log/main'

const fake = vi.hoisted(() => {
  type Listener = () => void
  const state = { hasLock: true, isMinimized: false, isDestroyed: false }
  // Every call main makes on electron, in order, by name
  const calls: string[] = []
  const appListeners = new Map<string, Listener>()
  const called =
    <T>(name: string, answer: T) =>
    (): T => {
      calls.push(name)
      return answer
    }
  const app = {
    requestSingleInstanceLock: () => {
      calls.push('app.requestSingleInstanceLock')
      return state.hasLock
    },
    whenReady: called('app.whenReady', Promise.resolve()),
    quit: called('app.quit', undefined),
    getVersion: called('app.getVersion', '0.0.0'),
    getPath: called('app.getPath', '/synthetic-user-data'),
    on: (event: string, listener: Listener) => {
      calls.push('app.on')
      appListeners.set(event, listener)
    }
  }
  const listen = { on: called('listen', undefined) }
  class BrowserWindow {
    readonly on = listen.on
    readonly webContents = { ...listen, setWindowOpenHandler: called('setHandler', undefined) }
    readonly loadFile = called('window.load', Promise.resolve())
    readonly restore = called('window.restore', undefined)
    readonly focus = called('window.focus', undefined)
    readonly isMinimized = (): boolean => state.isMinimized
    readonly isDestroyed = (): boolean => state.isDestroyed

    constructor() {
      calls.push('window.create')
    }
  }
  const ipcMain = {
    handle: called('ipcMain.handle', undefined),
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
    ipcMain,
    session: { defaultSession: { webRequest } },
    shell: {}
  }
  const toolkit = {
    electronApp: { setAppUserModelId: called('setAppUserModelId', undefined) },
    optimizer: { watchWindowShortcuts: called('watchWindowShortcuts', undefined) },
    is: { dev: false }
  }
  return { state, calls, appListeners, electron, toolkit }
})

vi.mock<Record<keyof typeof fake.electron, unknown>>(import('electron'), () => fake.electron)
vi.mock<Record<keyof typeof fake.toolkit, unknown>>(
  import('@electron-toolkit/utils'),
  () => fake.toolkit
)

async function startMain(): Promise<void> {
  await import('../../src/main/index')
}

/**
Starts main, waits for its window, and answers the calls a second start then causes on it
*/
async function secondStart(): Promise<string[]> {
  await startMain()
  await expect.poll(() => fake.calls).toContain('window.load')
  const before = fake.calls.length
  fake.appListeners.get('second-instance')?.()
  return fake.calls.slice(before)
}

const FOCUS_LINE = 'Second start on this profile: focused the main window'

describe('main start', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.mocked(log.info).mockClear()
    Object.assign(fake.state, { hasLock: true, isMinimized: false, isDestroyed: false })
    fake.calls.length = 0
    fake.appListeners.clear()
  })

  it('only quits when another start holds the lock', async () => {
    expect.hasAssertions()

    fake.state.hasLock = false

    await startMain()

    expect(fake.calls).toStrictEqual(['app.requestSingleInstanceLock', 'app.quit'])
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
