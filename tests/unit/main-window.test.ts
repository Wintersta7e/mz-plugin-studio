// Once the app is ready, main creates its one window, and that window gets the toolkit's
// shortcut handling: developer tools on F12 in development, no reload shortcut in production, and
// the zoom keys left to the page
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest'
import { optimizer } from '@electron-toolkit/utils'

const { created, FakeWindow, profile } = vi.hoisted(() => {
  const windows: object[] = []
  class Window {
    static getAllWindows(): object[] {
      return windows
    }

    readonly webContents = {
      on: vi.fn<() => void>(),
      setWindowOpenHandler: vi.fn<() => void>()
    }

    readonly on = vi.fn<() => void>()
    readonly loadURL = vi.fn<() => Promise<void>>().mockResolvedValue()

    constructor() {
      windows.push(this)
    }
  }
  return { created: windows, FakeWindow: Window, profile: { userData: '' } }
})

type ElectronPart =
  'app' | 'BrowserWindow' | 'dialog' | 'ipcMain' | 'Menu' | 'net' | 'protocol' | 'session' | 'shell'

vi.mock<Record<ElectronPart, unknown>>(import('electron'), () => ({
  app: {
    requestSingleInstanceLock: () => true,
    whenReady: vi.fn<() => Promise<void>>().mockResolvedValue(),
    on: vi.fn<() => void>(),
    getVersion: () => '0.0.0',
    getPath: () => profile.userData,
    quit: vi.fn<() => void>()
  },
  BrowserWindow: FakeWindow,
  dialog: {},
  ipcMain: {
    handle: vi.fn<() => void>(),
    on: vi.fn<() => void>(),
    listeners: () => [vi.fn<() => void>()],
    removeAllListeners: vi.fn<() => void>(),
    removeHandler: vi.fn<() => void>()
  },
  Menu: { setApplicationMenu: vi.fn<() => void>() },
  net: { fetch: vi.fn<() => void>() },
  protocol: {
    registerSchemesAsPrivileged: vi.fn<() => void>(),
    handle: vi.fn<() => void>()
  },
  session: {
    defaultSession: {
      webRequest: {
        onHeadersReceived: vi.fn<() => void>(),
        onBeforeRequest: vi.fn<() => void>()
      },
      getStoragePath: () => profile.userData,
      setSpellCheckerLanguages: vi.fn<() => void>()
    }
  },
  shell: {}
}))
vi.mock<Record<'electronApp' | 'optimizer' | 'is', unknown>>(
  import('@electron-toolkit/utils'),
  () => ({
    electronApp: { setAppUserModelId: vi.fn<() => void>() },
    optimizer: { watchWindowShortcuts: vi.fn<() => void>() },
    is: { dev: false }
  })
)

describe('main window', () => {
  // A profile whose handover is over, so the window goes straight to the app's page
  beforeAll(() => {
    profile.userData = mkdtempSync(path.join(tmpdir(), 'main-window-'))
    const status = path.join(profile.userData, 'storage-handover.json')
    writeFileSync(status, '{"handover":"confirmed"}')
  })

  afterAll(() => {
    rmSync(profile.userData, { recursive: true, force: true })
  })

  it('gives the window it creates the shortcut handling, once', async () => {
    expect.hasAssertions()

    // A member of `process` that only Electron adds
    Object.assign(process, { getCreationTime: () => 1 })
    await import('../../src/main/index')

    await expect.poll(() => created.length).toBe(1)

    expect(vi.mocked(optimizer.watchWindowShortcuts).mock.calls).toStrictEqual([
      [created[0], { zoom: true }]
    ])
  })
})
