// Turns the MCP server on and off, and decides whether it listens at a start: only when its
// settings file says the user turned it on. It hands the endpoint in `mcp/` the key and the app's
// version, as that folder reads no file.
import type { MessageBoxOptions, MessageBoxReturnValue } from 'electron'
import type { McpConfigureAnswer, McpConfigureChange } from '../shared/ipc-types'
import {
  MCP_PATH,
  MCP_SETTINGS_FILE,
  type McpStatus,
  type McpToolCall,
  type McpToolResult
} from '../shared/mcp-tools'
import { reasonOf } from '../shared/unknown-value'
import { connectionText, type McpHost } from './mcp-connection'
import { createMcpKey, readMcpSettings, writeMcpSettings, type McpSettings } from './mcp-settings'
import { createCallQueue, type CallQueue } from './mcp/calls'
import type { McpLog } from './mcp/protocol'
import { createMcpServer, type McpServer } from './mcp/server'

interface McpControllerDependencies {
  /**
  The app's user data folder, where the settings file is
  */
  userData: string
  appVersion: string
  /**
  When this process was created, in milliseconds since 1970, a fraction included; none when the
  system does not say
  */
  createdAt: number | undefined
  host: McpHost
  log: McpLog
  /**
  Asks the user in a native message box of the app's window, which waits for the answer
  */
  showMessageBox: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>
  writeClipboard: (text: string) => Promise<void>
  /**
  Hands a tool call to the window's page
  */
  sendCall: (call: McpToolCall) => void
}

export interface McpController {
  /**
  Listens if the settings file says so; never rejects, `status` tells how it went
  */
  start(): Promise<void>
  /**
  Stops at once, whatever else is under way: for the end of the app
  */
  stop(): Promise<void>
  /**
  What the server is doing, once the start is through
  */
  status(): Promise<McpStatus>
  /**
  Makes one change and answers the state after it. A change that cannot be saved is not made: the
  answer is then the state as it was, with why. Only turning off is made all the same, and the
  answer says that it does not last.
  */
  configure(change: McpConfigureChange): Promise<McpConfigureAnswer>
  /**
  Puts the address and the key on the clipboard, on Windows with how to start the relay; rejects
  unless the server listens
  */
  copyConnection(): Promise<void>
  /**
  The window's page takes tool calls from now on
  */
  attach(): void
  /**
  The window's page is gone, or a new one loads: no tool runs until `attach`
  */
  pageReset(): void
  /**
  Takes the page's answer to the call it was sent as `callId`
  */
  result(callId: string, result: McpToolResult): void
}

/**
What a bind fails with when the port is not to be had: another program has it, or the system keeps it,
as Windows does with ranges of ports that can change at a restart
*/
const PORT_REFUSED: ReadonlySet<unknown> = new Set(['EADDRINUSE', 'EACCES'])

const isPortRefused = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && PORT_REFUSED.has(error.code)

/**
Why a server the user may have turned on did not start. A file that cannot be read may still hold
the key in use; a damaged one is written anew.
*/
const NOT_STARTED = `The server did not start, because its settings file ${MCP_SETTINGS_FILE}`
const DAMAGED = `${NOT_STARTED} is damaged. When you turn it on, it gets a new port and a new access key, so every program that connects to the address needs the new connection.`
const unreadable = (reason: string): string =>
  `${NOT_STARTED} cannot be read. Once it can be, turn the server on. The reason: ${reason}`

const NO_SETTINGS = `The settings file ${MCP_SETTINGS_FILE} is missing or damaged. Turn the server off and on again.`

/**
What main asks before a change that must not happen by one click, or without the user at all
*/
interface Question {
  message: string
  detail: string
  /**
  The label of the button that says yes
  */
  yes: string
}

const TURN_ON: Question = {
  message: 'Turn on the MCP server?',
  detail:
    'Programs on this computer that have the access key can then read and change the plugins open in the studio, and save them into the open project. A saved plugin is code that your game runs.\n\nOther computers cannot reach the server. You can turn it off again in Settings.',
  yes: 'Turn On'
}

const NEW_KEY: Question = {
  message: 'Make a new access key?',
  detail:
    'The old key stops working at once, and every program that connects to the address is cut off. Each of them needs the new connection: choose Copy Connection afterwards and enter it there.\n\nThis cannot be undone.',
  yes: 'Make New Key'
}

/**
Asks in a native message box, main's own, so that no page can answer for the user. Cancel is both
the Enter and the Esc button. Returns whether the user said yes.
*/
async function isConfirmed(
  { showMessageBox }: Running,
  { message, detail, yes }: Question
): Promise<boolean> {
  const buttons = [yes, 'Cancel']
  const cancel = buttons.indexOf('Cancel')
  const { response } = await showMessageBox({
    type: 'warning',
    title: 'MZ Plugin Studio',
    message,
    detail,
    buttons,
    defaultId: cancel,
    cancelId: cancel
  })
  return response === buttons.indexOf(yes)
}

/**
The server and what is true of it now; each step below reads and changes it
*/
interface Running {
  readonly server: McpServer
  readonly calls: CallQueue
  readonly userData: string
  readonly process: Pick<McpSettings, 'pid' | 'pidCreatedAt'>
  readonly log: McpLog
  readonly showMessageBox: McpControllerDependencies['showMessageBox']
  status: McpStatus
  key: string
}

function refused(mcp: Running, reason: string): McpStatus {
  mcp.log.warn(`[mcp] Not changed: ${reason}`)
  return { ...mcp.status, error: reason }
}

/**
Stops the server, or only drops its connections. Every call is answered first, so that its client
learns what became of it.
*/
async function cutOff({ calls, server }: Running, how: 'close' | 'dropConnections'): Promise<void> {
  calls.stop()
  await server[how]()
}

/**
Listens as `settings` say, on a free port when they name none; answers them with the port it got
and the process that has it, or as they were when it got none
*/
async function listen(mcp: Running, settings: McpSettings): Promise<McpSettings> {
  await cutOff(mcp, 'close')
  mcp.key = settings.key
  try {
    const port = await mcp.server.listen(settings.port ?? 0)
    mcp.status = { state: 'listening', url: `http://127.0.0.1:${String(port)}${MCP_PATH}` }
    return { ...settings, port, ...mcp.process }
  } catch (error) {
    mcp.status = isPortRefused(error)
      ? { state: 'port-in-use' }
      : { state: 'error', error: reasonOf(error) }
    mcp.log.warn(`[mcp] Not listening: ${reasonOf(error)}`)
    return settings
  }
}

function logListening({ status, log }: Running, port: number | undefined): void {
  if (status.state === 'listening') log.info(`[mcp] Listening on 127.0.0.1:${String(port)}`)
}

async function startSaved(mcp: Running): Promise<void> {
  const { userData, log } = mcp
  const read = await readMcpSettings(userData)
  if (read.kind === 'absent') return
  if (read.kind !== 'ok') {
    const isDamaged = read.kind === 'invalid'
    const reason = isDamaged ? 'it is not a settings file' : read.reason
    log.warn(`[mcp] Off, as its settings cannot be used: ${reason}`)
    mcp.status = { state: 'off', error: isDamaged ? DAMAGED : unreadable(reason) }
    return
  }
  if (!read.settings.enabled) return
  const settings = await listen(mcp, read.settings)
  const isPortKept = settings.port === read.settings.port
  const isProcessKept =
    settings.pid === read.settings.pid && settings.pidCreatedAt === read.settings.pidCreatedAt
  try {
    if (!isPortKept || !isProcessKept) {
      await writeMcpSettings(userData, settings, true)
    }
    logListening(mcp, settings.port)
  } catch (error) {
    if (isPortKept) {
      // Only the relay asks for the process, and it is not the only way in
      logListening(mcp, settings.port)
      log.warn(
        `[mcp] The relay will not connect, as the settings do not name this process: ${reasonOf(error)}`
      )
      return
    }
    // The port is what clients are set up with, so one that cannot be kept is not served
    await cutOff(mcp, 'close')
    mcp.status = { state: 'error', error: reasonOf(error) }
    log.warn(`[mcp] Not listening: ${reasonOf(error)}`)
  }
}

const notTurnedOn = (mcp: Running, reason: string): McpStatus =>
  refused(mcp, `The server was not turned on: ${reason}`)

async function turnOn(mcp: Running): Promise<McpConfigureAnswer> {
  const before = mcp.status
  if (before.state === 'listening') return before
  if (!(await isConfirmed(mcp, TURN_ON))) return { ...before, isCancelled: true }
  const read = await readMcpSettings(mcp.userData)
  if (read.kind === 'unreadable') return notTurnedOn(mcp, read.reason)
  const kept = read.kind === 'ok' ? read.settings : { key: createMcpKey() }
  const settings = await listen(mcp, { ...kept, enabled: true })
  try {
    await writeMcpSettings(mcp.userData, settings, read.kind !== 'absent')
  } catch (error) {
    await cutOff(mcp, 'close')
    mcp.status = before
    return notTurnedOn(mcp, reasonOf(error))
  }
  logListening(mcp, settings.port)
  return mcp.status
}

/**
Has the settings file say that the server is off; answers why it could not, or undefined
*/
async function saveOff(userData: string): Promise<string | undefined> {
  const read = await readMcpSettings(userData)
  if (read.kind === 'unreadable') return read.reason
  // With no file, or a damaged one, the next start finds the server off anyway
  if (read.kind !== 'ok') return undefined
  try {
    await writeMcpSettings(userData, { ...read.settings, enabled: false }, true)
    return undefined
  } catch (error) {
    return reasonOf(error)
  }
}

async function turnOff(mcp: Running): Promise<McpStatus> {
  // First of all, and whatever comes of the file: the user asked for a closed door
  await cutOff(mcp, 'close')
  mcp.status = { state: 'off' }
  const reason = await saveOff(mcp.userData)
  if (reason === undefined) {
    mcp.log.info('[mcp] Off')
    return mcp.status
  }
  mcp.log.warn(`[mcp] Off until the next start, as that was not saved: ${reason}`)
  return {
    ...mcp.status,
    error: `It is off now, but expect it to be on again the next time the studio starts, because its settings could not be changed: ${reason}`
  }
}

async function takeNewKey(mcp: Running, settings: McpSettings): Promise<McpStatus> {
  const key = createMcpKey()
  try {
    // The start may have failed to save which process listens
    const own = mcp.status.state === 'listening' ? mcp.process : {}
    await writeMcpSettings(mcp.userData, { ...settings, key, ...own }, true)
  } catch (error) {
    return refused(mcp, reasonOf(error))
  }
  mcp.key = key
  // One that is open was let in with the old key
  await cutOff(mcp, 'dropConnections')
  mcp.log.info('[mcp] New access key')
  return mcp.status
}

async function takeNewPort(mcp: Running, settings: McpSettings): Promise<McpStatus> {
  // Programs still call the old port, and send the key to whatever other program holds it
  const moved = await listen(mcp, { enabled: settings.enabled, key: createMcpKey() })
  try {
    await writeMcpSettings(mcp.userData, moved, true)
  } catch (error) {
    await listen(mcp, settings)
    return refused(mcp, reasonOf(error))
  }
  mcp.log.info('[mcp] New access key')
  logListening(mcp, moved.port)
  return mcp.status
}

async function renew(mcp: Running, part: 'key' | 'port'): Promise<McpConfigureAnswer> {
  const { state } = mcp.status
  // Neither asks whether the server may be on, so neither may be a way to turn it on. A new port
  // comes without a question, so only while there is no program it could cut off
  if (state === 'off') return mcp.status
  if (part === 'port' && state === 'listening') return { ...mcp.status, isCancelled: true }
  if (part === 'key' && !(await isConfirmed(mcp, NEW_KEY))) {
    return { ...mcp.status, isCancelled: true }
  }
  const read = await readMcpSettings(mcp.userData)
  if (read.kind === 'unreadable') return refused(mcp, read.reason)
  if (read.kind !== 'ok' || !read.settings.enabled) return refused(mcp, NO_SETTINGS)
  return part === 'key' ? takeNewKey(mcp, read.settings) : takeNewPort(mcp, read.settings)
}

/**
Answers a function that runs a step once every earlier one is through, failed or not
*/
function createTurns(): <T>(step: () => Promise<T>) => Promise<T> {
  const queue = { last: Promise.resolve() }
  return async (step) => {
    const { last } = queue
    const turn = Promise.withResolvers<undefined>()
    queue.last = turn.promise
    await last
    try {
      return await step()
    } finally {
      turn.resolve(undefined)
    }
  }
}

export function createMcpController(dependencies: McpControllerDependencies): McpController {
  const { userData, appVersion, createdAt, host, log, showMessageBox, writeClipboard, sendCall } =
    dependencies
  const calls = createCallQueue({ send: sendCall, log })
  const server = createMcpServer({
    getKey: () => mcp.key,
    appVersion,
    onCall: async (request, id) => calls.submit(request, id),
    onCancel: (id) => {
      calls.cancel(id)
    },
    log
  })
  const mcp: Running = {
    server,
    calls,
    userData,
    process: {
      pid: process.pid,
      // Rounded down, as the relay does with the system's finer count
      pidCreatedAt: createdAt === undefined ? undefined : Math.floor(createdAt)
    },
    log,
    showMessageBox,
    status: { state: 'off' },
    key: ''
  }
  const inTurn = createTurns()
  const begun = { start: Promise.resolve() }

  return {
    start: async () => {
      begun.start = inTurn(async () => startSaved(mcp))
      await begun.start
    },
    // Not in turn: a question to the user that is still open would hold back the end of the app
    stop: async () => {
      await cutOff(mcp, 'close')
      mcp.status = { state: 'off' }
    },
    status: async () => {
      await begun.start
      return mcp.status
    },
    configure: async (change) =>
      inTurn(async () => {
        if ('enabled' in change) return change.enabled ? turnOn(mcp) : turnOff(mcp)
        return renew(mcp, 'newKey' in change ? 'key' : 'port')
      }),
    copyConnection: async () =>
      inTurn(async () => {
        const { url } = mcp.status
        if (url === undefined) throw new Error('The MCP server is not on')
        await writeClipboard(await connectionText({ url, key: mcp.key }, userData, host))
      }),
    attach: () => {
      calls.attach()
    },
    pageReset: () => {
      calls.pageReset()
    },
    result: (callId, result) => {
      calls.result(callId, result)
    }
  }
}
