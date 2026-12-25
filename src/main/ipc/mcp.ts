// The channels of the MCP server: those Settings drives it through, and those the page takes tool
// calls and answers them through. No answer of theirs carries the access key.
import type { IPC_CHANNELS, McpConfigureChange } from '../../shared/ipc-types'
import { jsonBytes } from '../../shared/json-size'
import {
  MCP_MAX_RESULT_BYTES,
  RENDERER_REFUSAL_KINDS,
  type McpToolResult
} from '../../shared/mcp-tools'
import { isRecord } from '../../shared/unknown-value'
import type { McpController } from '../mcp-controller'
import { invalidArguments, stringArg } from './arguments'
import type { InvokeHandlers } from './registration'

type StatusChannel = typeof IPC_CHANNELS.MCP_STATUS
type ConfigureChannel = typeof IPC_CHANNELS.MCP_CONFIGURE
type CopyChannel = typeof IPC_CHANNELS.MCP_COPY_CONNECTION
type AttachChannel = typeof IPC_CHANNELS.MCP_ATTACH
type ResultChannel = typeof IPC_CHANNELS.MCP_TOOL_RESULT

/**
What the channels need of the server's controller
*/
export type McpPort = Pick<
  McpController,
  'status' | 'configure' | 'copyConnection' | 'attach' | 'result'
>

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

/**
What the page answered a call: a value or a refusal, small enough for a client to take
*/
function checkResult(value: unknown): McpToolResult {
  if (isRecord(value) && jsonBytes(value) <= MCP_MAX_RESULT_BYTES) {
    const { ok, value: answered, message } = value
    if (ok === true && isRecord(answered)) return { ok, value: answered }
    const kind = RENDERER_REFUSAL_KINDS.find((known) => known === value['kind'])
    if (ok === false && kind !== undefined && typeof message === 'string') {
      return { ok, kind, message }
    }
  }
  throw invalidArguments('mcp:tool-result')
}

export function createMcpHandlers(
  mcp: McpPort
): Pick<
  InvokeHandlers,
  StatusChannel | ConfigureChannel | CopyChannel | AttachChannel | ResultChannel
> {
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
    },
    'mcp:attach': {
      access: 'none',
      check: () => [],
      run: () => {
        mcp.attach()
      }
    },
    'mcp:tool-result': {
      access: 'none',
      check: (raw) => [stringArg('mcp:tool-result', raw, 0), checkResult(raw[1])],
      run: (callId, result) => {
        mcp.result(callId, result)
      }
    }
  }
}
