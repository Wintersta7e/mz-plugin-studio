// The tools of the MCP server that open a plugin or change one. None shows the user another tab.
import log from 'electron-log/renderer'
import { jsonBytes } from '../../../../shared/json-size'
import { MCP_MAX_VALUE_BYTES, type McpToolArgs } from '../../../../shared/mcp-tools'
import { createEmptyPlugin } from '../../../../shared/types/plugin'
import { usePluginStore, useProjectStore, useSettingsStore } from '../../stores'
import { applyTabOperations } from '../../stores/plugin-store'
import { loadTemplateRegistry } from '../generator/template-registry-loader'
import { openProjectFile } from '../open-project-file'
import { findTab, isSameFile, tabOfFile } from '../raw-mode'
import { userMessage } from '../utilities'
import { editsOf, notMade } from './edit-operations'
import { failed, noProject, noSuchTab, refused, type ToolAnswer } from './refusals'
import { pageWithin } from './value-cap'

/**
A new plugin, as the user's New Plugin makes it, with the header fields given
*/
export function createPlugin({
  meta = {}
}: McpToolArgs['create_plugin']): ToolAnswer<'create_plugin'> {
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
}: McpToolArgs['open_project_plugin']): Promise<ToolAnswer<'open_project_plugin'>> {
  const { project } = useProjectStore.getState()
  if (project === null) return noProject('open_project_plugin')
  const pathOf = (name: string): string => `${project.path}/js/plugins/${name}`
  const open = tabOfFile(pathOf(filename))
  if (open !== null) return { ok: true, value: { tabId: open, alreadyOpen: true } }
  try {
    const names = await globalThis.api.plugin.list(project.path)
    const listed = names.find((name) => isSameFile(pathOf(name), pathOf(filename)))
    return listed === undefined
      ? refused(
          'not-found',
          "The open project's js/plugins folder has no file of that name. Call list_project_plugins for the names, and give one in full, with .js at the end."
        )
      : { ok: true, value: await openProjectFile(project.path, listed, { activate: false }) }
  } catch (error) {
    log.error('[mcp] open_project_plugin could not read the project', error)
    return failed(
      `The file was not opened: ${userMessage(error)}. No tab was added. Tell the user; once that is put right, call open_project_plugin again.`
    )
  }
}

/**
Edits an open plugin, shown or not: all operations as one undo step of its tab, or none of them
*/
export async function editPlugin({
  tabId,
  operations
}: McpToolArgs['edit_plugin']): Promise<ToolAnswer<'edit_plugin'>> {
  // Loaded first: with a wait after the checks the user could change what they were made on
  const templates = await loadTemplateRegistry()
  const tab = findTab(tabId)
  if (tab === undefined) return noSuchTab()
  const read = editsOf(tab, operations, templates)
  if (!read.ok) return read
  const result = applyTabOperations(tabId, read.edits)
  if (!result.ok) {
    return result.reason === 'unknown-tab'
      ? noSuchTab()
      : notMade(result.reason, result.index, operations)
  }
  const { createdIds } = result
  const applied = operations.length
  const room =
    MCP_MAX_VALUE_BYTES - jsonBytes({ applied, createdIds: 0, createdIdsLeftOut: applied })
  const { items } = pageWithin(createdIds, 0, room)
  const createdIdsLeftOut = createdIds.length - items.length
  return {
    ok: true,
    value: { applied, createdIds: items, ...(createdIdsLeftOut > 0 && { createdIdsLeftOut }) }
  }
}
