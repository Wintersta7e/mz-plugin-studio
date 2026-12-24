// The channels Settings drives the MCP server through. No answer of theirs carries the access key.
import type {
  InvokeResult,
  InvokeArgs,
  IPC_CHANNELS,
  McpConfigureChange
} from '../../shared/ipc-types'
import { invalidArguments, isRecord } from './arguments'
import type { InvokeHandlers } from './registration'

type StatusChannel = typeof IPC_CHANNELS.MCP_STATUS
type ConfigureChannel = typeof IPC_CHANNELS.MCP_CONFIGURE
type CopyChannel = typeof IPC_CHANNELS.MCP_COPY_CONNECTION

/**
What the channels need of the server's controller
*/
export interface McpPort {
  status(): Promise<InvokeResult<StatusChannel>>
  configure(...args: InvokeArgs<ConfigureChannel>): Promise<InvokeResult<ConfigureChannel>>
  copyConnection(): Promise<void>
}

/**
Exactly one change: a request that names two, or anything else, is refused rather than half done
*/
function checkChange(value: unknown): McpConfigureChange {
  if (isRecord(value) && Object.keys(value).length === 1) {
    const { enabled, newKey, newPort } = value
    if (typeof enabled === 'boolean') return { enabled }
    if (newKey === true) return { newKey }
    if (newPort === true) return { newPort }
  }
  throw invalidArguments('mcp:configure')
}

export function createMcpHandlers(
  mcp: McpPort
): Pick<InvokeHandlers, StatusChannel | ConfigureChannel | CopyChannel> {
  return {
    'mcp:status': { access: 'none', check: () => [], run: async () => mcp.status() },
    'mcp:configure': {
      access: 'none',
      check: (raw) => [checkChange(raw[0])],
      run: async (change) => mcp.configure(change)
    },
    'mcp:copy-connection': {
      access: 'none',
      check: () => [],
      run: async () => mcp.copyConnection()
    }
  }
}
