// Once the app is ready, main creates its one window, and that window gets the toolkit's
// shortcut handling: developer tools on F12 in development, no reload shortcut in production
import { describe, it, expect, vi } from 'vitest'
import { optimizer } from '@electron-toolkit/utils'

const { created, FakeWindow } = vi.hoisted(() => {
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
    readonly loadFile = vi.fn<() => Promise<void>>().mockResolvedValue()
    readonly loadURL = vi.fn<() => Promise<void>>().mockResolvedValue()

    constructor() {
      windows.push(this)
    }
  }
  return { created: windows, FakeWindow: Window }
})

vi.mock<Record<'app' | 'BrowserWindow' | 'dialog' | 'ipcMain' | 'session' | 'shell', unknown>>(
  import('electron'),
  () => ({
    app: {
      requestSingleInstanceLock: () => true,
      whenReady: vi.fn<() => Promise<void>>().mockResolvedValue(),
      on: vi.fn<() => void>(),
      getVersion: () => '0.0.0',
      getPath: () => '/synthetic-user-data',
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
    session: {
      defaultSession: {
        webRequest: {
          onHeadersReceived: vi.fn<() => void>(),
          onBeforeRequest: vi.fn<() => void>()
        }
      }
    },
    shell: {}
  })
)
vi.mock<Record<'electronApp' | 'optimizer' | 'is', unknown>>(
  import('@electron-toolkit/utils'),
  () => ({
    electronApp: { setAppUserModelId: vi.fn<() => void>() },
    optimizer: { watchWindowShortcuts: vi.fn<() => void>() },
    is: { dev: false }
  })
)

describe('main window', () => {
  it('gives the window it creates the shortcut handling, once', async () => {
    expect.hasAssertions()

    await import('../../src/main/index')

    await expect.poll(() => created.length).toBe(1)

    expect(vi.mocked(optimizer.watchWindowShortcuts).mock.calls).toStrictEqual([[created[0]]])
  })
})
