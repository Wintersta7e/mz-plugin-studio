import log from 'electron-log/renderer'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  createEmptyPlugin,
  toBaseline,
  type LocalizedContent,
  type NoteParam,
  type PluginBaseline,
  type PluginDefinition,
  type PluginMeta,
  type PluginParameter,
  type PluginCommand,
  type PluginStruct
} from '../types/plugin'
import type { FileBase } from '../../../shared/ipc-types'
import { checkSavedParameter, PARAMETER_LABELS } from '../lib/param-io'
import { isImported } from '../lib/plugin-output'
import {
  checkArrayOf,
  checkBoolean,
  checkEach,
  checkRecordOf,
  checkString,
  checkStringOrNull,
  definePersist,
  isRecord,
  type FieldCheck,
  type FieldPath,
  type MigrationStep
} from './persist'
import { PLUGIN_ID_PATTERN, pluginStorage } from './plugin-storage'
// None of these stores imports this one, so each is fully set up before this module runs.
import { useUIStore } from './ui-store'
import { commitPending, useHistoryStore } from './history-store'
import { useSettingsStore } from './settings-store'

interface PluginState {
  plugin: PluginDefinition
  openPlugins: PluginDefinition[]
  activePluginId: string | null
  isDirty: boolean
  savedPath: string | null
  dirtyByPluginId: Record<string, boolean>
  savedPathsByPluginId: Record<string, string>
  // The definition each imported tab was opened with; raw mode saves against it
  baselineByPluginId: Record<string, PluginBaseline>
  // The file each tab was read from or last saved to; a save asks before replacing any other
  baseByPluginId: Record<string, FileBase>

  // `isDirty` also sets the tab's unsaved state in the same update (undo and redo)
  setPlugin: (plugin: PluginDefinition, isDirty?: boolean) => void
  updateMeta: (meta: Partial<PluginDefinition['meta']>) => void

  // Parameters
  addParameter: (param: PluginParameter) => void
  updateParameter: (id: string, param: Partial<PluginParameter>) => void
  removeParameter: (id: string) => void
  removeParameters: (ids: string[]) => void
  reorderParameters: (fromIndex: number, toIndex: number) => void

  // Commands
  addCommand: (command: PluginCommand) => void
  updateCommand: (id: string, command: Partial<PluginCommand>) => void
  removeCommand: (id: string) => void
  addCommandArg: (commandId: string, arg: PluginParameter) => void
  updateCommandArg: (commandId: string, argId: string, arg: Partial<PluginParameter>) => void
  removeCommandArg: (commandId: string, argId: string) => void

  // Structs
  addStruct: (struct: PluginStruct) => void
  updateStruct: (id: string, struct: Partial<PluginStruct>) => void
  removeStruct: (id: string) => void
  addStructParam: (structId: string, param: PluginParameter) => void
  updateStructParam: (structId: string, paramId: string, param: Partial<PluginParameter>) => void
  removeStructParam: (structId: string, paramId: string) => void

  // Multi-plugin
  openPlugin: (plugin: PluginDefinition, options?: OpenOptions) => void
  closePlugin: (id: string) => void
  setActivePlugin: (id: string) => void

  // Code
  setCustomCode: (code: string) => void

  // File text of an imported tab loaded again from `base`, the project's file
  reattachSource: (
    id: string,
    rawSource: string,
    parsed: PluginDefinition,
    options: { keepTab: boolean; base: FileBase }
  ) => void
  recordSaves: (records: SaveRecord[]) => void

  // State
  setDirty: (isDirty: boolean) => void
}

interface OpenOptions {
  /**
  The file the tab was read from
  */
  base?: FileBase
  /**
  `false` leaves the plugin shown as it is, or none shown; for a plugin that is not open yet
  */
  activate?: boolean
  /**
  Marks the tab as one whose closing would lose something
  */
  unsaved?: boolean
}

// The active plugin, its unsaved mark and its saved path are its tab's, so they are not stored
type PluginPersisted = Pick<
  PluginState,
  | 'openPlugins'
  | 'activePluginId'
  | 'dirtyByPluginId'
  | 'savedPathsByPluginId'
  | 'baselineByPluginId'
  | 'baseByPluginId'
>

/**
A tab written to `path`: `saved` is the definition the code was generated from.
*/
export interface SaveRecord {
  id: string
  saved: PluginDefinition
  path: string
  sha256: string
  written: string
}

/**
A v1.6.0 tab with a code body was imported; it keeps no code body from now on.
*/
function migrateImported(definition: unknown): unknown {
  if (!isRecord(definition)) return definition
  const { codeBody, ...rest } = definition
  if (
    typeof codeBody === 'string' &&
    !Object.hasOwn(rest, 'importedFrom') &&
    isRecord(rest['meta']) &&
    typeof rest['meta']['name'] === 'string'
  ) {
    rest['importedFrom'] = `${rest['meta']['name']}.js`
  }
  return rest
}

const PLUGIN_MIGRATIONS: readonly MigrationStep[] = [
  (state) => state,
  (state) => ({
    ...state,
    plugin: migrateImported(state['plugin']),
    openPlugins: Array.isArray(state['openPlugins'])
      ? state['openPlugins'].map((tab: unknown) => migrateImported(tab))
      : state['openPlugins']
  }),
  // A tab's saved path is the file it last saved, its contents then unknown
  (state) => {
    const saved = isRecord(state['savedPathsByPluginId']) ? state['savedPathsByPluginId'] : {}
    const bases = isRecord(state['baseByPluginId']) ? state['baseByPluginId'] : {}
    const added = Object.entries(saved)
      .filter(([id]) => !Object.hasOwn(bases, id))
      .map(([id, path]) => [id, { path, sha256: null }])
    return { ...state, baseByPluginId: { ...bases, ...Object.fromEntries(added) } }
  },
  (state) => renameUnnamableTabs(foldActivePlugin(state))
]

// This store's maps keyed by an open tab's plugin id; closing a tab removes its entry from each.
// The ui store's tab-keyed maps are cleared by its clearRawModeForPlugin.
const TAB_KEYED_MAPS = [
  'dirtyByPluginId',
  'savedPathsByPluginId',
  'baselineByPluginId',
  'baseByPluginId'
] as const
type TabKeyedMaps = Pick<PluginState, (typeof TAB_KEYED_MAPS)[number]>

// `map` with `[id]: value` added when it has no entry for `id`; a map of the wrong type is left to
// its check
function withEntry(map: unknown, id: string, value: unknown): unknown {
  if (map === undefined) return { [id]: value }
  return isRecord(map) && !Object.hasOwn(map, id) ? { ...map, [id]: value } : map
}

/**
The active plugin, its unsaved mark and its saved path, which earlier versions stored beside the
tabs, folded into its tab: the plugin is the copy the editor showed, so it replaces its tab's
definition or is appended as a tab; a plugin that is not the active tab was never edited.
*/
function foldActivePlugin(state: Record<string, unknown>): Record<string, unknown> {
  const { plugin, isDirty, savedPath, ...rest } = state
  const active = rest['activePluginId']
  if (typeof active !== 'string') return rest
  const stored = rest['openPlugins']
  if (isRecord(plugin) && plugin['id'] === active && Array.isArray(stored)) {
    const tabs: unknown[] = stored
    const at = tabs.findIndex((tab) => isRecord(tab) && tab['id'] === active)
    rest['openPlugins'] = at === -1 ? [...tabs, plugin] : tabs.with(at, plugin)
  }
  if (isDirty === true) rest['dirtyByPluginId'] = withEntry(rest['dirtyByPluginId'], active, true)
  if (typeof savedPath === 'string') {
    const paths = rest['savedPathsByPluginId']
    rest['savedPathsByPluginId'] = withEntry(paths, active, savedPath)
    // a path the tab had no file for was saved with contents now unknown
    if (rest['savedPathsByPluginId'] !== paths) {
      rest['baseByPluginId'] = withEntry(rest['baseByPluginId'], active, {
        path: savedPath,
        sha256: null
      })
    }
  }
  return rest
}

// Ids the load replaced, old to new, for the ui store's raw-mode switches
const replacedIds = new Map<string, string>()

/**
A tab whose id cannot name a stored key (only a hand-edited or foreign payload has one) gets a new
id, in every tab-keyed map and in its last-saved copy too.
*/
function renameUnnamableTabs(state: Record<string, unknown>): Record<string, unknown> {
  const tabs: unknown[] = Array.isArray(state['openPlugins']) ? state['openPlugins'] : []
  for (const tab of tabs) {
    const id = isRecord(tab) ? tab['id'] : undefined
    if (typeof id === 'string' && !PLUGIN_ID_PATTERN.test(id) && !replacedIds.has(id)) {
      replacedIds.set(id, crypto.randomUUID())
    }
  }
  if (replacedIds.size === 0) return state
  log.warn(`Gave ${String(replacedIds.size)} saved tabs a new id that a stored key can name`)
  const renamed = (id: string): string => replacedIds.get(id) ?? id
  const withId = (value: unknown): unknown =>
    isRecord(value) && typeof value['id'] === 'string'
      ? { ...value, id: renamed(value['id']) }
      : value
  const maps = TAB_KEYED_MAPS.flatMap((name): [string, Record<string, unknown>][] => {
    const map = state[name]
    if (!isRecord(map)) return []
    const entries = Object.entries(map).map(([id, value]): [string, unknown] => [
      renamed(id),
      name === 'baselineByPluginId' ? withId(value) : value
    ])
    return [[name, Object.fromEntries(entries)]]
  })
  const active = state['activePluginId']
  return {
    ...state,
    ...(Array.isArray(state['openPlugins']) && { openPlugins: tabs.map((tab) => withId(tab)) }),
    ...(typeof active === 'string' && { activePluginId: renamed(active) }),
    ...Object.fromEntries(maps)
  }
}

/**
Every tab-keyed map with only the entries whose plugin id `shouldKeep` accepts.
*/
function filterTabMaps(maps: TabKeyedMaps, shouldKeep: (id: string) => boolean): TabKeyedMaps {
  const kept = <T>(map: Record<string, T>): Record<string, T> =>
    Object.fromEntries(Object.entries(map).filter(([id]) => shouldKeep(id)))
  return {
    dirtyByPluginId: kept(maps.dirtyByPluginId),
    savedPathsByPluginId: kept(maps.savedPathsByPluginId),
    baselineByPluginId: kept(maps.baselineByPluginId),
    baseByPluginId: kept(maps.baseByPluginId)
  }
}

/**
Drops the saved entries of tabs that were closed without their entries being cleared, and shows
the active tab: the plugin in the editor, its unsaved mark and its saved path are its tab's.
*/
function pruneClosedTabs(state: PluginState): PluginState {
  const open = new Set(state.openPlugins.map((p) => p.id))
  for (const name of TAB_KEYED_MAPS) {
    const closed = Object.keys(state[name]).filter((id) => !open.has(id))
    if (closed.length > 0) {
      log.debug(`Dropped ${String(closed.length)} closed-tab entries from ${name}`)
    }
  }
  const maps = filterTabMaps(state, (id) => open.has(id))
  const active = state.openPlugins.find((tab) => tab.id === state.activePluginId)
  return {
    ...state,
    ...maps,
    plugin: active ?? createEmptyPlugin(),
    activePluginId: active === undefined ? null : active.id,
    isDirty: active !== undefined && maps.dirtyByPluginId[active.id] === true,
    savedPath: active === undefined ? null : (maps.savedPathsByPluginId[active.id] ?? null)
  }
}

const OPTIONAL_STRING_FIELDS = ['codeBody', 'customCode', 'rawSource', 'importedFrom'] as const

const checkStringList = checkArrayOf(checkString)
const checkParameters = checkArrayOf(checkSavedParameter)

// A note group: `dir` and `data` are kept as text and `require` as true or false; any other is named
const checkNoteParam: FieldCheck<NoteParam> = (value, drop) => {
  if (!isRecord(value)) return
  const { name, type, dir, data, require: required } = value
  if (typeof name !== 'string' || typeof type !== 'string') return
  const noteParam: NoteParam = { name, type }
  if (typeof dir === 'string') noteParam.dir = dir
  else if (dir !== undefined) drop([{ key: 'dir' }])
  if (typeof data === 'string') noteParam.data = data
  else if (data !== undefined) drop([{ key: 'data' }])
  if (typeof required === 'boolean') noteParam.require = required
  else if (required !== undefined) drop([{ key: 'require' }])
  return noteParam
}

const checkLocalized: FieldCheck<LocalizedContent> = (value) =>
  isRecord(value) &&
  ['description', 'help'].every((key) => value[key] === undefined || typeof value[key] === 'string')
    ? value
    : undefined

/**
`meta` as the editors read it: a field of the wrong type takes its default, or is left out when
optional, and is named through `drop`. Saved keys keep their order; unknown keys are kept.
*/
function checkMeta(
  meta: Record<string, unknown>,
  name: string,
  drop: (path: FieldPath) => void
): PluginMeta {
  const checked = new Map(Object.entries(meta))
  const run = <T>(field: string, check: FieldCheck<T>): T | undefined => {
    const value = check(checked.get(field), (path) => {
      drop([{ key: field }, ...path])
    })
    if (value === undefined) drop([{ key: field }])
    return value
  }
  const required = <T>(field: string, check: FieldCheck<T>, fallback: T): T => {
    const value = run(field, check) ?? fallback
    checked.set(field, value)
    return value
  }
  const optional = <T>(field: string, check: FieldCheck<T>): T | undefined => {
    if (!checked.has(field)) return undefined
    const value = run(field, check)
    if (value === undefined) checked.delete(field)
    else checked.set(field, value)
    return value
  }
  const version = required('version', checkString, '')
  const author = required('author', checkString, '')
  const description = required('description', checkString, '')
  const help = required('help', checkString, '')
  const url = required('url', checkString, '')
  const target = required('target', checkString, '')
  const dependencies = required('dependencies', checkStringList, [])
  const orderAfter = optional('orderAfter', checkStringList)
  const orderBefore = optional('orderBefore', checkStringList)
  const requiredAssets = optional('requiredAssets', checkStringList)
  const noteParams = optional('noteParams', checkArrayOf(checkNoteParam))
  const localizations = optional('localizations', checkRecordOf(checkLocalized))
  return {
    ...Object.fromEntries(checked),
    name,
    version,
    author,
    description,
    help,
    url,
    target,
    dependencies,
    ...(orderAfter !== undefined && { orderAfter }),
    ...(orderBefore !== undefined && { orderBefore }),
    ...(requiredAssets !== undefined && { requiredAssets }),
    ...(noteParams !== undefined && { noteParams }),
    ...(localizations !== undefined && { localizations })
  }
}

const idOf = (value: Record<string, unknown>): string =>
  typeof value['id'] === 'string' ? value['id'] : crypto.randomUUID()

/**
A saved command as the editors read it; each field left out is named through `drop`
@internal exported for tests
*/
export const checkCommand: FieldCheck<PluginCommand> = (value, drop) => {
  if (!isRecord(value) || typeof value['name'] !== 'string') return
  const args = checkParameters(value['args'], (path) => {
    drop([{ key: 'args' }, ...path])
  })
  if (args === undefined) return
  for (const field of ['text', 'desc']) if (typeof value[field] !== 'string') drop([{ key: field }])
  return {
    id: idOf(value),
    name: value['name'],
    text: typeof value['text'] === 'string' ? value['text'] : value['name'],
    desc: typeof value['desc'] === 'string' ? value['desc'] : '',
    args
  }
}

/**
A saved struct as the editors read it; each field left out is named through `drop`
@internal exported for tests
*/
export const checkStruct: FieldCheck<PluginStruct> = (value, drop) => {
  if (!isRecord(value) || typeof value['name'] !== 'string') return
  const parameters = checkParameters(value['parameters'], (path) => {
    drop([{ key: 'parameters' }, ...path])
  })
  return parameters === undefined ? undefined : { id: idOf(value), name: value['name'], parameters }
}

/**
The plugin name a saved tab shows, if it has one, to name it when it cannot be loaded.
*/
const tabName = (value: unknown): string | undefined =>
  isRecord(value) && isRecord(value['meta']) && typeof value['meta']['name'] === 'string'
    ? value['meta']['name']
    : undefined

const checkParameterList = checkEach(checkSavedParameter)
const checkCommandList = checkEach(checkCommand)
const checkStructList = checkEach(checkStruct)

/**
A saved plugin definition: rejected unless every editor can read it, elements one by one. Saved
keys keep their order; an optional text field of the wrong type is left out.
*/
const checkDefinition: FieldCheck<PluginDefinition> = (value, drop) => {
  if (!isRecord(value)) return
  const { id, meta, parameters, commands, structs } = value
  const name = tabName(value)
  if (
    typeof id !== 'string' ||
    name === undefined ||
    !isRecord(meta) ||
    !Array.isArray(parameters) ||
    !Array.isArray(commands) ||
    !Array.isArray(structs)
  ) {
    return
  }
  const within = (field: string) => (path: FieldPath) => {
    drop([{ key: field }, ...path])
  }
  const checked = {
    id,
    meta: checkMeta(meta, name, within('meta')),
    parameters: checkParameterList(parameters, within('parameters')),
    commands: checkCommandList(commands, within('commands')),
    structs: checkStructList(structs, within('structs'))
  }
  const wrong = new Set<string>(
    OPTIONAL_STRING_FIELDS.filter(
      (field) => Object.hasOwn(value, field) && typeof value[field] !== 'string'
    )
  )
  for (const field of wrong) drop([{ key: field }])
  const kept = Object.entries(value).filter(([field]) => !wrong.has(field))
  return { ...Object.fromEntries(kept), ...checked }
}

const checkBaseline: FieldCheck<PluginBaseline> = (value, drop) => {
  const definition = checkDefinition(value, drop)
  return definition === undefined ? undefined : toBaseline(definition)
}

const checkFileBase: FieldCheck<FileBase> = (value) =>
  isRecord(value) &&
  typeof value['path'] === 'string' &&
  (typeof value['sha256'] === 'string' || value['sha256'] === null)
    ? { path: value['path'], sha256: value['sha256'] }
    : undefined

function upsertOpenPlugin(
  openPlugins: PluginDefinition[],
  plugin: PluginDefinition
): PluginDefinition[] {
  const index = openPlugins.findIndex((candidate) => candidate.id === plugin.id)
  if (index === -1) {
    return [...openPlugins, plugin]
  }

  const next = [...openPlugins]
  next[index] = plugin
  return next
}

function isPluginDirty(
  dirtyByPluginId: Record<string, boolean>,
  pluginId: string | null,
  isDirtyUnlessMarked = false
): boolean {
  return pluginId !== null && pluginId !== '' && (dirtyByPluginId[pluginId] ?? isDirtyUnlessMarked)
}

function getPluginSavedPath(
  savedPathsByPluginId: Record<string, string>,
  pluginId: string | null,
  fallback: string | null = null
): string | null {
  return pluginId === null || pluginId === '' ? null : (savedPathsByPluginId[pluginId] ?? fallback)
}

function markPluginDirty(
  dirtyByPluginId: Record<string, boolean>,
  pluginId: string,
  isDirty: boolean
): Record<string, boolean> {
  if (isDirty) {
    return { ...dirtyByPluginId, [pluginId]: true }
  }

  if (!Object.hasOwn(dirtyByPluginId, pluginId)) {
    return dirtyByPluginId
  }

  return Object.fromEntries(Object.entries(dirtyByPluginId).filter(([id]) => id !== pluginId))
}

/**
Applies an edit to a parameter or argument. A changed type drops the `@type` text it was
imported with, so the generated `@type` follows the edit.
*/
function editParameter(param: PluginParameter, edit: Partial<PluginParameter>): PluginParameter {
  const isRetyped = (['type', 'arrayType', 'structType'] as const).some(
    (key) => Object.hasOwn(edit, key) && edit[key] !== param[key]
  )
  return isRetyped ? { ...param, rawType: undefined, ...edit } : { ...param, ...edit }
}

/**
Sets the file text of an open tab, in the tab list and on the active plugin; not an edit.
*/
function withRawSource(
  state: PluginState,
  id: string,
  rawSource: string
): Pick<PluginState, 'openPlugins' | 'plugin'> {
  return {
    openPlugins: state.openPlugins.map((p) => (p.id === id ? { ...p, rawSource } : p)),
    plugin: state.plugin.id === id ? { ...state.plugin, rawSource } : state.plugin
  }
}

function updateActivePluginState(
  state: PluginState,
  update: (plugin: PluginDefinition) => PluginDefinition
): Partial<PluginState> {
  const nextPlugin = update(state.plugin)
  return {
    plugin: nextPlugin,
    openPlugins: upsertOpenPlugin(state.openPlugins, nextPlugin),
    isDirty: true,
    dirtyByPluginId: markPluginDirty(state.dirtyByPluginId, nextPlugin.id, true)
  }
}

type SetPluginState = (update: (state: PluginState) => Partial<PluginState>) => void
type GetPluginState = () => PluginState
type EditActivePlugin = (
  update: (plugin: PluginDefinition) => PluginDefinition,
  hasTarget?: (plugin: PluginDefinition) => boolean
) => void

/**
Edits the active plugin. An edit whose target the plugin does not hold changes nothing: the store
is left as it is, so no listener runs, nothing is saved and the tab stays clean.
*/
const editActive =
  (set: SetPluginState, get: GetPluginState): EditActivePlugin =>
  (update, hasTarget = () => true) => {
    if (!hasTarget(get().plugin)) return
    set((state) => updateActivePluginState(state, update))
  }

const hasItem = (items: readonly { id: string }[] | undefined, id: string): boolean =>
  items?.some((item) => item.id === id) === true

const argsOf = (plugin: PluginDefinition, commandId: string): PluginParameter[] | undefined =>
  plugin.commands.find((c) => c.id === commandId)?.args

const fieldsOf = (plugin: PluginDefinition, structId: string): PluginParameter[] | undefined =>
  plugin.structs.find((s) => s.id === structId)?.parameters

const isIndexIn = (index: number, items: readonly unknown[]): boolean =>
  index >= 0 && index < items.length

function parameterActions(
  set: SetPluginState,
  get: GetPluginState
): Pick<
  PluginState,
  'addParameter' | 'updateParameter' | 'removeParameter' | 'removeParameters' | 'reorderParameters'
> {
  const edit = editActive(set, get)
  return {
    addParameter: (param) => {
      edit((plugin) => ({ ...plugin, parameters: [...plugin.parameters, param] }))
    },
    updateParameter: (id, param) => {
      edit(
        (plugin) => ({
          ...plugin,
          parameters: plugin.parameters.map((p) => (p.id === id ? editParameter(p, param) : p))
        }),
        (plugin) => hasItem(plugin.parameters, id)
      )
    },
    removeParameter: (id) => {
      edit(
        (plugin) => ({ ...plugin, parameters: plugin.parameters.filter((p) => p.id !== id) }),
        (plugin) => hasItem(plugin.parameters, id)
      )
    },
    removeParameters: (ids) => {
      const idSet = new Set(ids)
      edit(
        (plugin) => ({ ...plugin, parameters: plugin.parameters.filter((p) => !idSet.has(p.id)) }),
        (plugin) => plugin.parameters.some((p) => idSet.has(p.id))
      )
    },
    reorderParameters: (fromIndex, toIndex) => {
      edit(
        (plugin) => {
          const params = [...plugin.parameters]
          params.splice(toIndex, 0, ...params.splice(fromIndex, 1))
          return { ...plugin, parameters: params }
        },
        ({ parameters }) => isIndexIn(fromIndex, parameters) && isIndexIn(toIndex, parameters)
      )
    }
  }
}

function commandActions(
  set: SetPluginState,
  get: GetPluginState
): Pick<
  PluginState,
  | 'addCommand'
  | 'updateCommand'
  | 'removeCommand'
  | 'addCommandArg'
  | 'updateCommandArg'
  | 'removeCommandArg'
> {
  const edit = editActive(set, get)
  return {
    addCommand: (command) => {
      edit((plugin) => ({ ...plugin, commands: [...plugin.commands, command] }))
    },
    updateCommand: (id, command) => {
      edit(
        (plugin) => ({
          ...plugin,
          commands: plugin.commands.map((c) => (c.id === id ? { ...c, ...command } : c))
        }),
        (plugin) => hasItem(plugin.commands, id)
      )
    },
    removeCommand: (id) => {
      edit(
        (plugin) => ({ ...plugin, commands: plugin.commands.filter((c) => c.id !== id) }),
        (plugin) => hasItem(plugin.commands, id)
      )
    },
    addCommandArg: (commandId, arg) => {
      edit(
        (plugin) => ({
          ...plugin,
          commands: plugin.commands.map((c) =>
            c.id === commandId ? { ...c, args: [...c.args, arg] } : c
          )
        }),
        (plugin) => hasItem(plugin.commands, commandId)
      )
    },
    updateCommandArg: (commandId, argId, arg) => {
      edit(
        (plugin) => ({
          ...plugin,
          commands: plugin.commands.map((c) =>
            c.id === commandId
              ? { ...c, args: c.args.map((a) => (a.id === argId ? editParameter(a, arg) : a)) }
              : c
          )
        }),
        (plugin) => hasItem(argsOf(plugin, commandId), argId)
      )
    },
    removeCommandArg: (commandId, argId) => {
      edit(
        (plugin) => ({
          ...plugin,
          commands: plugin.commands.map((c) =>
            c.id === commandId ? { ...c, args: c.args.filter((a) => a.id !== argId) } : c
          )
        }),
        (plugin) => hasItem(argsOf(plugin, commandId), argId)
      )
    }
  }
}

function structActions(
  set: SetPluginState,
  get: GetPluginState
): Pick<
  PluginState,
  | 'addStruct'
  | 'updateStruct'
  | 'removeStruct'
  | 'addStructParam'
  | 'updateStructParam'
  | 'removeStructParam'
> {
  const edit = editActive(set, get)
  return {
    addStruct: (struct) => {
      edit((plugin) => ({ ...plugin, structs: [...plugin.structs, struct] }))
    },
    updateStruct: (id, struct) => {
      edit(
        (plugin) => ({
          ...plugin,
          structs: plugin.structs.map((s) => (s.id === id ? { ...s, ...struct } : s))
        }),
        (plugin) => hasItem(plugin.structs, id)
      )
    },
    removeStruct: (id) => {
      edit(
        (plugin) => ({ ...plugin, structs: plugin.structs.filter((s) => s.id !== id) }),
        (plugin) => hasItem(plugin.structs, id)
      )
    },
    addStructParam: (structId, param) => {
      edit(
        (plugin) => ({
          ...plugin,
          structs: plugin.structs.map((s) =>
            s.id === structId ? { ...s, parameters: [...s.parameters, param] } : s
          )
        }),
        (plugin) => hasItem(plugin.structs, structId)
      )
    },
    updateStructParam: (structId, paramId, param) => {
      edit(
        (plugin) => ({
          ...plugin,
          structs: plugin.structs.map((s) =>
            s.id === structId
              ? {
                  ...s,
                  parameters: s.parameters.map((p) =>
                    p.id === paramId ? editParameter(p, param) : p
                  )
                }
              : s
          )
        }),
        (plugin) => hasItem(fieldsOf(plugin, structId), paramId)
      )
    },
    removeStructParam: (structId, paramId) => {
      edit(
        (plugin) => ({
          ...plugin,
          structs: plugin.structs.map((s) =>
            s.id === structId
              ? { ...s, parameters: s.parameters.filter((p) => p.id !== paramId) }
              : s
          )
        }),
        (plugin) => hasItem(fieldsOf(plugin, structId), paramId)
      )
    }
  }
}

// The open tabs with the plugin in the editor written back into its tab
const syncedOpenPlugins = (state: PluginState): PluginDefinition[] =>
  state.activePluginId !== null &&
  state.activePluginId !== '' &&
  state.plugin.id === state.activePluginId
    ? upsertOpenPlugin(state.openPlugins, state.plugin)
    : state.openPlugins

function tabActions(
  set: SetPluginState,
  get: GetPluginState
): Pick<PluginState, 'openPlugin' | 'closePlugin' | 'setActivePlugin'> {
  return {
    openPlugin: (plugin, { base, activate = true, unsaved = false } = {}) => {
      set((state) => {
        const shouldRecordBaseline =
          isImported(plugin) &&
          plugin.rawSource !== undefined &&
          plugin.rawSource !== '' &&
          !Object.hasOwn(state.baselineByPluginId, plugin.id)
        const dirtyByPluginId = unsaved
          ? markPluginDirty(state.dirtyByPluginId, plugin.id, true)
          : state.dirtyByPluginId
        return {
          ...(shouldRecordBaseline && {
            baselineByPluginId: { ...state.baselineByPluginId, [plugin.id]: toBaseline(plugin) }
          }),
          ...(base !== undefined && {
            baseByPluginId: { ...state.baseByPluginId, [plugin.id]: base }
          }),
          openPlugins: upsertOpenPlugin(state.openPlugins, plugin),
          dirtyByPluginId,
          ...(activate && {
            activePluginId: plugin.id,
            plugin,
            isDirty: isPluginDirty(dirtyByPluginId, plugin.id),
            savedPath: getPluginSavedPath(state.savedPathsByPluginId, plugin.id)
          })
        }
      })
    },
    closePlugin: (id) => {
      // Clean up raw mode and the closed tab's history BEFORE state switch (synchronous)
      useUIStore.getState().clearRawModeForPlugin(id)
      useHistoryStore.getState().forget(id)
      set((state) => {
        const newOpenPlugins = state.openPlugins.filter((p) => p.id !== id)
        const maps = filterTabMaps(state, (key) => key !== id)
        const newActive =
          state.activePluginId === id ? (newOpenPlugins.at(-1)?.id ?? null) : state.activePluginId
        const { defaultAuthor } = useSettingsStore.getState()
        const newPlugin =
          newActive !== null && newActive !== '' && newOpenPlugins.length > 0
            ? (newOpenPlugins.find((p) => p.id === newActive) ?? createEmptyPlugin(defaultAuthor))
            : createEmptyPlugin(defaultAuthor)
        return {
          openPlugins: newOpenPlugins,
          activePluginId: newActive,
          plugin: newPlugin,
          isDirty: isPluginDirty(maps.dirtyByPluginId, newActive),
          savedPath: getPluginSavedPath(maps.savedPathsByPluginId, newActive),
          ...maps
        }
      })
    },
    setActivePlugin: (id) => {
      const openPlugins = syncedOpenPlugins(get())
      const plugin = openPlugins.find((p) => p.id === id)
      // a tab that is not open is not switched to, and the store is left as it is
      if (plugin === undefined) return
      set((state) => ({
        openPlugins,
        activePluginId: id,
        plugin,
        isDirty: isPluginDirty(state.dirtyByPluginId, id),
        savedPath: getPluginSavedPath(state.savedPathsByPluginId, id)
      }))
    }
  }
}

function fileActions(
  set: SetPluginState,
  get: GetPluginState
): Pick<PluginState, 'reattachSource' | 'recordSaves'> {
  return {
    reattachSource: (id, rawSource, parsed, { keepTab, base }) => {
      // a tab that is not open has no file to reattach, and the store is left as it is
      const tab = get().openPlugins.find((p) => p.id === id)
      if (tab === undefined) return
      // An edit still waiting to be recorded is undone apart from the reload
      commitPending(id)
      set((state) => {
        const { importedFrom } = tab
        const fileName = (importedFrom ?? '').replace(/\.js$/i, '')
        const fromFile: PluginDefinition = {
          ...parsed,
          id,
          ...(importedFrom !== undefined && { importedFrom }),
          meta: { ...parsed.meta, name: fileName },
          rawSource
        }
        const baselineByPluginId = { ...state.baselineByPluginId, [id]: toBaseline(fromFile) }
        const baseByPluginId = { ...state.baseByPluginId, [id]: base }
        if (keepTab) {
          // The tab's values now count as edits to the file
          return {
            ...withRawSource(state, id, rawSource),
            baselineByPluginId,
            baseByPluginId,
            dirtyByPluginId: markPluginDirty(state.dirtyByPluginId, id, true),
            ...(state.plugin.id === id && { isDirty: true })
          }
        }
        return {
          openPlugins: upsertOpenPlugin(state.openPlugins, fromFile),
          ...(state.plugin.id === id && { plugin: fromFile, isDirty: false }),
          baselineByPluginId,
          baseByPluginId,
          dirtyByPluginId: markPluginDirty(state.dirtyByPluginId, id, false)
        }
      })
      // The values read from the file are an undo step of their own
      const reloaded = get().openPlugins.find((p) => p.id === id)
      if (!keepTab && reloaded !== undefined) useHistoryStore.getState().push(reloaded)
    },
    recordSaves: (records) => {
      set((state) => {
        let { openPlugins, plugin } = state
        const cleaned = new Set<string>()
        const savedPathsByPluginId = { ...state.savedPathsByPluginId }
        const baseByPluginId = { ...state.baseByPluginId }
        const baselineByPluginId = { ...state.baselineByPluginId }
        for (const { id, saved, path, sha256, written } of records) {
          const tab = plugin.id === id ? plugin : openPlugins.find((p) => p.id === id)
          if (tab === undefined) continue
          savedPathsByPluginId[id] = path
          baseByPluginId[id] = { path, sha256 }
          // An edit made while the file was written is not in it
          if (tab === saved) cleaned.add(id)
          if (!isImported(tab)) {
            continue
          }

          ;({ openPlugins, plugin } = withRawSource({ ...state, openPlugins, plugin }, id, written))
          baselineByPluginId[id] = toBaseline(saved)
        }
        const dirtyByPluginId = Object.fromEntries(
          Object.entries(state.dirtyByPluginId).filter(([id]) => !cleaned.has(id))
        )
        const isActiveSaved = records.some((r) => r.id === plugin.id)
        return {
          openPlugins,
          plugin,
          dirtyByPluginId,
          savedPathsByPluginId,
          baseByPluginId,
          baselineByPluginId,
          ...(isActiveSaved && {
            isDirty: isPluginDirty(dirtyByPluginId, plugin.id),
            savedPath: getPluginSavedPath(savedPathsByPluginId, plugin.id)
          })
        }
      })
    }
  }
}

const PLUGIN_PERSIST = definePersist<PluginState, PluginPersisted>({
  name: 'mz-plugin-studio-plugin',
  area: 'Open plugins',
  migrations: PLUGIN_MIGRATIONS,
  fields: {
    openPlugins: checkArrayOf(checkDefinition, tabName),
    activePluginId: checkStringOrNull,
    dirtyByPluginId: checkRecordOf(checkBoolean),
    savedPathsByPluginId: checkRecordOf(checkString),
    baselineByPluginId: checkRecordOf(checkBaseline),
    baseByPluginId: checkRecordOf(checkFileBase)
  },
  labels: {
    openPlugins: { all: 'open plugin tabs', one: 'open plugin' },
    activePluginId: 'the active tab',
    dirtyByPluginId: { all: 'unsaved-changes marks', one: 'unsaved-changes mark of tab' },
    savedPathsByPluginId: { all: 'saved file paths', one: 'saved file path of tab' },
    baselineByPluginId: { all: 'last-saved copies', one: 'last-saved copy of tab' },
    baseByPluginId: { all: 'files read or saved', one: 'file read or saved by tab' },
    // inside a plugin definition
    meta: '',
    parameters: { all: 'parameters', one: 'parameter' },
    commands: { all: 'commands', one: 'command' },
    args: { all: 'arguments', one: 'argument' },
    structs: { all: 'structs', one: 'struct' },
    noteParams: { all: 'note parameters', one: 'note parameter' },
    localizations: { all: 'translations', one: 'translation' },
    url: 'URL',
    orderAfter: 'load-after list',
    orderBefore: 'load-before list',
    rawSource: 'file text',
    importedFrom: 'source file name',
    ...PARAMETER_LABELS
  },
  // the objects the store holds: the storage writes only the tabs whose parts changed
  partialize: (state) => ({
    openPlugins: state.openPlugins,
    activePluginId: state.activePluginId,
    dirtyByPluginId: state.dirtyByPluginId,
    savedPathsByPluginId: state.savedPathsByPluginId,
    baselineByPluginId: state.baselineByPluginId,
    baseByPluginId: state.baseByPluginId
  }),
  prune: pruneClosedTabs,
  storage: pluginStorage()
})

export const usePluginStore = create<PluginState>()(
  persist(
    (set, get) => ({
      plugin: createEmptyPlugin(),
      openPlugins: [],
      activePluginId: null,
      isDirty: false,
      savedPath: null,
      dirtyByPluginId: {},
      savedPathsByPluginId: {},
      baselineByPluginId: {},
      baseByPluginId: {},

      setPlugin: (plugin, isDirty) =>
        set((state) => ({
          plugin,
          activePluginId: plugin.id,
          openPlugins: upsertOpenPlugin(state.openPlugins, plugin),
          ...(isDirty !== undefined && {
            dirtyByPluginId: markPluginDirty(state.dirtyByPluginId, plugin.id, isDirty)
          }),
          isDirty:
            isDirty ??
            isPluginDirty(
              state.dirtyByPluginId,
              plugin.id,
              state.activePluginId === plugin.id && state.isDirty
            ),
          savedPath: getPluginSavedPath(
            state.savedPathsByPluginId,
            plugin.id,
            state.activePluginId === plugin.id ? state.savedPath : null
          )
        })),
      updateMeta: (meta) =>
        set((state) =>
          updateActivePluginState(state, (plugin) => ({
            ...plugin,
            meta: { ...plugin.meta, ...meta }
          }))
        ),
      ...parameterActions(set, get),
      ...commandActions(set, get),
      ...structActions(set, get),
      // Multi-plugin
      ...tabActions(set, get),
      setCustomCode: (code) =>
        set((state) =>
          updateActivePluginState(state, (plugin) => ({
            ...plugin,
            customCode: code
          }))
        ),
      ...fileActions(set, get),

      // State
      setDirty: (isDirty) =>
        set((state) => ({
          isDirty,
          dirtyByPluginId: markPluginDirty(state.dirtyByPluginId, state.plugin.id, isDirty)
        }))
    }),
    PLUGIN_PERSIST
  )
)

// The ui store keeps a raw-mode switch per tab; once the open tabs have loaded, drop the
// switches of tabs no longer open. Nothing is saved when every switch belongs to an open tab.
function pruneRawMode(): void {
  const open = new Set(usePluginStore.getState().openPlugins.map((p) => p.id))
  const raw = useUIStore.getState().rawModeByPluginId
  const kept = Object.entries(raw).filter(([id]) => open.has(id))
  if (kept.length === Object.keys(raw).length) return
  useUIStore.setState({ rawModeByPluginId: Object.fromEntries(kept) })
}

// A tab the load gave a new id keeps its raw-mode switch under that id
function renameRawMode(): void {
  if (replacedIds.size === 0) return
  const raw = useUIStore.getState().rawModeByPluginId
  const renamed = Object.entries(raw).map(([id, isOn]): [string, boolean] => [
    replacedIds.get(id) ?? id,
    isOn
  ])
  replacedIds.clear()
  useUIStore.setState({ rawModeByPluginId: Object.fromEntries(renamed) })
}

function afterHydration(): void {
  renameRawMode()
  pruneRawMode()
}

if (usePluginStore.persist.hasHydrated()) afterHydration()
else usePluginStore.persist.onFinishHydration(afterHydration)
