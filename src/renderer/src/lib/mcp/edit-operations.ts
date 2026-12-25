// Turns the operations a client sends to edit_plugin into edits of the plugin store. What the user
// could not change in the editor either, or the studio could not keep, is refused before any edit.
import type { McpEditName, McpEditOperation, ParameterChanges } from '../../../../shared/mcp-tools'
import {
  createEmptyCommand,
  createEmptyParameter,
  createEmptyPlugin,
  createEmptyStruct,
  type PluginCommand,
  type PluginDefinition,
  type PluginParameter,
  type PluginStruct
} from '../../../../shared/types/plugin'
import { pathText, type FieldCheck } from '../../stores/persist'
import type { EditRefusal, ItemRefusal, PluginEditOperation } from '../../stores/plugin-edits'
import { checkCommand, checkMeta, checkStruct } from '../../stores/plugin-store'
import { checkSavedParameter } from '../param-io'
import type { TemplateRegistry } from '../generator/templates'
import { isTabHeaderReadOnly, isTabRawMode } from '../raw-mode'
import { refused, type Refusal } from './refusals'
import { templateEdit } from './template-edit'

/**
Takes the name of a part of an operation the studio could not keep
*/
type Report = (part: string) => void

/**
A value as the store reads it from its saved state, with an id where it had none. Every part the
store would not keep is reported.
*/
function kept<T>(check: FieldCheck<T>, value: unknown, fallback: T, at: string, report: Report): T {
  const checked = check(value, (path) => {
    report(pathText([{ key: at }, ...path]))
  })
  if (checked === undefined) report(at)
  return checked ?? fallback
}

function reportTwins(items: readonly PluginParameter[], at: string, report: Report): void {
  if (new Set(items.map(({ id }) => id)).size < items.length) report(`${at} (the same id twice)`)
}

const keptParameter = (value: unknown, at: string, report: Report): PluginParameter =>
  kept(checkSavedParameter, value, createEmptyParameter(), at, report)

function keptCommand(value: object, at: string, report: Report): PluginCommand {
  const command = kept(checkCommand, value, createEmptyCommand(), at, report)
  reportTwins(command.args, `${at}.args`, report)
  return command
}

function keptStruct(value: object, at: string, report: Report): PluginStruct {
  const struct = kept(checkStruct, value, createEmptyStruct(), at, report)
  reportTwins(struct.parameters, `${at}.parameters`, report)
  return struct
}

function keptChanges(
  { clear = [], ...changes }: ParameterChanges,
  report: Report
): { changes: Partial<PluginParameter>; clear: typeof clear } {
  keptParameter({ ...createEmptyParameter(), ...changes }, 'changes', report)
  return { changes, clear }
}

type Prepare<K extends McpEditName> = (
  operation: McpEditOperation<K>,
  report: Report
) => PluginEditOperation

const asItIs = <T extends PluginEditOperation>(operation: T): T => operation

const PREPARE: { readonly [K in Exclude<McpEditName, 'insertTemplate'>]: Prepare<K> } = {
  updateMeta: ({ op, changes: { clear = [], ...changes } }, report) => {
    const { meta } = createEmptyPlugin()
    checkMeta({ ...meta, ...changes }, meta.name, (path) => {
      report(pathText([{ key: 'changes' }, ...path]))
    })
    return { op, changes, clear }
  },
  addParameter: ({ op, parameter }, report) => ({
    op,
    parameter: keptParameter(parameter, 'parameter', report)
  }),
  updateParameter: (operation, report) => ({
    ...operation,
    ...keptChanges(operation.changes, report)
  }),
  removeParameter: asItIs,
  removeParameters: asItIs,
  reorderParameters: asItIs,
  addCommand: ({ op, command }, report) => ({
    op,
    command: keptCommand(command, 'command', report)
  }),
  updateCommand: ({ commandId, changes }, report) => {
    const command = keptCommand({ ...createEmptyCommand(), ...changes }, 'changes', report)
    const { args, ...others } = changes
    return {
      op: 'updateCommandAndCode',
      commandId,
      changes: { ...others, ...(args !== undefined && { args: command.args }) }
    }
  },
  removeCommand: asItIs,
  addCommandArg: ({ op, commandId, arg }, report) => ({
    op,
    commandId,
    arg: keptParameter(arg, 'arg', report)
  }),
  updateCommandArg: (operation, report) => ({
    ...operation,
    ...keptChanges(operation.changes, report)
  }),
  removeCommandArg: asItIs,
  addStruct: ({ op, struct }, report) => ({ op, struct: keptStruct(struct, 'struct', report) }),
  updateStruct: ({ op, structId, changes }, report) => {
    const struct = keptStruct({ ...createEmptyStruct(), ...changes }, 'changes', report)
    const { parameters, ...others } = changes
    return {
      op,
      structId,
      changes: { ...others, ...(parameters !== undefined && { parameters: struct.parameters }) }
    }
  },
  removeStruct: asItIs,
  addStructParam: ({ op, structId, parameter }, report) => ({
    op,
    structId,
    parameter: keptParameter(parameter, 'parameter', report)
  }),
  updateStructParam: (operation, report) => ({
    ...operation,
    ...keptChanges(operation.changes, report)
  }),
  removeStructParam: asItIs,
  setCustomCode: asItIs,
  replaceCode: asItIs
}

const prepared = <K extends keyof typeof PREPARE>(
  operation: McpEditOperation<K>,
  report: Report
): PluginEditOperation => PREPARE[operation.op](operation, report)

/**
Whether an operation changes the plugin's own code, which raw mode keeps as the file has it, or its
header, which raw mode can save only into a main annotation block
*/
const CHANGES_CODE: Readonly<Record<McpEditName, boolean>> = {
  updateMeta: false,
  addParameter: false,
  updateParameter: false,
  removeParameter: false,
  removeParameters: false,
  reorderParameters: false,
  addCommand: false,
  updateCommand: false,
  removeCommand: false,
  addCommandArg: false,
  updateCommandArg: false,
  removeCommandArg: false,
  addStruct: false,
  updateStruct: false,
  removeStruct: false,
  addStructParam: false,
  updateStructParam: false,
  removeStructParam: false,
  setCustomCode: true,
  replaceCode: true,
  insertTemplate: true
}

const isTranslationEdit = (operation: McpEditOperation): boolean =>
  operation.op === 'updateMeta' &&
  (Object.hasOwn(operation.changes, 'localizations') ||
    operation.changes.clear?.includes('localizations') === true)

/**
Why the user could not make an operation in this tab's editor either, if so
*/
function readOnlyRule(
  tabId: string
): (operation: McpEditOperation) => 'code' | 'header' | undefined {
  const isRaw = isTabRawMode(tabId)
  const isHeaderReadOnly = isTabHeaderReadOnly(tabId)
  return (operation) => {
    if (isRaw && (CHANGES_CODE[operation.op] || isTranslationEdit(operation))) return 'code'
    return isHeaderReadOnly ? 'header' : undefined
  }
}

/**
A field an operation both sets and takes away
*/
const setAndCleared = (operation: McpEditOperation): string | undefined =>
  'changes' in operation && 'clear' in operation.changes
    ? operation.changes.clear.find((field) => Object.hasOwn(operation.changes, field))
    : undefined

const NONE_APPLIED = 'None of the operations was applied.'

const refusedAt = (
  kind: Refusal['kind'],
  index: number,
  op: string,
  reason: string,
  next: string
): Refusal =>
  refused(
    kind,
    `Operation ${String(index)} (${op}), counting from 0, ${reason}. ${NONE_APPLIED} ${next}`
  )

/**
What the user loses with raw mode off. The studio asks them before a save that does it, but by then
the client has made its edits.
*/
const PRICE =
  'First tell the user what that costs: a save then writes the whole file anew, with no code but the custom code. That code then runs inside a function, so other plugins no longer reach the names at its top level, and the translated texts of parameters and commands are lost. generate_code has the whole file while raw mode is on.'

const READ_ONLY: Readonly<Record<'code' | 'header', readonly [string, string]>> = {
  code: [
    "changes the plugin's own code or its translated texts, which raw mode keeps as the file has them",
    `Send the list without it, or ask the user to turn raw mode off in the studio's preview and then send the list again. ${PRICE}`
  ],
  header: [
    'changes the header of a file that has no main annotation block (/*: or /*:en), which raw mode cannot save',
    `Ask the user to turn raw mode off in the studio's preview, then send the list again. ${PRICE}`
  ]
}

type NotMade = readonly [kind: Refusal['kind'], reason: string, next: string]

const NOT_MADE: Readonly<Record<ItemRefusal, NotMade>> = {
  'unknown-target': [
    'not-found',
    'names an id or a position the plugin does not have at that point of the list',
    'Call get_plugin for what it has, correct the operation and send the whole list again.'
  ],
  'taken-id': [
    'invalid-arguments',
    'adds an item with an id that its list has already',
    'Leave the id out to get a new one, and send the whole list again.'
  ]
}

const notOnce = (matches: number): NotMade =>
  matches === 0
    ? [
        'not-found',
        'gives an oldText the custom code does not have at that point of the list',
        'The user may have changed the code. Read it again with get_plugin (text, field customCode), take oldText from there with its indentation, not from generate_code, which indents it further, and send the whole list again.'
      ]
    : [
        'invalid-arguments',
        `gives an oldText the custom code has ${String(matches)} times at that point of the list`,
        'Add the lines around it to oldText and to newText until the code has it once, and send the whole list again.'
      ]

/**
The refusal of a list whose operation at `index` the store did not make
*/
export function notMade(
  reason: EditRefusal,
  index: number,
  operations: readonly McpEditOperation[]
): Refusal {
  const op = operations.map((operation) => operation.op).at(index)
  const [kind, why, next] = typeof reason === 'string' ? NOT_MADE[reason] : notOnce(reason.matches)
  return refusedAt(kind, index, String(op), why, next)
}

/**
Why an operation is refused whatever the plugin holds, if so
*/
function refusalOf(
  operation: McpEditOperation,
  index: number,
  readOnly: ReturnType<typeof readOnlyRule>
): Refusal | undefined {
  const rule = readOnly(operation)
  if (rule !== undefined) return refusedAt('read-only', index, operation.op, ...READ_ONLY[rule])
  const twice = setAndCleared(operation)
  return twice === undefined
    ? undefined
    : refusedAt(
        'invalid-arguments',
        index,
        operation.op,
        `both sets and clears ${twice}`,
        'Name the field in changes or in clear, not in both, and send the whole list again.'
      )
}

/**
Most parts of an operation one refusal names
*/
const MOST_NAMED = 5

/**
The edits a client's list stands for, one for each operation, or why the list is refused
*/
export function editsOf(
  { id: tabId, meta }: PluginDefinition,
  operations: readonly McpEditOperation[],
  templates: TemplateRegistry
): Refusal | { ok: true; edits: PluginEditOperation[] } {
  const readOnly = readOnlyRule(tabId)
  let pluginName = meta.name
  const edits: PluginEditOperation[] = []
  for (const [index, operation] of operations.entries()) {
    const refusal = refusalOf(operation, index, readOnly)
    if (refusal !== undefined) return refusal
    if (operation.op === 'insertTemplate') {
      const read = templateEdit(templates, operation, pluginName)
      if (!read.ok) return refusedAt(read.kind, index, operation.op, read.reason, read.next)
      edits.push(read.edit)
      continue
    }
    if (operation.op === 'updateMeta') pluginName = operation.changes.name ?? pluginName
    const lost: string[] = []
    const edit = prepared(operation, (part) => {
      lost.push(part)
    })
    if (lost.length > 0) {
      return refusedAt(
        'invalid-arguments',
        index,
        operation.op,
        `has values the studio cannot keep: ${lost.slice(0, MOST_NAMED).join(', ')}`,
        'Correct them and send the whole list again.'
      )
    }
    edits.push(edit)
  }
  return { ok: true, edits }
}
