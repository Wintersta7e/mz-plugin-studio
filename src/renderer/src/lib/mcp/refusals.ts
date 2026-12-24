// Why a tool of the MCP server did not do what a call asked for. A client reads the message, so each
// says what to do next.
import type { McpToolName, McpToolResult } from '../../../../shared/mcp-tools'

export type Refusal = Extract<McpToolResult, { ok: false }>

export const refused = (kind: Refusal['kind'], message: string): Refusal => ({
  ok: false,
  kind,
  message
})

export const failed = (message: string): Refusal => refused('failed', message)

export const noProject = (tool: McpToolName): Refusal =>
  refused(
    'no-project',
    `No project is open in the studio. Ask the user to open one there, then call ${tool} again.`
  )

export const noSuchTab = (): Refusal =>
  refused(
    'no-such-tab',
    'No plugin with this tabId is open; the user may have closed it. Call get_studio_state for the plugins that are, and use a tabId from there.'
  )
