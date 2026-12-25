import { contextBridge, webFrame } from 'electron'
import { IPC_CHANNELS, type API } from '../shared/ipc-types'
import { invoke, onMainLogLine, send, sendLogLine, subscribe } from './ipc'

const api: API = {
  project: {
    validate: async (path) => invoke(IPC_CHANNELS.PROJECT_VALIDATE, path),
    load: async (path) => invoke(IPC_CHANNELS.PROJECT_LOAD, path)
  },
  plugin: {
    save: async (projectPath, filename, content, guard) =>
      invoke(IPC_CHANNELS.PLUGIN_SAVE, projectPath, filename, content, guard),
    saveToPath: async (filePath, content, guard) =>
      invoke(IPC_CHANNELS.PLUGIN_SAVE_TO_PATH, filePath, content, guard),
    load: async (projectPath, filename) => invoke(IPC_CHANNELS.PLUGIN_LOAD, projectPath, filename),
    parse: async (content) => invoke(IPC_CHANNELS.PLUGIN_PARSE, content),
    readRaw: async (projectPath, filename) =>
      invoke(IPC_CHANNELS.PLUGIN_READ_RAW, projectPath, filename),
    list: async (projectPath) => invoke(IPC_CHANNELS.PLUGIN_LIST, projectPath),
    readByPath: async (filePath) => invoke(IPC_CHANNELS.PLUGIN_READ_BY_PATH, filePath),
    scanHeaders: async (projectPath) => invoke(IPC_CHANNELS.PLUGIN_SCAN_HEADERS, projectPath)
  },
  dialog: {
    // The main handlers read fields of `options`, so it is never sent missing
    openFolder: async (options = {}) => invoke(IPC_CHANNELS.DIALOG_OPEN_FOLDER, options),
    saveFile: async (options = {}) => invoke(IPC_CHANNELS.DIALOG_SAVE_FILE, options),
    openFile: async (options = {}) => invoke(IPC_CHANNELS.DIALOG_OPEN_FILE, options),
    message: async (options) => invoke(IPC_CHANNELS.DIALOG_MESSAGE, options)
  },
  window: {
    minimize: () => {
      send(IPC_CHANNELS.WINDOW_MINIMIZE)
    },
    maximize: () => {
      send(IPC_CHANNELS.WINDOW_MAXIMIZE)
    },
    close: () => {
      send(IPC_CHANNELS.WINDOW_CLOSE)
    },
    isMaximized: async () => invoke(IPC_CHANNELS.WINDOW_IS_MAXIMIZED),
    onMaximizeChange: (callback) => subscribe(IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED, callback),
    onSaveAllAndClose: (callback) => subscribe(IPC_CHANNELS.WINDOW_SAVE_ALL_AND_CLOSE, callback),
    setZoomFactor: (factor) => {
      webFrame.setZoomFactor(factor)
    }
  },
  log: {
    openFolder: async () => invoke(IPC_CHANNELS.LOG_OPEN_FOLDER),
    setLevel: (debug) => {
      send(IPC_CHANNELS.LOG_SET_LEVEL, debug)
    }
  },
  storage: {
    flush: () => {
      send(IPC_CHANNELS.STORAGE_FLUSH)
    }
  },
  about: {
    licenseTexts: async () => invoke(IPC_CHANNELS.ABOUT_LICENSE_TEXTS)
  },
  mcp: {
    status: async () => invoke(IPC_CHANNELS.MCP_STATUS),
    configure: async (change) => invoke(IPC_CHANNELS.MCP_CONFIGURE, change),
    copyConnection: async () => invoke(IPC_CHANNELS.MCP_COPY_CONNECTION),
    onToolCall: (callback) => subscribe(IPC_CHANNELS.MCP_TOOL_CALL, callback),
    toolResult: async (callId, result) => invoke(IPC_CHANNELS.MCP_TOOL_RESULT, callId, result),
    attach: async () => invoke(IPC_CHANNELS.MCP_ATTACH)
  }
}

contextBridge.exposeInMainWorld('api', api)

// The page logger (electron-log's renderer entry) writes through this bridge. It asks main
// nothing while the page loads: a request then would come before main can tell which page sent it.
contextBridge.exposeInMainWorld('__electronLog', {
  sendToMain: (line: Record<string, unknown>) => {
    sendLogLine(line)
  }
})
// The page logger prints main's own lines, which main sends only in development
onMainLogLine((line) => {
  window.postMessage({ cmd: 'message', ...line })
})
