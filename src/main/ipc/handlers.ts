// Every channel's handler, assembled from the modules that hold their bodies. Main builds the deps
// from Electron; tests build them from stand-ins.
import type { BrowserWindow } from 'electron'
import log from 'electron-log/main'
import { createDialogFolderMemory, createDialogHandlers, type DialogPort } from './dialog'
import { createMcpHandlers, type McpPort } from './mcp'
import { pluginHandlers } from './plugin'
import { createProjectHandlers } from './project'
import type { InvokeHandlers, SendListeners } from './registration'
import type { LicenseTexts } from '../../shared/ipc-types'

/**
@internal exported for tests
*/
export type WindowPort = Pick<
  BrowserWindow,
  'minimize' | 'maximize' | 'unmaximize' | 'isMaximized' | 'close'
>

export interface MainDependencies {
  dialog: DialogPort
  mcp: McpPort
  getWindow: () => WindowPort | undefined
  openLogFolder: () => Promise<void>
  setLogLevel: (level: 'debug' | 'info') => void
  readLicenseTexts: () => Promise<LicenseTexts>
  /**
  Writes the app page's saved state to disk now
  */
  flushStorage: () => void
}

export function createInvokeHandlers(dependencies: MainDependencies): InvokeHandlers {
  // One folder memory: a project load moves where the next folder dialog opens
  const folders = createDialogFolderMemory()
  return {
    ...createProjectHandlers(dependencies.dialog, folders),
    ...pluginHandlers,
    ...createDialogHandlers(dependencies.dialog, folders),
    ...createMcpHandlers(dependencies.mcp),
    'window-is-maximized': {
      access: 'none',
      check: () => [],
      run: () => dependencies.getWindow()?.isMaximized() ?? false
    },
    'log:open-folder': {
      access: 'none',
      check: () => [],
      run: async () => dependencies.openLogFolder()
    },
    // Takes nothing from the page: main alone knows which two files it reads
    'about:license-texts': {
      access: 'none',
      check: () => [],
      run: async () => dependencies.readLicenseTexts()
    }
  } satisfies InvokeHandlers
}

export function createSendListeners(dependencies: MainDependencies): SendListeners {
  return {
    'window-minimize': {
      check: () => [],
      run: () => {
        dependencies.getWindow()?.minimize()
      }
    },
    'window-maximize': {
      check: () => [],
      run: () => {
        const win = dependencies.getWindow()
        if (win?.isMaximized() === true) {
          win.unmaximize()
        } else {
          win?.maximize()
        }
      }
    },
    'window-close': {
      check: () => [],
      run: () => {
        dependencies.getWindow()?.close()
      }
    },
    'log:set-level': {
      check: (raw) => [raw[0] === true],
      run: (debug) => {
        const level = debug ? 'debug' : 'info'
        dependencies.setLogLevel(level)
        log.info(`Log level changed to: ${level}`)
      }
    },
    'storage:flush': {
      check: () => [],
      run: () => {
        dependencies.flushStorage()
      }
    }
  }
}

/**
@internal exported for tests
*/
export { type DialogPort } from './dialog'
