// What each edit does to a plugin, as pure functions with one entry per edit action of the plugin
// store. An edit that names an item the plugin does not hold is refused, not passed over.
import type {
  PluginCommand,
  PluginDefinition,
  PluginMeta,
  PluginParameter,
  PluginStruct
} from '../types/plugin'

/**
The arguments of each edit
*/
interface EditArguments {
  updateMeta: { changes: Partial<PluginMeta> }
  addParameter: { parameter: PluginParameter }
  updateParameter: { parameterId: string; changes: Partial<PluginParameter> }
  removeParameter: { parameterId: string }
  removeParameters: { parameterIds: readonly string[] }
  reorderParameters: { fromIndex: number; toIndex: number }
  addCommand: { command: PluginCommand }
  updateCommand: { commandId: string; changes: Partial<PluginCommand> }
  removeCommand: { commandId: string }
  addCommandArg: { commandId: string; arg: PluginParameter }
  updateCommandArg: { commandId: string; argId: string; changes: Partial<PluginParameter> }
  removeCommandArg: { commandId: string; argId: string }
  addStruct: { struct: PluginStruct }
  updateStruct: { structId: string; changes: Partial<PluginStruct> }
  removeStruct: { structId: string }
  addStructParam: { structId: string; parameter: PluginParameter }
  updateStructParam: { structId: string; paramId: string; changes: Partial<PluginParameter> }
  removeStructParam: { structId: string; paramId: string }
  setCustomCode: { code: string }
}

type EditName = keyof EditArguments

/**
One edit of a plugin: `op` names it, the other fields are its arguments
*/
export type PluginEditOperation<K extends EditName = EditName> = {
  [P in K]: { op: P } & EditArguments[P]
}[K]

/**
Why an edit was not made
*/
export type EditRefusal = 'unknown-target'

interface Item {
  id: string
}

export const hasItem = (items: readonly Item[] | undefined, id: string): boolean =>
  items?.some((item) => item.id === id) === true

const withItem = <T extends Item>(items: readonly T[], id: string, edit: (item: T) => T): T[] =>
  items.map((item) => (item.id === id ? edit(item) : item))

const withoutItem = <T extends Item>(items: readonly T[], id: string): T[] =>
  items.filter((item) => item.id !== id)

const argsOf = (plugin: PluginDefinition, commandId: string): PluginParameter[] | undefined =>
  plugin.commands.find((c) => c.id === commandId)?.args

const fieldsOf = (plugin: PluginDefinition, structId: string): PluginParameter[] | undefined =>
  plugin.structs.find((s) => s.id === structId)?.parameters

const isIndexIn = (index: number, items: readonly unknown[]): boolean =>
  index >= 0 && index < items.length

const withoutParameters = (plugin: PluginDefinition, ids: ReadonlySet<string>): PluginDefinition =>
  ids.size === 0
    ? plugin
    : { ...plugin, parameters: plugin.parameters.filter((p) => !ids.has(p.id)) }

const moved = <T>(items: readonly T[], fromIndex: number, toIndex: number): T[] =>
  items.toSpliced(fromIndex, 1).toSpliced(toIndex, 0, ...items.slice(fromIndex, fromIndex + 1))

const withCommand = (
  plugin: PluginDefinition,
  id: string,
  edit: (command: PluginCommand) => PluginCommand
): PluginDefinition => ({ ...plugin, commands: withItem(plugin.commands, id, edit) })

const withStruct = (
  plugin: PluginDefinition,
  id: string,
  edit: (struct: PluginStruct) => PluginStruct
): PluginDefinition => ({ ...plugin, structs: withItem(plugin.structs, id, edit) })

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

type EditUpdaters = {
  readonly [K in EditName]: (
    plugin: PluginDefinition,
    edit: EditArguments[K]
  ) => PluginDefinition | EditRefusal
}

const EDIT_UPDATERS: EditUpdaters = {
  updateMeta: (plugin, { changes }) => ({ ...plugin, meta: { ...plugin.meta, ...changes } }),

  addParameter: (plugin, { parameter }) => ({
    ...plugin,
    parameters: [...plugin.parameters, parameter]
  }),
  updateParameter: (plugin, { parameterId, changes }) =>
    hasItem(plugin.parameters, parameterId)
      ? {
          ...plugin,
          parameters: withItem(plugin.parameters, parameterId, (p) => editParameter(p, changes))
        }
      : 'unknown-target',
  removeParameter: (plugin, { parameterId }) =>
    hasItem(plugin.parameters, parameterId)
      ? { ...plugin, parameters: withoutItem(plugin.parameters, parameterId) }
      : 'unknown-target',
  removeParameters: (plugin, { parameterIds }) =>
    parameterIds.every((id) => hasItem(plugin.parameters, id))
      ? withoutParameters(plugin, new Set(parameterIds))
      : 'unknown-target',
  reorderParameters: (plugin, { fromIndex, toIndex }) =>
    isIndexIn(fromIndex, plugin.parameters) && isIndexIn(toIndex, plugin.parameters)
      ? { ...plugin, parameters: moved(plugin.parameters, fromIndex, toIndex) }
      : 'unknown-target',

  addCommand: (plugin, { command }) => ({ ...plugin, commands: [...plugin.commands, command] }),
  updateCommand: (plugin, { commandId, changes }) =>
    hasItem(plugin.commands, commandId)
      ? withCommand(plugin, commandId, (c) => ({ ...c, ...changes }))
      : 'unknown-target',
  removeCommand: (plugin, { commandId }) =>
    hasItem(plugin.commands, commandId)
      ? { ...plugin, commands: withoutItem(plugin.commands, commandId) }
      : 'unknown-target',
  addCommandArg: (plugin, { commandId, arg }) =>
    hasItem(plugin.commands, commandId)
      ? withCommand(plugin, commandId, (c) => ({ ...c, args: [...c.args, arg] }))
      : 'unknown-target',
  updateCommandArg: (plugin, { commandId, argId, changes }) =>
    hasItem(argsOf(plugin, commandId), argId)
      ? withCommand(plugin, commandId, (c) => ({
          ...c,
          args: withItem(c.args, argId, (a) => editParameter(a, changes))
        }))
      : 'unknown-target',
  removeCommandArg: (plugin, { commandId, argId }) =>
    hasItem(argsOf(plugin, commandId), argId)
      ? withCommand(plugin, commandId, (c) => ({ ...c, args: withoutItem(c.args, argId) }))
      : 'unknown-target',

  addStruct: (plugin, { struct }) => ({ ...plugin, structs: [...plugin.structs, struct] }),
  updateStruct: (plugin, { structId, changes }) =>
    hasItem(plugin.structs, structId)
      ? withStruct(plugin, structId, (s) => ({ ...s, ...changes }))
      : 'unknown-target',
  removeStruct: (plugin, { structId }) =>
    hasItem(plugin.structs, structId)
      ? { ...plugin, structs: withoutItem(plugin.structs, structId) }
      : 'unknown-target',
  addStructParam: (plugin, { structId, parameter }) =>
    hasItem(plugin.structs, structId)
      ? withStruct(plugin, structId, (s) => ({ ...s, parameters: [...s.parameters, parameter] }))
      : 'unknown-target',
  updateStructParam: (plugin, { structId, paramId, changes }) =>
    hasItem(fieldsOf(plugin, structId), paramId)
      ? withStruct(plugin, structId, (s) => ({
          ...s,
          parameters: withItem(s.parameters, paramId, (p) => editParameter(p, changes))
        }))
      : 'unknown-target',
  removeStructParam: (plugin, { structId, paramId }) =>
    hasItem(fieldsOf(plugin, structId), paramId)
      ? withStruct(plugin, structId, (s) => ({
          ...s,
          parameters: withoutItem(s.parameters, paramId)
        }))
      : 'unknown-target',

  setCustomCode: (plugin, { code }) => ({ ...plugin, customCode: code })
}

/**
The plugin after one edit, or why it was not made. An edit with nothing to do gives the very same
plugin back.
*/
export const editedPlugin = <K extends EditName>(
  plugin: PluginDefinition,
  edit: PluginEditOperation<K>
): PluginDefinition | EditRefusal => EDIT_UPDATERS[edit.op](plugin, edit)
