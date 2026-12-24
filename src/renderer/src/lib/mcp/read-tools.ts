// The tools of the MCP server that only read what the studio holds.
import type { McpToolResult } from '../../../../shared/mcp-tools'
import { usePluginStore, useProjectStore } from '../../stores'
import { isTabRawMode } from '../raw-mode'

/**
The project that is open and every open plugin
*/
export function getStudioState(): McpToolResult {
  const { project } = useProjectStore.getState()
  const { openPlugins, activePluginId, dirtyByPluginId, baseByPluginId } = usePluginStore.getState()
  const tabs = openPlugins.map(({ id, meta }) => {
    const file = Object.hasOwn(baseByPluginId, id) ? baseByPluginId[id]?.path : undefined
    return {
      tabId: id,
      name: meta.name,
      dirty: dirtyByPluginId[id] === true,
      ...(file !== undefined && { file }),
      rawMode: isTabRawMode(id),
      active: id === activePluginId
    }
  })
  return {
    ok: true,
    value: {
      ...(project !== null && { project: { name: project.gameTitle, path: project.path } }),
      tabs
    }
  }
}
