// Decides whether the MCP server listens: only when its settings file says the user turned it on.
// It hands the endpoint in `mcp/` the key and the app's version, as that folder reads no file.
import { MCP_PATH, type McpStatus } from '../shared/mcp-tools'
import { readMcpSettings, rewriteMcpSettings, type McpSettings } from './mcp-settings'
import type { McpLog } from './mcp/protocol'
import { createMcpServer } from './mcp/server'

interface McpControllerDependencies {
  /**
  The app's user data folder, where the settings file is
  */
  userData: string
  appVersion: string
  log: McpLog
}

interface McpController {
  /**
  Listens if the settings file says so; never rejects, `status` tells how it went
  */
  start(): Promise<void>
  stop(): Promise<void>
  status(): McpStatus
}

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const isPortInUse = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'EADDRINUSE'

export function createMcpController(dependencies: McpControllerDependencies): McpController {
  const { userData, appVersion, log } = dependencies
  const current: { status: McpStatus; key: string; starting: Promise<void> } = {
    status: { state: 'off' },
    key: '',
    starting: Promise.resolve()
  }
  const server = createMcpServer({
    getKey: () => current.key,
    appVersion,
    // No tool can run yet: nothing in the window takes calls
    onCall: () => ({
      ok: false,
      kind: 'not-ready',
      message: 'The studio window is not ready to run tools.'
    }),
    log
  })

  const listen = async (settings: McpSettings): Promise<void> => {
    current.key = settings.key
    try {
      const port = await server.listen(settings.port ?? 0)
      // The port is what clients are set up with, so one that cannot be kept is not served
      if (settings.port === undefined) await rewriteMcpSettings(userData, { ...settings, port })
      current.status = { state: 'listening', url: `http://127.0.0.1:${String(port)}${MCP_PATH}` }
      log.info(`[mcp] Listening on 127.0.0.1:${String(port)}`)
    } catch (error) {
      await server.close()
      current.status = isPortInUse(error)
        ? { state: 'port-in-use' }
        : { state: 'error', error: reasonOf(error) }
      log.warn(`[mcp] Not listening: ${reasonOf(error)}`)
    }
  }

  const start = async (): Promise<void> => {
    const read = await readMcpSettings(userData)
    if (read.kind === 'ok') {
      if (read.settings.enabled) await listen(read.settings)
    } else if (read.kind !== 'absent') {
      const reason = read.kind === 'unreadable' ? read.reason : 'it is not a settings file'
      log.warn(`[mcp] Off, as its settings cannot be used: ${reason}`)
    }
  }

  return {
    start: async () => {
      current.starting = start()
      await current.starting
    },
    stop: async () => {
      await current.starting
      await server.close()
      current.status = { state: 'off' }
    },
    status: () => current.status
  }
}
