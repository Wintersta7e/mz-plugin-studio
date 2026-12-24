// The contract of the MCP endpoint, stated once: its address, the protocol versions it speaks, its
// limits, and every tool with its arguments and the JSON Schema published for them. An object
// schema is built against the type it describes, so a schema that names a field the type lacks,
// misses one, or gets the required fields wrong fails the typecheck.
import {
  ALL_PARAM_TYPES,
  type LocalizedContent,
  type NoteParam,
  type PluginCommand,
  type PluginMeta,
  type PluginParameter,
  type PluginStruct,
  type SelectOption
} from './types/plugin'
import type { MZProject } from './types/mz'
import { OUTPUT_REFUSALS } from './save-refusal'

/**
The protocol versions the server speaks; the first answers a client that asks for another
*/
export const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18'] as const

export type McpProtocolVersion = (typeof MCP_PROTOCOL_VERSIONS)[number]

/**
The one path the server answers
*/
export const MCP_PATH = '/mcp'

/**
The file in the app's user data folder that keeps whether the server is on, its port and its key
*/
export const MCP_SETTINGS_FILE = 'mcp-server.json'

/**
Largest request body the server reads: room for the custom code of a very large plugin
*/
export const MCP_MAX_REQUEST_BYTES = 1_048_576

/**
Most characters of JSON a tool's value may have: about what a client reads of one answer
*/
export const MCP_MAX_VALUE_CHARS = 64_000

/**
Most characters of JSON the window's answer to a call may have: one value and what is around it
*/
export const MCP_MAX_RESULT_CHARS = MCP_MAX_VALUE_CHARS + 2048

/**
Most characters the answer to a client may have. It holds a value twice, once as an object and once
as text, where escaping it a second time at most doubles it. A limit the others add up to: nothing
cuts an answer to it.
@internal exported for tests
*/
export const MCP_MAX_RESPONSE_CHARS = 3 * MCP_MAX_VALUE_CHARS + 4096

/**
Most calls that wait while another one runs
*/
export const MCP_QUEUE_CAP = 8

/**
How long a call may run, and how long one waits for its turn
*/
export const MCP_CALL_TIMEOUT_MS = 30_000

/**
Most lines of a text one call may ask for
*/
const MAX_WINDOW_LINES = 400

/**
What the server is doing. `url` is there while it listens; `error` says why it could not, or, beside
any other state, why the change asked for was not made. Beside `off` it is a text of its own, as a
server that was to be turned off is off even when that could not be saved.
*/
export interface McpStatus {
  state: 'off' | 'listening' | 'port-in-use' | 'error'
  url?: string
  error?: string
}

/**
Why a call was answered without its tool running
*/
export type TransportRefusalKind = 'not-ready' | 'timeout' | 'server-off' | 'invalid-arguments'

/**
Why the window did not do what a call asked for
*/
export const RENDERER_REFUSAL_KINDS = [
  'failed',
  'no-project',
  'not-found',
  'no-such-tab',
  ...OUTPUT_REFUSALS
] as const

type RendererRefusalKind = (typeof RENDERER_REFUSAL_KINDS)[number]

/**
What the window answers a call: the tool's value, or why there is none
*/
export type McpToolResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; kind: RendererRefusalKind; message: string }

export const MCP_TOOLS = [
  'get_studio_state',
  'get_project_data',
  'list_project_plugins',
  'get_plugin',
  'list_templates',
  'generate_code',
  'validate_plugin',
  'create_plugin',
  'open_project_plugin',
  'edit_plugin',
  'save_plugin'
] as const

export type McpToolName = (typeof MCP_TOOLS)[number]

/**
The lists of a project a tool can read
*/
type ProjectDataKind = {
  [K in keyof MZProject]-?: MZProject[K] extends unknown[] ? K : never
}[keyof MZProject]

const PROJECT_DATA_KINDS = {
  switches: true,
  variables: true,
  actors: true,
  items: true,
  maps: true,
  skills: true,
  weapons: true,
  armors: true,
  enemies: true,
  states: true,
  animations: true,
  tilesets: true,
  commonEvents: true,
  classes: true,
  troops: true
} as const satisfies Record<ProjectDataKind, true>

/**
An item to add: it may leave out its id, and then gets a new one
*/
type Added<T extends { id: string }> = Omit<T, 'id'> & { id?: string }

/**
The fields to change of an item, which keeps its id
*/
type Changes<T extends { id: string }> = Partial<Omit<T, 'id'>>

/**
One step of an edit, named after what the editor does
*/
type McpEditOperation =
  | { op: 'updateMeta'; changes: Partial<PluginMeta> }
  | { op: 'addParameter'; parameter: Added<PluginParameter> }
  | { op: 'updateParameter'; parameterId: string; changes: Changes<PluginParameter> }
  | { op: 'removeParameter'; parameterId: string }
  | { op: 'removeParameters'; parameterIds: string[] }
  | { op: 'reorderParameters'; fromIndex: number; toIndex: number }
  | { op: 'addCommand'; command: Added<PluginCommand> }
  | { op: 'updateCommand'; commandId: string; changes: Changes<PluginCommand> }
  | { op: 'removeCommand'; commandId: string }
  | { op: 'addCommandArg'; commandId: string; arg: Added<PluginParameter> }
  | {
      op: 'updateCommandArg'
      commandId: string
      argId: string
      changes: Changes<PluginParameter>
    }
  | { op: 'removeCommandArg'; commandId: string; argId: string }
  | { op: 'addStruct'; struct: Added<PluginStruct> }
  | { op: 'updateStruct'; structId: string; changes: Changes<PluginStruct> }
  | { op: 'removeStruct'; structId: string }
  | { op: 'addStructParam'; structId: string; parameter: Added<PluginParameter> }
  | {
      op: 'updateStructParam'
      structId: string
      paramId: string
      changes: Changes<PluginParameter>
    }
  | { op: 'removeStructParam'; structId: string; paramId: string }
  | { op: 'setCustomCode'; code: string }
  | { op: 'insertTemplate'; templateId: string; values: Record<string, unknown> }

type NoArguments = Record<string, never>

export interface LineWindow {
  fromLine: number
  lineCount: number
}

export interface TextWindow extends LineWindow {
  field: 'customCode' | 'help'
  language?: string
}

interface ListPage {
  list: 'parameters' | 'commands' | 'structs'
  offset: number
}

/**
The arguments of every tool
*/
export interface McpToolArgs {
  get_studio_state: NoArguments
  get_project_data: { kind: ProjectDataKind; offset?: number }
  list_project_plugins: { offset?: number }
  get_plugin: { tabId: string; page?: ListPage; text?: TextWindow }
  list_templates: { offset?: number }
  generate_code: { tabId: string; window?: LineWindow }
  validate_plugin: { tabId: string }
  create_plugin: { meta?: Partial<PluginMeta> }
  open_project_plugin: { filename: string }
  edit_plugin: { tabId: string; operations: McpEditOperation[] }
  save_plugin: { tabId: string }
}

/**
How long a text is that is read by lines
*/
export interface McpTextInfo {
  length: number
  lineCount: number
}

/**
Whole lines of a text, each with its line end, so that all of them in a row are the text itself.
`nextLine` is there while more follow.
*/
export interface McpLineWindow extends LineWindow {
  text: string
  nextLine?: number
}

/**
Entries of a list from `offset` on; `nextOffset` is there while more follow
*/
export interface McpPage<T> {
  total: number
  offset: number
  nextOffset?: number
  items: T[]
}

/**
An open plugin as a client reads it: its long texts by their size only
*/
export interface McpPlugin {
  id: string
  meta: Omit<PluginMeta, 'help' | 'localizations'> & {
    help: McpTextInfo
    localizations?: Record<string, Omit<LocalizedContent, 'help'> & { help?: McpTextInfo }>
  }
  customCode: McpTextInfo
  rawSourceLength?: number
  parameters: McpPage<PluginParameter>
  commands: McpPage<PluginCommand>
  structs: McpPage<PluginStruct>
}

/**
A call with the arguments its tool takes
*/
export type McpToolRequest = {
  [T in McpToolName]: { tool: T; args: McpToolArgs[T] }
}[McpToolName]

/**
A call as the window gets it; its answer names the same `callId`
*/
export type McpToolCall = { callId: string } & McpToolRequest

/**
The part of JSON Schema 2020-12 the tools' schemas use
*/
export interface McpSchema {
  readonly description?: string
  readonly type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean'
  readonly properties?: Readonly<Record<string, McpSchema>>
  readonly required?: readonly string[]
  /**
  `false`, or the schema of every property `properties` does not name
  */
  readonly additionalProperties?: false | McpSchema
  readonly items?: McpSchema
  readonly enum?: readonly string[]
  readonly const?: string
  readonly minimum?: number
  readonly maximum?: number
  readonly minLength?: number
  readonly oneOf?: readonly McpSchema[]
  readonly $ref?: `#/$defs/${string}`
  readonly $defs?: Readonly<Record<string, McpSchema>>
}

type RequiredKey<T> = {
  [K in keyof T]-?: object extends Pick<T, K> ? never : K
}[keyof T]

/**
A schema of exactly the fields of `T`
*/
type McpObjectSchema<T> = McpSchema & {
  readonly type: 'object'
  readonly properties: { readonly [K in keyof T]-?: McpSchema }
  readonly required: readonly string[]
}

// `NoInfer`: the type comes from where the schema is used, never from the fields it is given
function objectOf<T>(
  properties: McpObjectSchema<NoInfer<T>>['properties'],
  required: Readonly<Record<RequiredKey<NoInfer<T>>, true>>
): McpObjectSchema<T> {
  return {
    type: 'object',
    properties,
    required: Object.keys(required),
    additionalProperties: false
  }
}

const text: McpSchema = { type: 'string' }
const nonEmptyText: McpSchema = { type: 'string', minLength: 1 }
const flag: McpSchema = { type: 'boolean' }
const count: McpSchema = { type: 'integer', minimum: 0 }
const listOf = (items: McpSchema): McpSchema => ({ type: 'array', items })
const tabId: McpSchema = {
  type: 'string',
  description:
    'The id of an open plugin, from get_studio_state, create_plugin or open_project_plugin'
}
const offset: McpSchema = {
  ...count,
  description: 'Where the page starts: the nextOffset of the page before it'
}
const paramType: McpSchema = { type: 'string', enum: [...ALL_PARAM_TYPES] }
const lineWindow: McpObjectSchema<LineWindow>['properties'] = {
  fromLine: { type: 'integer', minimum: 1 },
  lineCount: { type: 'integer', minimum: 1, maximum: MAX_WINDOW_LINES }
}

const parameterFields: McpObjectSchema<Changes<PluginParameter>>['properties'] = {
  name: { type: 'string', description: 'The name the code reads it by' },
  text: { type: 'string', description: 'The name RPG Maker MZ shows' },
  desc: text,
  type: paramType,
  default: { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] },
  min: { type: 'number' },
  max: { type: 'number' },
  decimals: { type: 'number' },
  options: listOf(objectOf<SelectOption>({ value: text, text }, { value: true, text: true })),
  structType: { type: 'string', description: 'For type struct: the name of the struct' },
  arrayType: { ...paramType, description: 'For type array: the type of its elements' },
  dir: { type: 'string', description: 'For type file: the folder, such as img/pictures/' },
  require: flag,
  parent: { type: 'string', description: 'The name of the parameter it is grouped under' },
  rawType: { type: 'string', description: 'The type as an imported file wrote it' },
  onLabel: text,
  offLabel: text
}

const commandFields: McpObjectSchema<Changes<PluginCommand>>['properties'] = {
  name: { type: 'string', description: 'The name the code registers it by' },
  text: { type: 'string', description: 'The name RPG Maker MZ shows' },
  desc: text,
  args: listOf({ $ref: '#/$defs/parameter' })
}

const structFields: McpObjectSchema<Changes<PluginStruct>>['properties'] = {
  name: text,
  parameters: listOf({ $ref: '#/$defs/parameter' })
}

const metaChanges = objectOf<Partial<PluginMeta>>(
  {
    name: { type: 'string', description: 'The plugin name, which is also its file name' },
    version: text,
    author: text,
    description: text,
    help: text,
    url: text,
    target: text,
    dependencies: listOf(text),
    orderAfter: listOf(text),
    orderBefore: listOf(text),
    noteParams: listOf(
      objectOf<NoteParam>(
        { name: text, type: text, dir: text, data: text, require: flag },
        { name: true, type: true }
      )
    ),
    requiredAssets: listOf(text),
    localizations: {
      type: 'object',
      description: 'Texts by language code, such as ja',
      additionalProperties: objectOf<LocalizedContent>({ description: text, help: text }, {})
    }
  },
  {}
)

type OperationName = McpEditOperation['op']

/**
The fields of each operation beside `op`
*/
const OPERATION_FIELDS: {
  readonly [O in OperationName]: McpObjectSchema<Omit<Extract<McpEditOperation, { op: O }>, 'op'>>
} = {
  updateMeta: objectOf({ changes: { $ref: '#/$defs/metaChanges' } }, { changes: true }),
  addParameter: objectOf({ parameter: { $ref: '#/$defs/parameter' } }, { parameter: true }),
  updateParameter: objectOf(
    { parameterId: text, changes: { $ref: '#/$defs/parameterChanges' } },
    { parameterId: true, changes: true }
  ),
  removeParameter: objectOf({ parameterId: text }, { parameterId: true }),
  removeParameters: objectOf({ parameterIds: listOf(text) }, { parameterIds: true }),
  reorderParameters: objectOf(
    { fromIndex: count, toIndex: count },
    { fromIndex: true, toIndex: true }
  ),
  addCommand: objectOf({ command: { $ref: '#/$defs/command' } }, { command: true }),
  updateCommand: objectOf(
    { commandId: text, changes: { $ref: '#/$defs/commandChanges' } },
    { commandId: true, changes: true }
  ),
  removeCommand: objectOf({ commandId: text }, { commandId: true }),
  addCommandArg: objectOf(
    { commandId: text, arg: { $ref: '#/$defs/parameter' } },
    { commandId: true, arg: true }
  ),
  updateCommandArg: objectOf(
    { commandId: text, argId: text, changes: { $ref: '#/$defs/parameterChanges' } },
    { commandId: true, argId: true, changes: true }
  ),
  removeCommandArg: objectOf({ commandId: text, argId: text }, { commandId: true, argId: true }),
  addStruct: objectOf({ struct: { $ref: '#/$defs/struct' } }, { struct: true }),
  updateStruct: objectOf(
    { structId: text, changes: { $ref: '#/$defs/structChanges' } },
    { structId: true, changes: true }
  ),
  removeStruct: objectOf({ structId: text }, { structId: true }),
  addStructParam: objectOf(
    { structId: text, parameter: { $ref: '#/$defs/parameter' } },
    { structId: true, parameter: true }
  ),
  updateStructParam: objectOf(
    { structId: text, paramId: text, changes: { $ref: '#/$defs/parameterChanges' } },
    { structId: true, paramId: true, changes: true }
  ),
  removeStructParam: objectOf({ structId: text, paramId: text }, { structId: true, paramId: true }),
  setCustomCode: objectOf({ code: text }, { code: true }),
  insertTemplate: objectOf(
    {
      templateId: { type: 'string', description: 'A template id from list_templates' },
      values: { type: 'object', description: "The template's fields by their id" }
    },
    { templateId: true, values: true }
  )
}

/**
The shapes the tools' schemas share, each written once
*/
const SCHEMA_DEFS = {
  parameter: objectOf<Added<PluginParameter>>(
    { id: text, ...parameterFields },
    { name: true, text: true, desc: true, type: true, default: true }
  ),
  parameterChanges: objectOf<Changes<PluginParameter>>(parameterFields, {}),
  command: objectOf<Added<PluginCommand>>(
    { id: text, ...commandFields },
    { name: true, text: true, desc: true, args: true }
  ),
  commandChanges: objectOf<Changes<PluginCommand>>(commandFields, {}),
  struct: objectOf<Added<PluginStruct>>(
    { id: text, ...structFields },
    { name: true, parameters: true }
  ),
  structChanges: objectOf<Changes<PluginStruct>>(structFields, {}),
  metaChanges,
  operation: {
    oneOf: Object.entries<McpObjectSchema<unknown>>(OPERATION_FIELDS).map(([op, fields]) => ({
      ...fields,
      properties: { op: { const: op }, ...fields.properties },
      required: ['op', ...fields.required]
    }))
  }
} as const satisfies Record<string, McpSchema>

interface McpToolDescriptor<Args> {
  readonly description: string
  readonly inputSchema: McpObjectSchema<Args>
  readonly annotations: {
    readonly readOnlyHint: boolean
    readonly destructiveHint: boolean
    readonly openWorldHint: false
  }
}

const READS = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const
const EDITS = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const
const WRITES = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const

const IN_PAGES =
  'In pages: call again with nextOffset as offset until an answer has none. A change between two calls can repeat or miss an entry.'

/**
What `tools/list` publishes of each tool beside its name
*/
export const MCP_TOOL_DESCRIPTORS: {
  readonly [T in McpToolName]: McpToolDescriptor<McpToolArgs[T]>
} = {
  get_studio_state: {
    description:
      'The project that is open and every open plugin, with the tabId other tools take. tabsLeftOut is how many more are open than fit into the answer.',
    inputSchema: objectOf({}, {}),
    annotations: READS
  },
  get_project_data: {
    description: `The ids and names of one list of the open project, such as its switches or its actors. ${IN_PAGES}`,
    inputSchema: objectOf(
      { kind: { type: 'string', enum: Object.keys(PROJECT_DATA_KINDS) }, offset },
      { kind: true }
    ),
    annotations: READS
  },
  list_project_plugins: {
    description: `The plugin files in the open project's js/plugins folder. ${IN_PAGES}`,
    inputSchema: objectOf({ offset }, {}),
    annotations: READS
  },
  get_plugin: {
    description:
      'An open plugin: its header, the first of its parameters, commands and structs, and the size of its help and custom code. For the rest of a list ask for page with its nextOffset; for the lines of the help or the custom code ask for text, and go on from nextLine: all lines in a row are the whole text. An answer to page or text leaves the lists not asked for empty. An edit between two calls can repeat or miss an entry or a line.',
    inputSchema: objectOf(
      {
        tabId,
        page: objectOf<ListPage>(
          { list: { type: 'string', enum: ['parameters', 'commands', 'structs'] }, offset },
          { list: true, offset: true }
        ),
        text: objectOf<TextWindow>(
          {
            field: { type: 'string', enum: ['customCode', 'help'] },
            language: { type: 'string', description: 'For help: a language of localizations' },
            ...lineWindow
          },
          { field: true, fromLine: true, lineCount: true }
        )
      },
      { tabId: true }
    ),
    annotations: READS
  },
  list_templates: {
    description: 'The code templates edit_plugin can insert, with the fields each one takes.',
    inputSchema: objectOf({ offset }, {}),
    annotations: READS
  },
  generate_code: {
    description:
      'The plugin file a save would write: its size, its SHA-256 and the lines that window asks for; go on from nextLine, and start again if sha256 changed. needsConfirmation: save_plugin is refused until the user has saved this plugin in the studio. parseError: why RPG Maker MZ cannot run the file. engineResidual: syntax in it that the engine of RPG Maker MZ lacks.',
    inputSchema: objectOf(
      { tabId, window: objectOf<LineWindow>(lineWindow, { fromLine: true, lineCount: true }) },
      { tabId: true }
    ),
    annotations: READS
  },
  validate_plugin: {
    description:
      'The errors and warnings the studio finds in the header, parameters, commands and structs of an open plugin; errorsLeftOut and warningsLeftOut are how many more there are than fit into the answer. Whether its code can run is in the parseError of generate_code.',
    inputSchema: objectOf({ tabId }, { tabId: true }),
    annotations: READS
  },
  create_plugin: {
    description: 'Opens a new plugin in a background tab. Nothing is written until save_plugin.',
    inputSchema: {
      ...objectOf<McpToolArgs['create_plugin']>({ meta: { $ref: '#/$defs/metaChanges' } }, {}),
      $defs: { metaChanges }
    },
    annotations: EDITS
  },
  open_project_plugin: {
    description:
      "Opens a file of the open project's js/plugins folder in a background tab, or finds the tab that has it.",
    inputSchema: objectOf({ filename: nonEmptyText }, { filename: true }),
    annotations: EDITS
  },
  edit_plugin: {
    description:
      'Applies a list of operations to an open plugin as one step the user can undo: all of them, or none. Nothing is written until save_plugin.',
    inputSchema: {
      ...objectOf<McpToolArgs['edit_plugin']>(
        { tabId, operations: listOf({ $ref: '#/$defs/operation' }) },
        { tabId: true, operations: true }
      ),
      $defs: SCHEMA_DEFS
    },
    annotations: EDITS
  },
  save_plugin: {
    description:
      "Writes an open plugin into the open project's js/plugins folder. Refused when the file there is not the one the tab last read or saved.",
    inputSchema: objectOf({ tabId }, { tabId: true }),
    annotations: WRITES
  }
}
