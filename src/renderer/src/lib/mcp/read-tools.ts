// The tools of the MCP server that only read what the studio holds. An answer never takes more than
// `MCP_MAX_VALUE_BYTES`, and one that leaves something out says so.
import log from 'electron-log/renderer'
import { jsonBytes } from '../../../../shared/json-size'
import {
  MCP_MAX_VALUE_BYTES,
  type McpLineWindow,
  type McpPage,
  type McpPlugin,
  type McpTab,
  type McpToolArgs,
  type TextWindow
} from '../../../../shared/mcp-tools'
import type { PluginDefinition } from '../../../../shared/types/plugin'
import { usePluginStore, useProjectStore } from '../../stores'
import { validatePlugin } from '../generator'
import { loadTemplateRegistry } from '../generator/template-registry-loader'
import { findTab, isRegenerationUnconfirmed, isTabRawMode, outputOfTab } from '../raw-mode'
import { userMessage } from '../utilities'
import { failed, noProject, noSuchTab, refused, type Refusal, type ToolAnswer } from './refusals'
import { lineWindow, pageWithin, textInfo } from './value-cap'

/**
What an answer still has room for beside `value`; a part that is not known yet counts as 0 in it
*/
const roomBeside = (value: object): number => MCP_MAX_VALUE_BYTES - jsonBytes(value)

/**
The least room for the parts of an answer: what their counts take, without any entry
*/
const LEAST_ROOM = 1024

/**
Whether a page or window was asked for, has more to give and still holds nothing
*/
const isStuck = ({ offset, nextOffset }: McpPage<unknown>): boolean => nextOffset === offset
const isStuckAt = ({ fromLine, nextLine }: McpLineWindow): boolean => nextLine === fromLine

const ASK_USER = 'Ask the user to look at this one in the studio.'
const READ_AS_CODE =
  'Read this one in the text of generate_code, or ask the user to look at it in the studio.'

const tooLarge = (what: string, next: string, instead: string): Refusal =>
  refused('too-large', `${what} is too large for an answer. Go on with ${next}. ${instead}`)

const lineTooLong = ({ fromLine }: McpLineWindow): Refusal =>
  tooLarge(`Line ${String(fromLine)} alone`, `fromLine ${String(fromLine + 1)}`, ASK_USER)

const entryTooLarge = (
  id: string | number,
  { offset }: McpPage<unknown>,
  instead: string
): Refusal =>
  tooLarge(
    `The entry at offset ${String(offset)}, id ${String(id)},`,
    `offset ${String(offset + 1)}`,
    instead
  )

/**
The project that is open and every open plugin
*/
export function getStudioState(): ToolAnswer<'get_studio_state'> {
  const { project } = useProjectStore.getState()
  const { openPlugins, activePluginId, dirtyByPluginId, baseByPluginId } = usePluginStore.getState()
  const tabs = openPlugins.map(({ id, meta }): McpTab => {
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
  const shown = project !== null && { project: { name: project.gameTitle, path: project.path } }
  const room = roomBeside({ ...shown, tabs: 0, tabsLeftOut: tabs.length })
  const { items } = pageWithin(tabs, 0, room)
  const tabsLeftOut = tabs.length - items.length
  return {
    ok: true,
    value: { ...shown, tabs: items, ...(tabsLeftOut > 0 && { tabsLeftOut }) }
  }
}

/**
The ids and names of one list of the open project, or of those whose name has the text searched for
*/
export function getProjectData({
  kind,
  search,
  offset = 0
}: McpToolArgs['get_project_data']): ToolAnswer<'get_project_data'> {
  const { project } = useProjectStore.getState()
  if (project === null) return noProject('get_project_data')
  const all = project[kind].map(({ id, name }) => ({ id, name }))
  const sought = search?.toLowerCase() ?? ''
  const list = all.filter(({ name }) => name.toLowerCase().includes(sought))
  const searched = search !== undefined && { searched: all.length }
  const entries = pageWithin(list, offset, roomBeside({ kind, entries: 0, ...searched }))
  const next = list[offset]
  return next !== undefined && isStuck(entries)
    ? entryTooLarge(next.id, entries, ASK_USER)
    : { ok: true, value: { kind, entries, ...searched } }
}

/**
The plugin files of the open project
*/
export async function listProjectPlugins({
  offset = 0
}: McpToolArgs['list_project_plugins']): Promise<ToolAnswer<'list_project_plugins'>> {
  const { project } = useProjectStore.getState()
  if (project === null) return noProject('list_project_plugins')
  try {
    const names = await globalThis.api.plugin.list(project.path)
    return { ok: true, value: { files: pageWithin(names, offset, roomBeside({ files: 0 })) } }
  } catch (error) {
    log.error('[mcp] list_project_plugins could not read the folder', error)
    return failed(
      `The files were not listed: ${userMessage(error)}. Tell the user; once that is put right, call list_project_plugins again.`
    )
  }
}

/**
The code templates edit_plugin can insert, without what each takes; or one of them with its fields
*/
export async function listTemplates({
  templateId,
  offset = 0
}: McpToolArgs['list_templates']): Promise<ToolAnswer<'list_templates'>> {
  const { getAllTemplates, getTemplate } = await loadTemplateRegistry()
  if (templateId === undefined) {
    const listed = getAllTemplates().map(({ id, name, category, description }) => ({
      id,
      name,
      category,
      description
    }))
    return {
      ok: true,
      value: { templates: pageWithin(listed, offset, roomBeside({ templates: 0 })) }
    }
  }
  const template = getTemplate(templateId)
  if (template === undefined) {
    return refused(
      'unknown-template',
      'There is no template with this templateId. Call list_templates without templateId for the ids there are, then again with one of them.'
    )
  }
  const { id, name, category, description, fields } = template
  return { ok: true, value: { template: { id, name, category, description, fields } } }
}

/**
A plugin with its long texts by their size, and nothing of its lists but how long they are
*/
function outlineOf(plugin: PluginDefinition): McpPlugin {
  const { id, meta, customCode = '', rawSource, parameters, commands, structs } = plugin
  const { help, localizations, ...header } = meta
  const translated = Object.entries(localizations ?? {}).map(
    ([language, { help: text, ...rest }]) =>
      [language, { ...rest, ...(text !== undefined && { help: textInfo(text) }) }] as const
  )
  return {
    id,
    meta: {
      ...header,
      help: textInfo(help),
      ...(localizations !== undefined && { localizations: Object.fromEntries(translated) })
    },
    customCode: textInfo(customCode),
    ...(rawSource !== undefined && { rawSourceLength: rawSource.length }),
    parameters: pageWithin(parameters, 0, 0),
    commands: pageWithin(commands, 0, 0),
    structs: pageWithin(structs, 0, 0)
  }
}

/**
The text a call asks lines of; none for a language the plugin has nothing in
*/
function textAsked(
  { customCode = '', meta }: PluginDefinition,
  { field, language }: TextWindow
): string | undefined {
  if (field === 'customCode') return customCode
  if (language === undefined) return meta.help
  const { localizations = {} } = meta
  return Object.hasOwn(localizations, language) ? (localizations[language]?.help ?? '') : undefined
}

/**
The start of each list, as far as there is room; the longest of them usually comes last, and gets
what the others leave
*/
function withStarts(outline: McpPlugin, plugin: PluginDefinition, room: number): McpPlugin {
  const structs = pageWithin(plugin.structs, 0, Math.floor(room / 3))
  const afterStructs = room - jsonBytes(structs)
  const commands = pageWithin(plugin.commands, 0, Math.floor(afterStructs / 2))
  const parameters = pageWithin(plugin.parameters, 0, afterStructs - jsonBytes(commands))
  return { ...outline, parameters, commands, structs }
}

/**
What a call asked for that got no room, though there is more of it
*/
function noRoomFor(
  lines: McpLineWindow | undefined,
  entries: McpPage<unknown> | undefined,
  next: { id: string } | undefined
): Refusal | undefined {
  const isNoLine = lines !== undefined && isStuckAt(lines)
  const isNoEntry = entries !== undefined && next !== undefined && isStuck(entries)
  if ((isNoLine && entries !== undefined) || (isNoEntry && lines !== undefined)) {
    return refused(
      'too-large',
      'There is no room for both in one answer. Ask for page and text in two calls.'
    )
  }
  if (isNoLine) return lineTooLong(lines)
  return isNoEntry ? entryTooLarge(next.id, entries, READ_AS_CODE) : undefined
}

/**
An open plugin: all of it that fits, or the page and the lines asked for
*/
export function getPlugin({
  tabId,
  page,
  text
}: McpToolArgs['get_plugin']): ToolAnswer<'get_plugin'> {
  const plugin = findTab(tabId)
  if (plugin === undefined) return noSuchTab()
  const source = text === undefined ? '' : textAsked(plugin, text)
  if (source === undefined) {
    return refused(
      'not-found',
      'The plugin has no texts in this language. Call get_plugin without text and take a language from meta.localizations, or leave language out for the main help.'
    )
  }
  const outline = outlineOf(plugin)
  const room = roomBeside({ plugin: outline, text: 0 })
  if (room < LEAST_ROOM) {
    return refused(
      'too-large',
      'The header of this plugin is too large for an answer, even without its help. Ask the user to look at the plugin in the studio, or to shorten its description or its translations there.'
    )
  }
  if (page === undefined && text === undefined) {
    return { ok: true, value: { plugin: withStarts(outline, plugin, room) } }
  }
  const lines = text && lineWindow(source, text, page === undefined ? room : Math.floor(room / 2))
  const left = lines === undefined ? room : room - jsonBytes(lines)
  const entries = page && pageWithin<{ id: string }>(plugin[page.list], page.offset, left)
  const refusal = noRoomFor(lines, entries, page && plugin[page.list][page.offset])
  return (
    refusal ?? {
      ok: true,
      value: {
        plugin: { ...outline, ...(page !== undefined && { [page.list]: entries }) },
        ...(lines !== undefined && { text: lines })
      }
    }
  )
}

async function sha256Of(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
The file a save of an open plugin would write, or why there is none
*/
export async function generateCode({
  tabId,
  window
}: McpToolArgs['generate_code']): Promise<ToolAnswer<'generate_code'>> {
  const plugin = findTab(tabId)
  if (plugin === undefined) return noSuchTab()
  const output = outputOfTab(plugin)
  if (!output.ok) {
    return refused(
      output.refusal,
      `There is no code to read, as a save would be refused. The studio says: "${output.message}" Put that right with edit_plugin, or ask the user to do it in the studio, then call generate_code again.`
    )
  }
  const { code, parseError, engineResidual } = output
  const isUnconfirmed = isRegenerationUnconfirmed(plugin)
  const summary = {
    ...textInfo(code),
    sha256: await sha256Of(code),
    needsConfirmation: isUnconfirmed,
    ...(parseError !== null && { parseError }),
    ...(engineResidual.length > 0 && { engineResidual })
  }
  if (window === undefined) return { ok: true, value: summary }
  const lines = lineWindow(code, window, roomBeside({ ...summary, window: 0 }))
  return isStuckAt(lines) ? lineTooLong(lines) : { ok: true, value: { ...summary, window: lines } }
}

/**
What the studio's validation finds in an open plugin
*/
export function validateOpenPlugin({
  tabId
}: McpToolArgs['validate_plugin']): ToolAnswer<'validate_plugin'> {
  const plugin = findTab(tabId)
  if (plugin === undefined) return noSuchTab()
  const found = validatePlugin(plugin)
  const room = roomBeside({
    errors: 0,
    errorsLeftOut: found.errors.length,
    warnings: 0,
    warningsLeftOut: found.warnings.length
  })
  // Errors first: warnings get what they leave
  const errors = pageWithin(found.errors, 0, room - LEAST_ROOM)
  const warnings = pageWithin(found.warnings, 0, room - jsonBytes(errors))
  const errorsLeftOut = errors.total - errors.items.length
  const warningsLeftOut = warnings.total - warnings.items.length
  return {
    ok: true,
    value: {
      errors: errors.items,
      ...(errorsLeftOut > 0 && { errorsLeftOut }),
      warnings: warnings.items,
      ...(warningsLeftOut > 0 && { warningsLeftOut })
    }
  }
}
