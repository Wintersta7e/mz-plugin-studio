// What each edit does to a plugin, as pure functions with one entry per edit action of the plugin
// store. An edit that names an item the plugin does not hold is refused, not passed over.
import { appendTemplateCode, replacedCode } from '../lib/generator/custom-code'
import { renameCommandInCode, type RenamedCode } from '../lib/generator/rename-command'
import type {
  OptionalKey,
  PluginCommand,
  PluginDefinition,
  PluginMeta,
  PluginParameter,
  PluginStruct
} from '../types/plugin'

interface ParameterChanges {
  changes: Partial<PluginParameter>
  /**
  The fields to take away
  */
  clear?: readonly OptionalKey<PluginParameter>[]
}

/**
The arguments of each edit
*/
interface EditArguments {
  updateMeta: { changes: Partial<PluginMeta>; clear?: readonly OptionalKey<PluginMeta>[] }
  addParameter: { parameter: PluginParameter }
  updateParameter: { parameterId: string } & ParameterChanges
  removeParameter: { parameterId: string }
  removeParameters: { parameterIds: readonly string[] }
  reorderParameters: { fromIndex: number; toIndex: number }
  addCommand: { command: PluginCommand }
  updateCommand: { commandId: string; changes: Partial<PluginCommand> }
  /**
  `updateCommand`, with a new name also where the custom code registers the command
  */
  updateCommandAndCode: { commandId: string; changes: Partial<PluginCommand> }
  removeCommand: { commandId: string }
  addCommandArg: { commandId: string; arg: PluginParameter }
  updateCommandArg: { commandId: string; argId: string } & ParameterChanges
  removeCommandArg: { commandId: string; argId: string }
  addStruct: { struct: PluginStruct }
  updateStruct: { structId: string; changes: Partial<PluginStruct> }
  removeStruct: { structId: string }
  addStructParam: { structId: string; parameter: PluginParameter }
  updateStructParam: { structId: string; paramId: string } & ParameterChanges
  removeStructParam: { structId: string; paramId: string }
  setCustomCode: { code: string }
  /**
  A piece of the custom code, which has to have `oldText` exactly once
  */
  replaceCode: { oldText: string; newText: string }
  /**
  The code of a template, and the command that code registers, if it does
  */
  insertTemplate: { code: string; command?: PluginCommand }
}

type EditName = keyof EditArguments

/**
One edit of a plugin: `op` names it, the other fields are its arguments
*/
export type PluginEditOperation<K extends EditName = EditName> = {
  [P in K]: { op: P } & EditArguments[P]
}[K]

/**
Why an edit was not made: it names an item the plugin does not hold, or adds one whose id its list
has already
*/
export type ItemRefusal = 'unknown-target' | 'taken-id'

/**
Or it replaces a text the custom code has `matches` times instead of once
*/
export type EditRefusal = ItemRefusal | { matches: number }

export const isEditRefusal = (result: PluginDefinition | EditRefusal): result is EditRefusal =>
  typeof result === 'string' || 'matches' in result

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
function editParameter(
  param: PluginParameter,
  { changes, clear = [] }: ParameterChanges
): PluginParameter {
  let edited: PluginParameter = { ...param, ...changes }
  for (const field of clear) {
    const { [field]: value, ...others } = edited
    if (value !== undefined) edited = others
  }
  const isRetyped = (['type', 'arrayType', 'structType'] as const).some(
    (key) => edited[key] !== param[key]
  )
  return isRetyped && !Object.hasOwn(changes, 'rawType')
    ? { ...edited, rawType: undefined }
    : edited
}

function editMeta(
  meta: PluginMeta,
  { changes, clear = [] }: EditArguments['updateMeta']
): PluginMeta {
  let edited: PluginMeta = { ...meta, ...changes }
  for (const field of clear) {
    const { [field]: value, ...others } = edited
    if (value !== undefined) edited = others
  }
  return edited
}

/**
The custom code with `name` in each place that registers `command`, as `renameCommandInCode` finds
them; undefined when there is none
*/
export const codeWithRename = (
  plugin: PluginDefinition,
  command: PluginCommand,
  name: string,
  last?: RenamedCode
): RenamedCode | undefined =>
  renameCommandInCode(
    plugin.customCode ?? '',
    {
      command,
      name,
      pluginName: plugin.meta.name,
      namesakes: plugin.commands.filter((other) => other.name === command.name)
    },
    last
  )

function renamedInCode(
  plugin: PluginDefinition,
  commandId: string,
  name: string | undefined
): PluginDefinition {
  const command = plugin.commands.find((c) => c.id === commandId)
  if (command === undefined || name === undefined) return plugin
  const renamed = codeWithRename(plugin, command, name)
  return renamed === undefined ? plugin : { ...plugin, customCode: renamed.code }
}

/**
The command to add for a template whose code registers `declared`, so that the plugin's header names
it: none when it registers none, or when the plugin has a command of that name, which stays as it is
*/
export const commandToDeclare = (
  commands: readonly PluginCommand[],
  declared: PluginCommand | undefined
): PluginCommand | undefined =>
  commands.some(({ name }) => name === declared?.name) ? undefined : declared

/**
Why an argument or field cannot be added to `items`, the list of a command or struct if there is one
*/
function additionRefusal(items: readonly Item[] | undefined, added: Item): ItemRefusal | undefined {
  if (items === undefined) return 'unknown-target'
  return hasItem(items, added.id) ? 'taken-id' : undefined
}

type EditUpdater<K extends EditName> = (
  plugin: PluginDefinition,
  edit: EditArguments[K]
) => PluginDefinition | EditRefusal

const updateCommand: EditUpdater<'updateCommand'> = (plugin, { commandId, changes }) =>
  hasItem(plugin.commands, commandId)
    ? withCommand(plugin, commandId, (c) => ({ ...c, ...changes }))
    : 'unknown-target'

const EDIT_UPDATERS: { readonly [K in EditName]: EditUpdater<K> } = {
  updateMeta: (plugin, edit) => ({ ...plugin, meta: editMeta(plugin.meta, edit) }),

  addParameter: (plugin, { parameter }) =>
    hasItem(plugin.parameters, parameter.id)
      ? 'taken-id'
      : { ...plugin, parameters: [...plugin.parameters, parameter] },
  updateParameter: (plugin, { parameterId, ...edit }) =>
    hasItem(plugin.parameters, parameterId)
      ? {
          ...plugin,
          parameters: withItem(plugin.parameters, parameterId, (p) => editParameter(p, edit))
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

  addCommand: (plugin, { command }) =>
    hasItem(plugin.commands, command.id)
      ? 'taken-id'
      : { ...plugin, commands: [...plugin.commands, command] },
  updateCommand,
  updateCommandAndCode: (plugin, edit) =>
    updateCommand(renamedInCode(plugin, edit.commandId, edit.changes.name), edit),
  removeCommand: (plugin, { commandId }) =>
    hasItem(plugin.commands, commandId)
      ? { ...plugin, commands: withoutItem(plugin.commands, commandId) }
      : 'unknown-target',
  addCommandArg: (plugin, { commandId, arg }) =>
    additionRefusal(argsOf(plugin, commandId), arg) ??
    withCommand(plugin, commandId, (c) => ({ ...c, args: [...c.args, arg] })),
  updateCommandArg: (plugin, { commandId, argId, ...edit }) =>
    hasItem(argsOf(plugin, commandId), argId)
      ? withCommand(plugin, commandId, (c) => ({
          ...c,
          args: withItem(c.args, argId, (a) => editParameter(a, edit))
        }))
      : 'unknown-target',
  removeCommandArg: (plugin, { commandId, argId }) =>
    hasItem(argsOf(plugin, commandId), argId)
      ? withCommand(plugin, commandId, (c) => ({ ...c, args: withoutItem(c.args, argId) }))
      : 'unknown-target',

  addStruct: (plugin, { struct }) =>
    hasItem(plugin.structs, struct.id)
      ? 'taken-id'
      : { ...plugin, structs: [...plugin.structs, struct] },
  updateStruct: (plugin, { structId, changes }) =>
    hasItem(plugin.structs, structId)
      ? withStruct(plugin, structId, (s) => ({ ...s, ...changes }))
      : 'unknown-target',
  removeStruct: (plugin, { structId }) =>
    hasItem(plugin.structs, structId)
      ? { ...plugin, structs: withoutItem(plugin.structs, structId) }
      : 'unknown-target',
  addStructParam: (plugin, { structId, parameter }) =>
    additionRefusal(fieldsOf(plugin, structId), parameter) ??
    withStruct(plugin, structId, (s) => ({ ...s, parameters: [...s.parameters, parameter] })),
  updateStructParam: (plugin, { structId, paramId, ...edit }) =>
    hasItem(fieldsOf(plugin, structId), paramId)
      ? withStruct(plugin, structId, (s) => ({
          ...s,
          parameters: withItem(s.parameters, paramId, (p) => editParameter(p, edit))
        }))
      : 'unknown-target',
  removeStructParam: (plugin, { structId, paramId }) =>
    hasItem(fieldsOf(plugin, structId), paramId)
      ? withStruct(plugin, structId, (s) => ({
          ...s,
          parameters: withoutItem(s.parameters, paramId)
        }))
      : 'unknown-target',

  setCustomCode: (plugin, { code }) => ({ ...plugin, customCode: code }),
  replaceCode: (plugin, { oldText, newText }) => {
    const { matches, code } = replacedCode(plugin.customCode ?? '', oldText, newText)
    return matches === 1 ? { ...plugin, customCode: code } : { matches }
  },
  insertTemplate: (plugin, { code, command }) => {
    const declared = commandToDeclare(plugin.commands, command)
    return {
      ...plugin,
      customCode: appendTemplateCode(plugin.customCode ?? '', code),
      commands: declared === undefined ? plugin.commands : [...plugin.commands, declared]
    }
  }
}

/**
The plugin after one edit, or why it was not made. An edit with nothing to do gives the very same
plugin back.
*/
export const editedPlugin = <K extends EditName>(
  plugin: PluginDefinition,
  edit: PluginEditOperation<K>
): PluginDefinition | EditRefusal => EDIT_UPDATERS[edit.op](plugin, edit)

/**
The id of the item each edit adds to the plugin it made, or `undefined` for an edit that adds none
*/
const ADDED_ID: {
  readonly [K in EditName]:
    ((edit: PluginEditOperation<K>, edited: PluginDefinition) => string | undefined) | undefined
} = {
  updateMeta: undefined,
  addParameter: ({ parameter }) => parameter.id,
  updateParameter: undefined,
  removeParameter: undefined,
  removeParameters: undefined,
  reorderParameters: undefined,
  addCommand: ({ command }) => command.id,
  updateCommand: undefined,
  updateCommandAndCode: undefined,
  removeCommand: undefined,
  addCommandArg: ({ arg }) => arg.id,
  updateCommandArg: undefined,
  removeCommandArg: undefined,
  addStruct: ({ struct }) => struct.id,
  updateStruct: undefined,
  removeStruct: undefined,
  addStructParam: ({ parameter }) => parameter.id,
  updateStructParam: undefined,
  removeStructParam: undefined,
  setCustomCode: undefined,
  replaceCode: undefined,
  // Its command is left out where the plugin declares it already
  insertTemplate: ({ command }, { commands }) => commands.find((c) => c === command)?.id
}

/**
The id of the item an edit added to the plugin it made, if it added one
*/
export const addedId = <K extends EditName>(
  edit: PluginEditOperation<K>,
  edited: PluginDefinition
): string | undefined => ADDED_ID[edit.op]?.(edit, edited)
