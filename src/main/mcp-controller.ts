// Turns the MCP server on and off, and decides whether it listens at a start: only when its
// settings file says the user turned it on. It hands the endpoint in `mcp/` the key and the app's
// version, as that folder reads no file.
import { setTimeout as sleep } from 'node:timers/promises'
import type { Dialog } from 'electron'
import type { McpConfigureChange } from '../shared/ipc-types'
import {
  MCP_PATH,
  MCP_SETTINGS_FILE,
  type McpStatus,
  type McpToolCall,
  type McpToolResult
} from '../shared/mcp-tools'
import { connectionText, type McpHost } from './mcp-connection'
import {
  createMcpKey,
  readMcpSettings,
  withoutPid,
  writeMcpSettings,
  type McpSettings
} from './mcp-settings'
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
  dialog: Pick<Dialog, 'showMessageBox'>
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
  configure(change: McpConfigureChange): Promise<McpStatus>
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

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
What a bind fails with when the port is not to be had: another program has it, or the system keeps it,
as Windows does with ranges of ports that can change at a restart
*/
const PORT_REFUSED: ReadonlySet<unknown> = new Set(['EADDRINUSE', 'EACCES'])

const isPortRefused = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && PORT_REFUSED.has(error.code)

const NO_SETTINGS = `The settings file ${MCP_SETTINGS_FILE} is missing or damaged. Turn the server off and on again.`

/**
Asks in a native message box, main's own, so that no page can turn the server on without the user.
Cancel is both the Enter and the Esc button. Returns whether the user chose to turn it on.
*/
async function isTurnOnConfirmed(dialog: Pick<Dialog, 'showMessageBox'>): Promise<boolean> {
  const buttons = ['Turn On', 'Cancel']
  const cancel = buttons.indexOf('Cancel')
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    title: 'MZ Plugin Studio',
    message: 'Turn on the MCP server?',
    detail:
      'Programs on this computer that have the access key can then read and change the plugins open in the studio, and save them into the open project. A saved plugin is code that your game runs.\n\nOther computers cannot reach the server. You can turn it off again in Settings.',
    buttons,
    defaultId: cancel,
    cancelId: cancel
  })
  return response === buttons.indexOf('Turn On')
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
`settings` with this process while it listens, and with none while it does not
*/
const withPid = ({ status, process: own }: Running, settings: McpSettings): McpSettings =>
  status.state === 'listening' ? { ...withoutPid(settings), ...own } : withoutPid(settings)

/**
Listens as `settings` say, on a free port when they name none; answers them with the port it got
and the process that has it
*/
async function listen(mcp: Running, settings: McpSettings): Promise<McpSettings> {
  await cutOff(mcp, 'close')
  mcp.key = settings.key
  try {
    const port = await mcp.server.listen(settings.port ?? 0)
    mcp.status = { state: 'listening', url: `http://127.0.0.1:${String(port)}${MCP_PATH}` }
    return withPid(mcp, { ...settings, port })
  } catch (error) {
    mcp.status = isPortRefused(error)
      ? { state: 'port-in-use' }
      : { state: 'error', error: reasonOf(error) }
    mcp.log.warn(`[mcp] Not listening: ${reasonOf(error)}`)
    return withPid(mcp, settings)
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
    const reason = read.kind === 'unreadable' ? read.reason : 'it is not a settings file'
    log.warn(`[mcp] Off, as its settings cannot be used: ${reason}`)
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

async function turnOn(mcp: Running, dialog: Pick<Dialog, 'showMessageBox'>): Promise<McpStatus> {
  const before = mcp.status
  const isAnswered = before.state === 'listening' || !(await isTurnOnConfirmed(dialog))
  if (isAnswered) return before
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
    await writeMcpSettings(userData, { ...withoutPid(read.settings), enabled: false }, true)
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
    await writeMcpSettings(mcp.userData, withPid(mcp, { ...settings, key }), true)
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

async function renew(mcp: Running, part: 'key' | 'port'): Promise<McpStatus> {
  // Neither asks the user, so neither may be a way to turn the server on
  if (mcp.status.state === 'off') return mcp.status
  const read = await readMcpSettings(mcp.userData)
  if (read.kind === 'unreadable') return refused(mcp, read.reason)
  if (read.kind !== 'ok' || !read.settings.enabled) return refused(mcp, NO_SETTINGS)
  return part === 'key' ? takeNewKey(mcp, read.settings) : takeNewPort(mcp, read.settings)
}

/**
How long the end of the app waits for the settings file at most
*/
const LAST_WRITE_MS = 500

/**
Takes the process out of the settings file; never rejects
*/
async function forgetPid({ userData, log }: Running): Promise<void> {
  const read = await readMcpSettings(userData)
  if (read.kind !== 'ok' || read.settings.pid === undefined) return
  try {
    await writeMcpSettings(userData, withoutPid(read.settings), true)
  } catch (error) {
    log.warn(`[mcp] This process could not be taken out of the settings: ${reasonOf(error)}`)
  }
}

interface Turns {
  /**
  Runs a step once every earlier one is through, failed or not
  */
  inTurn: <T>(step: () => Promise<T>) => Promise<T>
  /**
  No step runs or waits
  */
  isIdle: () => boolean
}

function createTurns(): Turns {
  const queue = { last: Promise.resolve(), open: 0 }
  return {
    inTurn: async (step) => {
      const { last } = queue
      const turn = Promise.withResolvers<undefined>()
      queue.last = turn.promise
      queue.open += 1
      await last
      try {
        return await step()
      } finally {
        queue.open -= 1
        turn.resolve(undefined)
      }
    },
    isIdle: () => queue.open === 0
  }
}

export function createMcpController(dependencies: McpControllerDependencies): McpController {
  const { userData, appVersion, createdAt, host, log, dialog, writeClipboard, sendCall } =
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
      ...(createdAt !== undefined && { pidCreatedAt: Math.floor(createdAt) })
    },
    log,
    status: { state: 'off' },
    key: ''
  }
  const { inTurn, isIdle } = createTurns()
  const begun = { start: Promise.resolve() }

  return {
    start: async () => {
      begun.start = inTurn(async () => startSaved(mcp))
      await begun.start
    },
    // Not in turn: a question to the user that is still open would hold back the end of the app
    stop: async () => {
      // A change under way may be about to save a new key or port, which a second write could undo.
      // The process then stays in the file, as after a crash.
      const forgotten = isIdle()
        ? Promise.race([
            inTurn(async () => forgetPid(mcp)),
            sleep(LAST_WRITE_MS, undefined, { ref: false })
          ])
        : undefined
      await cutOff(mcp, 'close')
      mcp.status = { state: 'off' }
      await forgotten
    },
    status: async () => {
      await begun.start
      return mcp.status
    },
    configure: async (change) =>
      inTurn(async () => {
        if ('enabled' in change) return change.enabled ? turnOn(mcp, dialog) : turnOff(mcp)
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
