// The tools of the MCP server that open a plugin or change one. None shows the user another tab.
import log from 'electron-log/renderer'
import type { McpToolArgs, McpToolResult } from '../../../../shared/mcp-tools'
import { createEmptyPlugin } from '../../../../shared/types/plugin'
import { usePluginStore, useProjectStore, useSettingsStore } from '../../stores'
import { openProjectFile } from '../open-project-file'
import { isSameFile, tabOfFile } from '../raw-mode'
import { userMessage } from '../utilities'

/**
A new plugin, as the user's New Plugin makes it, with the header fields given
*/
export function createPlugin({ meta = {} }: McpToolArgs['create_plugin']): McpToolResult {
  const plugin = createEmptyPlugin(useSettingsStore.getState().defaultAuthor)
  const made = { ...plugin, meta: { ...plugin.meta, ...meta } }
  usePluginStore
    .getState()
    .openPlugin(made, { activate: false, unsaved: Object.keys(meta).length > 0 })
  return { ok: true, value: { tabId: made.id } }
}

/**
A plugin file of the open project, or the tab that has it already
*/
export async function openProjectPlugin({
  filename
}: McpToolArgs['open_project_plugin']): Promise<McpToolResult> {
  const { project } = useProjectStore.getState()
  if (project === null) {
    return {
      ok: false,
      kind: 'no-project',
      message:
        'No project is open in the studio. Ask the user to open one there, then call open_project_plugin again.'
    }
  }
  const pathOf = (name: string): string => `${project.path}/js/plugins/${name}`
  const open = tabOfFile(pathOf(filename))
  if (open !== null) return { ok: true, value: { tabId: open, alreadyOpen: true } }
  try {
    const names = await globalThis.api.plugin.list(project.path)
    const listed = names.find((name) => isSameFile(pathOf(name), pathOf(filename)))
    if (listed === undefined) {
      return {
        ok: false,
        kind: 'not-found',
        message:
          "The open project's js/plugins folder has no file of that name. Call list_project_plugins for the names, and give one in full, with .js at the end."
      }
    }
    return { ok: true, value: await openProjectFile(project.path, listed, { activate: false }) }
  } catch (error) {
    log.error('[mcp] open_project_plugin could not read the project', error)
    return {
      ok: false,
      kind: 'failed',
      message: `The file was not opened: ${userMessage(error)}. No tab was added. Tell the user; once that is put right, call open_project_plugin again.`
    }
  }
}
