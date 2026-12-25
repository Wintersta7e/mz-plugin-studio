// The IPC contract: every channel's name, arguments and result, stated once and used by main,
// preload and renderer. `API` (what the window sees as `window.api`) is derived from it. The
// channels outside it are electron-log's, used by the page logger through the preload's log
// bridge; main registers `LOG_CHANNEL` in `src/main/ipc/registration.ts` behind the same sender
// check, with a shape check.
import type { PluginDefinition } from './types/plugin'
import type { MZProject } from './types/mz'
import type { McpStatus, McpToolCall, McpToolResult } from './mcp-tools'

export type { McpStatus } from './mcp-tools'

/**
electron-log's channel for the page's log lines to main
*/
export const LOG_CHANNEL = '__ELECTRON_LOG__'
/**
electron-log's channel for main's log lines to the page, sent only in development
*/
export const MAIN_LOG_CHANNEL = '__ELECTRON_LOG_IPC__'

export const IPC_CHANNELS = {
  // Project
  PROJECT_VALIDATE: 'project:validate',
  PROJECT_LOAD: 'project:load',

  // Plugin
  PLUGIN_SAVE: 'plugin:save',
  PLUGIN_SAVE_TO_PATH: 'plugin:save-to-path',
  PLUGIN_LOAD: 'plugin:load',
  PLUGIN_PARSE: 'plugin:parse',
  PLUGIN_READ_RAW: 'plugin:read-raw',
  PLUGIN_LIST: 'plugin:list',
  PLUGIN_READ_BY_PATH: 'plugin:read-by-path',
  PLUGIN_SCAN_HEADERS: 'plugin:scan-headers',

  // Dialog
  DIALOG_OPEN_FOLDER: 'dialog:open-folder',
  DIALOG_SAVE_FILE: 'dialog:save-file',
  DIALOG_OPEN_FILE: 'dialog:open-file',
  DIALOG_MESSAGE: 'dialog:message',

  // Window
  WINDOW_MINIMIZE: 'window-minimize',
  WINDOW_MAXIMIZE: 'window-maximize',
  WINDOW_CLOSE: 'window-close',
  WINDOW_IS_MAXIMIZED: 'window-is-maximized',
  WINDOW_MAXIMIZED_CHANGED: 'window-maximized-changed',
  WINDOW_SAVE_ALL_AND_CLOSE: 'window-save-all-and-close',

  // Logging
  LOG_OPEN_FOLDER: 'log:open-folder',
  LOG_SET_LEVEL: 'log:set-level',

  // Saved state
  STORAGE_FLUSH: 'storage:flush',

  // About the app
  ABOUT_LICENSE_TEXTS: 'about:license-texts',

  // MCP server
  MCP_STATUS: 'mcp:status',
  MCP_CONFIGURE: 'mcp:configure',
  MCP_COPY_CONNECTION: 'mcp:copy-connection',
  MCP_ATTACH: 'mcp:attach',
  MCP_TOOL_CALL: 'mcp:tool-call',
  MCP_TOOL_RESULT: 'mcp:tool-result'
} as const

/**
How the message of every request main refuses begins; the rest says why in plain words
*/
export const ACCESS_DENIED = 'Access denied: '

/**
Why main refuses a project when the user chose Cancel in the confirm before it opens
*/
export const PROJECT_OPEN_CANCELLED = 'opening the project was cancelled'

/**
The error main throws to refuse a request, for `reason`
*/
export function accessDenied(reason: string): Error {
  return new Error(`${ACCESS_DENIED}${reason}`)
}

/**
Scanned plugin header from MZ annotation block — shared across main/renderer
*/
export interface ScannedPluginHeader {
  filename: string
  name: string
  base: string[]
  orderAfter: string[]
  orderBefore: string[]
  overrides: string[]
}

/**
A plugin file the header scan could not read, and why: a class of failure, never the file's
text or its full path
*/
export interface SkippedPluginFile {
  filename: string
  reason: string
}

/**
The header scan's answer: the headers it read and the files it skipped, each in listing order
*/
export interface PluginHeaderScan {
  headers: ScannedPluginHeader[]
  skipped: SkippedPluginFile[]
}

/**
The file a tab was read from or last saved to; `sha256` null = unknown (migrated)
*/
export interface FileBase {
  path: string
  sha256: string | null
}

export type SaveConflict = 'exists-unrelated' | 'changed-on-disk' | 'would-break'

/**
What a save checks before replacing an existing file; a guarded save also checks the syntax.
`overwriteBroken` skips only `would-break`
*/
export interface SaveGuard {
  base: FileBase | null
  overwriteBroken?: boolean
}

export interface SyntaxProblem {
  message: string
  line: number | null
}

/**
The largest file, in bytes, whose text a refused save carries: far above any plugin seen, and
small enough that the refusal still reaches the page within a frame
*/
export const DISK_TEXT_MAX_BYTES = 2_097_152

/**
What a save did. A refusal to replace a file the tab does not know carries the file's text in
`diskText`, unless the file is larger than `DISK_TEXT_MAX_BYTES` or not UTF-8
*/
export type SaveResult =
  | { success: true; path: string; sha256: string; syntaxWarning?: SyntaxProblem }
  | {
      success: false
      path: string
      conflict: Exclude<SaveConflict, 'would-break'>
      diskSha256: string
      diskText?: string
    }
  | {
      success: false
      path: string
      conflict: 'would-break'
      diskSha256: string
      syntaxError?: SyntaxProblem
    }

export interface LoadedPlugin {
  plugin: PluginDefinition
  path: string
  sha256: string
}

export interface RawPluginFile {
  content: string
  path: string
  sha256: string
}

export interface MessageDialogOptions {
  type?: 'none' | 'info' | 'error' | 'question' | 'warning'
  title?: string
  message: string
  buttons?: string[]
  /**
  The button Enter chooses
  */
  defaultId?: number
  /**
  The button Escape or closing the dialog chooses
  */
  cancelId?: number
}

export interface ProjectValidation {
  valid: boolean
  error?: string
}

export interface FileFilter {
  name: string
  extensions: string[]
}

export interface SaveFileOptions {
  defaultPath?: string
  filters?: FileFilter[]
}

/**
Main picks the folder an open dialog starts in
*/
export interface OpenFileOptions {
  filters?: FileFilter[]
}

export interface OpenFolderOptions {
  /**
  A project folder: the dialog opens in the folder that holds it
  */
  defaultPath?: string
}

/**
What a pick in the folder dialog found: the RPG Maker MZ project folder that holds the picked
folder (the pick itself or up to two folders above it), or why there is none
*/
export type OpenFolderResult =
  { kind: 'project'; root: string } | { kind: 'not-project'; picked: string; reason: string }

/**
The license files the app ships with, word for word
*/
export interface LicenseTexts {
  app: string
  thirdParty: string
}

/**
A change to the MCP server; a new port comes with a new key. No message about it carries the access
key, either way.
*/
export type McpConfigureChange = { enabled: boolean } | { newKey: true } | { newPort: true }

/**
The server's state after a change was asked for; `isCancelled` when nothing was changed, as the user
said no when main asked, or as a server that listens keeps its port. Nobody then reports the change
as made.
*/
export interface McpConfigureAnswer extends McpStatus {
  isCancelled?: true
}

/**
Request/reply channels: the window calls, main answers; each entry is main's handler signature
*/
interface InvokeContract {
  [IPC_CHANNELS.PROJECT_VALIDATE]: (path: string) => ProjectValidation
  [IPC_CHANNELS.PROJECT_LOAD]: (path: string) => MZProject
  [IPC_CHANNELS.PLUGIN_SAVE]: (
    projectPath: string,
    filename: string,
    content: string,
    guard: SaveGuard
  ) => SaveResult
  [IPC_CHANNELS.PLUGIN_SAVE_TO_PATH]: (
    filePath: string,
    content: string,
    guard?: SaveGuard
  ) => SaveResult
  [IPC_CHANNELS.PLUGIN_LOAD]: (projectPath: string, filename: string) => LoadedPlugin
  [IPC_CHANNELS.PLUGIN_PARSE]: (content: string) => PluginDefinition
  [IPC_CHANNELS.PLUGIN_READ_RAW]: (projectPath: string, filename: string) => RawPluginFile
  [IPC_CHANNELS.PLUGIN_LIST]: (projectPath: string) => string[]
  [IPC_CHANNELS.PLUGIN_READ_BY_PATH]: (filePath: string) => string
  [IPC_CHANNELS.PLUGIN_SCAN_HEADERS]: (projectPath: string) => PluginHeaderScan
  [IPC_CHANNELS.DIALOG_OPEN_FOLDER]: (options?: OpenFolderOptions) => OpenFolderResult | null
  [IPC_CHANNELS.DIALOG_SAVE_FILE]: (options?: SaveFileOptions) => string | null
  [IPC_CHANNELS.DIALOG_OPEN_FILE]: (options?: OpenFileOptions) => string | null
  [IPC_CHANNELS.DIALOG_MESSAGE]: (options: MessageDialogOptions) => number
  [IPC_CHANNELS.WINDOW_IS_MAXIMIZED]: () => boolean
  [IPC_CHANNELS.LOG_OPEN_FOLDER]: () => void
  [IPC_CHANNELS.ABOUT_LICENSE_TEXTS]: () => LicenseTexts
  [IPC_CHANNELS.MCP_STATUS]: () => McpStatus
  [IPC_CHANNELS.MCP_CONFIGURE]: (change: McpConfigureChange) => McpConfigureAnswer
  [IPC_CHANNELS.MCP_COPY_CONNECTION]: () => void
  [IPC_CHANNELS.MCP_ATTACH]: () => void
  [IPC_CHANNELS.MCP_TOOL_RESULT]: (callId: string, result: McpToolResult) => void
}

/**
One-way channels from the window to main
*/
interface SendContract {
  [IPC_CHANNELS.WINDOW_MINIMIZE]: []
  [IPC_CHANNELS.WINDOW_MAXIMIZE]: []
  [IPC_CHANNELS.WINDOW_CLOSE]: []
  [IPC_CHANNELS.LOG_SET_LEVEL]: [debug: boolean]
  [IPC_CHANNELS.STORAGE_FLUSH]: []
}

/**
One-way channels from main to the window
*/
interface EventContract {
  [IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED]: [isMaximized: boolean]
  [IPC_CHANNELS.WINDOW_SAVE_ALL_AND_CLOSE]: []
  [IPC_CHANNELS.MCP_TOOL_CALL]: [call: McpToolCall]
}

export type InvokeChannel = keyof InvokeContract
export type SendChannel = keyof SendContract
export type EventChannel = keyof EventContract
export type InvokeArgs<C extends InvokeChannel> = Parameters<InvokeContract[C]>
export type InvokeResult<C extends InvokeChannel> = ReturnType<InvokeContract[C]>
export type SendArgs<C extends SendChannel> = SendContract[C]
export type EventArgs<C extends EventChannel> = EventContract[C]

export const INVOKE_CHANNELS = [
  IPC_CHANNELS.PROJECT_VALIDATE,
  IPC_CHANNELS.PROJECT_LOAD,
  IPC_CHANNELS.PLUGIN_SAVE,
  IPC_CHANNELS.PLUGIN_SAVE_TO_PATH,
  IPC_CHANNELS.PLUGIN_LOAD,
  IPC_CHANNELS.PLUGIN_PARSE,
  IPC_CHANNELS.PLUGIN_READ_RAW,
  IPC_CHANNELS.PLUGIN_LIST,
  IPC_CHANNELS.PLUGIN_READ_BY_PATH,
  IPC_CHANNELS.PLUGIN_SCAN_HEADERS,
  IPC_CHANNELS.DIALOG_OPEN_FOLDER,
  IPC_CHANNELS.DIALOG_SAVE_FILE,
  IPC_CHANNELS.DIALOG_OPEN_FILE,
  IPC_CHANNELS.DIALOG_MESSAGE,
  IPC_CHANNELS.WINDOW_IS_MAXIMIZED,
  IPC_CHANNELS.LOG_OPEN_FOLDER,
  IPC_CHANNELS.ABOUT_LICENSE_TEXTS,
  IPC_CHANNELS.MCP_STATUS,
  IPC_CHANNELS.MCP_CONFIGURE,
  IPC_CHANNELS.MCP_COPY_CONNECTION,
  IPC_CHANNELS.MCP_ATTACH,
  IPC_CHANNELS.MCP_TOOL_RESULT
] as const satisfies readonly InvokeChannel[]

export const SEND_CHANNELS = [
  IPC_CHANNELS.WINDOW_MINIMIZE,
  IPC_CHANNELS.WINDOW_MAXIMIZE,
  IPC_CHANNELS.WINDOW_CLOSE,
  IPC_CHANNELS.LOG_SET_LEVEL,
  IPC_CHANNELS.STORAGE_FLUSH
] as const satisfies readonly SendChannel[]

/**
@internal exported for tests
*/
export const EVENT_CHANNELS = [
  IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED,
  IPC_CHANNELS.WINDOW_SAVE_ALL_AND_CLOSE,
  IPC_CHANNELS.MCP_TOOL_CALL
] as const satisfies readonly EventChannel[]

type Invoker<C extends InvokeChannel> = (...args: InvokeArgs<C>) => Promise<InvokeResult<C>>
type Sender<C extends SendChannel> = (...args: SendArgs<C>) => void
type Subscriber<C extends EventChannel> = (callback: (...args: EventArgs<C>) => void) => () => void

interface ProjectAPI {
  validate: Invoker<typeof IPC_CHANNELS.PROJECT_VALIDATE>
  load: Invoker<typeof IPC_CHANNELS.PROJECT_LOAD>
}

interface PluginAPI {
  save: Invoker<typeof IPC_CHANNELS.PLUGIN_SAVE>
  saveToPath: Invoker<typeof IPC_CHANNELS.PLUGIN_SAVE_TO_PATH>
  load: Invoker<typeof IPC_CHANNELS.PLUGIN_LOAD>
  parse: Invoker<typeof IPC_CHANNELS.PLUGIN_PARSE>
  readRaw: Invoker<typeof IPC_CHANNELS.PLUGIN_READ_RAW>
  list: Invoker<typeof IPC_CHANNELS.PLUGIN_LIST>
  readByPath: Invoker<typeof IPC_CHANNELS.PLUGIN_READ_BY_PATH>
  scanHeaders: Invoker<typeof IPC_CHANNELS.PLUGIN_SCAN_HEADERS>
}

interface DialogAPI {
  openFolder: Invoker<typeof IPC_CHANNELS.DIALOG_OPEN_FOLDER>
  saveFile: Invoker<typeof IPC_CHANNELS.DIALOG_SAVE_FILE>
  openFile: Invoker<typeof IPC_CHANNELS.DIALOG_OPEN_FILE>
  message: Invoker<typeof IPC_CHANNELS.DIALOG_MESSAGE>
}

interface WindowAPI {
  minimize: Sender<typeof IPC_CHANNELS.WINDOW_MINIMIZE>
  maximize: Sender<typeof IPC_CHANNELS.WINDOW_MAXIMIZE>
  close: Sender<typeof IPC_CHANNELS.WINDOW_CLOSE>
  isMaximized: Invoker<typeof IPC_CHANNELS.WINDOW_IS_MAXIMIZED>
  onMaximizeChange: Subscriber<typeof IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED>
  /**
  Calls back when the user, asked about a closing window, chose to save everything and then close it
  */
  onSaveAllAndClose: Subscriber<typeof IPC_CHANNELS.WINDOW_SAVE_ALL_AND_CLOSE>
  /**
  Shows the whole page at `factor` times its plain size; the preload does it without asking main
  */
  setZoomFactor: (factor: number) => void
}

interface LogAPI {
  openFolder: Invoker<typeof IPC_CHANNELS.LOG_OPEN_FOLDER>
  setLevel: Sender<typeof IPC_CHANNELS.LOG_SET_LEVEL>
}

interface StorageAPI {
  /**
  Has main write the page's saved state to disk now, instead of seconds later
  */
  flush: Sender<typeof IPC_CHANNELS.STORAGE_FLUSH>
}

interface AboutAPI {
  licenseTexts: Invoker<typeof IPC_CHANNELS.ABOUT_LICENSE_TEXTS>
}

interface McpAPI {
  status: Invoker<typeof IPC_CHANNELS.MCP_STATUS>
  /**
  Turning the server on and taking a new key first ask the user in main's own dialog
  */
  configure: Invoker<typeof IPC_CHANNELS.MCP_CONFIGURE>
  /**
  Has main put the server's address and access key on the clipboard, on Windows with how to start
  the relay; rejects unless it listens
  */
  copyConnection: Invoker<typeof IPC_CHANNELS.MCP_COPY_CONNECTION>
  /**
  Calls back with each tool call for the page to run; each is answered once through `toolResult`
  */
  onToolCall: Subscriber<typeof IPC_CHANNELS.MCP_TOOL_CALL>
  /**
  Rejects a result of the wrong shape or over the size limit, which then answers nothing
  */
  toolResult: Invoker<typeof IPC_CHANNELS.MCP_TOOL_RESULT>
  /**
  Tells main that the page takes tool calls from now on
  */
  attach: Invoker<typeof IPC_CHANNELS.MCP_ATTACH>
}

/**
What the preload exposes as `window.api`
*/
export interface API {
  project: ProjectAPI
  plugin: PluginAPI
  dialog: DialogAPI
  window: WindowAPI
  log: LogAPI
  storage: StorageAPI
  about: AboutAPI
  mcp: McpAPI
}
