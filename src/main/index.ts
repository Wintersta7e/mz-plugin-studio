import log from 'electron-log/main'

// Initialize electron-log without the script it would load into every page: that script asks main
// for options as the page loads, before main can tell which page asks. The app's preload carries
// the page's log lines instead.
log.initialize({ preload: false })

// One running app per profile: two would write the same saved state over each other. Asked for
// before anything else, and per --user-data-dir, so apps on their own folders run side by side.
const hasLock = app.requestSingleInstanceLock()

import {
  app,
  clipboard,
  shell,
  BrowserWindow,
  dialog,
  Menu,
  net,
  protocol,
  session
} from 'electron'
import path from 'node:path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { createInvokeHandlers, createSendListeners, type MainDependencies } from './ipc/handlers'
import { createSenderCheck, emit, handleAll, onAll, routeLogChannel } from './ipc/registration'
import { setProjectRootsDirectory } from './file-access'
import { handleWillPreventUnload } from './close-prompt'
import { createWindowOpenHandler } from './window-open'
import { DEV_SERVER_CSP, PRODUCTION_CSP, installFileRequestFilter } from './csp'
import { bundledFiles, createAppHandler, registerAppScheme } from './app-protocol'
import { carryStorage, isHandoverPending, startHandoverRead } from './storage-handover'
import { readLicenseTexts } from './license-texts'
import { createMcpController, type McpController } from './mcp-controller'
import { askInWindow } from './window-question'
import { DEFAULT_WINDOW_SIZE } from './window-size'
import { APP_PAGE_URL, APP_SCHEME, HANDOVER_APP_URL } from '../shared/app-origin'
import { IPC_CHANNELS } from '../shared/ipc-types'

const windows: { main?: BrowserWindow } = {}

const RENDERER_ROOT = path.join(__dirname, '../renderer')
const { ELECTRON_RENDERER_URL: rendererUrl = '' } = process.env
const developmentServerUrl = is.dev ? rendererUrl : ''
// Served by the dev server: its policy, its navigations and its URL. Every other load is the
// built page from its own origin, under the production policy and the file request filter.
const isDevelopmentServer = developmentServerUrl !== ''

/**
Prepares the built page's origin, which has to happen before the app is ready: its scheme, and,
until a start has confirmed that an earlier version's saved work was carried over, a copy of that
work taken before the browser opens the original. Answers with the read of the copy, if any.
*/
function prepareOrigin(): ReturnType<typeof startHandoverRead> | undefined {
  registerAppScheme(protocol)
  const userData = app.getPath('userData')
  return isHandoverPending(userData) ? startHandoverRead(userData) : undefined
}

const handoverRead = hasLock && !isDevelopmentServer ? prepareOrigin() : undefined

function createWindow(mcp: McpController): void {
  const mainWindow = new BrowserWindow({
    width: DEFAULT_WINDOW_SIZE.width,
    height: DEFAULT_WINDOW_SIZE.height,
    minWidth: 1000,
    minHeight: 700,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    backgroundColor: '#1e1e2e',
    icon: path.join(__dirname, '../../resources/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  windows.main = mainWindow
  // This is the app's only window, so it takes the shortcut handling here, at its construction.
  // Without `zoom` the toolkit keeps Ctrl+Minus and Ctrl+Shift+Equal from the page, which zooms
  optimizer.watchWindowShortcuts(mainWindow, { zoom: true })

  mainWindow.on('ready-to-show', () => {
    windows.main?.show()
  })

  // Block all navigation away from the app origin — prevents renderer compromise escalation
  mainWindow.webContents.on('will-navigate', (event) => {
    // The app is a single-page app — it should never navigate away from its initial URL.
    // Under the dev server, Vite HMR may trigger same-origin navigations which are safe.
    // Otherwise, block ALL navigation unconditionally.
    if (!isDevelopmentServer) {
      event.preventDefault()
    }
  })

  // The page holds back its unload while any plugin is unsaved: ask before the window closes
  const win = mainWindow
  win.webContents.on('will-prevent-unload', (event) => {
    handleWillPreventUnload(
      event,
      (options) => dialog.showMessageBoxSync(win, options),
      () => {
        emit(win.webContents, IPC_CHANNELS.WINDOW_SAVE_ALL_AND_CLOSE)
      }
    )
  })

  // Whatever page comes next, it says for itself when it takes tool calls
  const resetPage = (): void => {
    mcp.pageReset()
  }
  win.webContents.on('did-start-loading', resetPage)
  win.webContents.on('render-process-gone', resetPage)
  win.on('closed', resetPage)

  mainWindow.webContents.setWindowOpenHandler(
    createWindowOpenHandler(async (url) => shell.openExternal(url))
  )

  if (isDevelopmentServer) {
    void mainWindow.loadURL(developmentServerUrl)
  } else if (handoverRead === undefined) {
    void mainWindow.loadURL(APP_PAGE_URL)
  } else {
    void carryStorage(mainWindow, mainWindow.loadURL(HANDOVER_APP_URL), handoverRead)
  }
}

/**
The MCP server's controller, over this app's profile, dialogs, clipboard and window
*/
function createController(): McpController {
  return createMcpController({
    userData: app.getPath('userData'),
    appVersion: app.getVersion(),
    createdAt: process.getCreationTime() ?? undefined,
    host: {
      platform: process.platform,
      // Set by the portable exe, which unpacks the app elsewhere and starts it there
      portableDirectory: process.env['PORTABLE_EXECUTABLE_DIR'],
      appData: app.getPath('appData')
    },
    log,
    showMessageBox: askInWindow<BrowserWindow>(dialog, () => windows.main),
    writeClipboard: async (text) => clipboard.writeText(text),
    sendCall: (call) => {
      if (windows.main) emit(windows.main.webContents, IPC_CHANNELS.MCP_TOOL_CALL, call)
    }
  })
}

async function start(): Promise<void> {
  await app.whenReady()
  // No spell checker: it asks a Google server for a dictionary at each start that finds none. An
  // empty list of languages ends that; `setSpellCheckerEnabled(false)` still lets the request out.
  // First thing, as the session's first use is what starts the checker.
  session.defaultSession.setSpellCheckerLanguages([])
  // Electron's own menu, though the window shows none, has keys that close, minimize and fill it
  Menu.setApplicationMenu(null)
  electronApp.setAppUserModelId('com.mzpluginstudio')

  // Configure log levels based on environment
  if (is.dev) {
    log.transports.file.level = 'debug'
    log.transports.console.level = 'debug'
  } else {
    log.transports.file.level = 'info'
    log.transports.console.level = 'info'
  }

  log.info(`MZ Plugin Studio v${app.getVersion()} starting (${is.dev ? 'dev' : 'production'})`)
  log.info(`Platform: ${process.platform} ${process.arch}`)

  const csp = isDevelopmentServer ? DEV_SERVER_CSP : PRODUCTION_CSP
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp]
      }
    })
  })
  // The built page and its workers get only the files the app ships with, from their own origin
  if (!isDevelopmentServer) {
    installFileRequestFilter(session.defaultSession, RENDERER_ROOT, (url) => {
      log.warn(`Refused a file request: ${url}`)
    })
    const handler = createAppHandler(RENDERER_ROOT, bundledFiles(RENDERER_ROOT), {
      fetchFile: async (url) => net.fetch(url),
      logRefused: (urlPath) => {
        log.warn(`Refused a page request: no bundled file at ${urlPath}`)
      }
    })
    protocol.handle(APP_SCHEME, handler)
  }

  const mcp = createController()
  const dependencies: MainDependencies = {
    dialog,
    mcp,
    getWindow: () => windows.main,
    openLogFolder: async () => {
      const logPath = log.transports.file.getFile().path
      await shell.openPath(path.dirname(logPath))
    },
    setLogLevel: (level) => {
      log.transports.file.level = level
      log.transports.console.level = level
    },
    // The app's own folder: the packed archive, or the repository in development
    readLicenseTexts: async () => readLicenseTexts(path.join(__dirname, '../..')),
    // The sender check admits only this window's page, so this is the session the request came from
    flushStorage: () => {
      windows.main?.webContents.session.flushStorageData()
    }
  }
  // Only the app's own page, in the main window, may call main
  const isTrustedSender = createSenderCheck(
    () => windows.main,
    isDevelopmentServer
      ? { kind: 'dev-server', origin: new URL(developmentServerUrl).origin }
      : { kind: 'app', page: APP_PAGE_URL }
  )
  // Project folders the user opened stay granted, and dialogs open where they last chose, across
  // restarts
  setProjectRootsDirectory(app.getPath('userData'))
  handleAll(createInvokeHandlers(dependencies), isTrustedSender)
  onAll(createSendListeners(dependencies), isTrustedSender)
  // electron-log's own channel, which it registered unchecked on import, takes the same check
  routeLogChannel(isTrustedSender)

  createWindow(mcp)
  log.info('Main window created')

  // Send maximize state changes to renderer
  windows.main?.on('maximize', () => {
    if (windows.main) emit(windows.main.webContents, IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED, true)
  })
  windows.main?.on('unmaximize', () => {
    if (windows.main) emit(windows.main.webContents, IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED, false)
  })

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(mcp)
  })

  startMcp(mcp)
}

/**
Starts the MCP server if the user turned it on. Last, and nothing waits for it: the window comes
up the same whether the server does or not.
*/
function startMcp(controller: McpController): void {
  void controller.start()
  const end = { isStopped: false }
  const stopThenQuit = async (): Promise<void> => {
    try {
      await controller.stop()
    } finally {
      end.isStopped = true
      // Electron ignores a quit asked for inside this event, and a stop with nothing to wait for
      // is over before the event is
      setImmediate(() => {
        app.quit()
      })
    }
  }
  // Holds the app back while the last answers go out, for half a second at most.
  // Not 'before-quit': the close prompt can still call that quit off, and the app then runs on
  app.on('will-quit', (event) => {
    if (end.isStopped) return
    event.preventDefault()
    void stopThenQuit()
  })
}

/**
Answers a start that was refused the lock: the window the user already has comes to the front
*/
function showMainWindow(): void {
  const { main } = windows
  if (main === undefined || main.isDestroyed()) return
  if (main.isMinimized()) main.restore()
  main.focus()
  log.info('Second start on this profile: focused the main window')
}

if (hasLock) {
  app.on('second-instance', showMainWindow)
  void start()

  app.on('window-all-closed', () => {
    log.info('All windows closed, quitting')
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
} else {
  app.quit()
}
