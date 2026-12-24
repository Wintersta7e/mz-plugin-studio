import { create } from 'zustand'
import type { McpConfigureChange, McpStatus } from '../../../shared/ipc-types'

interface McpStatusState {
  /**
  What main last said of the MCP server; undefined until it first answers. Not persisted: main
  keeps the server's settings.
  */
  status: McpStatus | undefined
  refresh: () => Promise<void>
  /**
  Has main make a change and keeps its answer; rejects when main refuses the request
  */
  configure: (change: McpConfigureChange) => Promise<McpStatus>
}

export const useMcpStatusStore = create<McpStatusState>()((set) => ({
  status: undefined,
  refresh: async () => {
    set({ status: await globalThis.api.mcp.status() })
  },
  configure: async (change) => {
    const status = await globalThis.api.mcp.configure(change)
    set({ status })
    return status
  }
}))
