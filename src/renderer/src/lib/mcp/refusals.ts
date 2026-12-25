// What a tool of the MCP server answers, and why one did not do what a call asked for. A client reads
// the message of a refusal, so each says what to do next.
import type { McpToolName, McpToolResult, McpToolValues } from '../../../../shared/mcp-tools'

export type Refusal = Extract<McpToolResult, { ok: false }>

/**
What one tool answers a call: a value of its own, or a refusal
*/
export type ToolAnswer<T extends McpToolName> = Refusal | { ok: true; value: McpToolValues[T] }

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
