// The contract of the MCP endpoint, stated once: its address, the protocol versions it speaks, its
// limits, and every tool with its arguments, the JSON Schema published for them and its answer. An
// object schema is built against the type it describes, so a schema that names a field the type
// lacks, misses one, or gets the required fields wrong fails the typecheck.
import {
  ALL_PARAM_TYPES,
  type LocalizedContent,
  type NoteParam,
  type OptionalKey,
  type PluginCommand,
  type PluginMeta,
  type PluginParameter,
  type PluginStruct,
  type SelectOption
} from './types/plugin'
import type { MZProject } from './types/mz'
import type { TemplateField } from './types/template'
import { NOT_SAVED_KINDS } from './save-refusal'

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
The program that a client starts to reach the server over stdio; Windows only
*/
export const MCP_RELAY_FILE = 'mz-plugin-studio-mcp-relay.exe'

/**
The app's user data folder by name, where the relay looks unless it is told another folder
*/
export const MCP_RELAY_DATA_FOLDER = 'mz-plugin-studio'

/**
Largest request body the server reads: room for the custom code of a very large plugin
*/
export const MCP_MAX_REQUEST_BYTES = 1_048_576

/**
Most bytes a tool's value may take as JSON in UTF-8. Clients cut an answer or put it aside for their
model from about 48,000 bytes or 50,000 characters on; a Japanese character takes three bytes.
*/
export const MCP_MAX_VALUE_BYTES = 45_000

/**
Most bytes the window's answer to a call may take as JSON: one value and what is around it
*/
export const MCP_MAX_RESULT_BYTES = MCP_MAX_VALUE_BYTES + 2048

/**
Most calls that wait while another one runs: a client may send a whole batch of them at once
*/
export const MCP_QUEUE_CAP = 32

/**
How long a call may run, and how long one waits for its turn
*/
export const MCP_CALL_TIMEOUT_MS = 30_000

/**
Most lines of a text one call may ask for
*/
const MAX_WINDOW_LINES = 2000

/**
Most operations one edit may have. They run in one go, and the window stands still meanwhile.
*/
const MAX_OPERATIONS = 500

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
export type TransportRefusalKind =
  'not-ready' | 'busy' | 'cancelled' | 'timeout' | 'server-off' | 'invalid-arguments'

/**
Why the window did not do what a call asked for. `failed` is an error of the studio or the disk; every
other kind says what about the call, or the state it met, is in the way.
*/
export const RENDERER_REFUSAL_KINDS = [
  'failed',
  'invalid-arguments',
  'too-large',
  'read-only',
  'no-project',
  'not-found',
  'no-such-tab',
  'unknown-template',
  'invalid-template-values',
  'no-plugin-name',
  ...NOT_SAVED_KINDS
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
A command or struct as a client sends it: its arguments or fields may leave out their ids too
*/
type SentCommand = Omit<Added<PluginCommand>, 'args'> & { args: Added<PluginParameter>[] }
type SentStruct = Omit<Added<PluginStruct>, 'parameters'> & { parameters: Added<PluginParameter>[] }

/**
The fields to change of an item, which keeps its id
*/
type Changes<T extends { id: string }> = Partial<Omit<T, 'id'>>

/**
Changes that can also take a field away, as leaving it out of them keeps it
*/
type Clearable<T, C> = C & { clear?: OptionalKey<T>[] }

export type ParameterChanges = Clearable<PluginParameter, Changes<PluginParameter>>
type MetaChanges = Clearable<PluginMeta, Partial<PluginMeta>>

/**
The arguments of each step of an edit
*/
interface McpEditArguments {
  updateMeta: { changes: MetaChanges }
  addParameter: { parameter: Added<PluginParameter> }
  updateParameter: { parameterId: string; changes: ParameterChanges }
  removeParameter: { parameterId: string }
  removeParameters: { parameterIds: string[] }
  reorderParameters: { fromIndex: number; toIndex: number }
  addCommand: { command: SentCommand }
  updateCommand: { commandId: string; changes: Partial<Omit<SentCommand, 'id'>> }
  removeCommand: { commandId: string }
  addCommandArg: { commandId: string; arg: Added<PluginParameter> }
  updateCommandArg: { commandId: string; argId: string; changes: ParameterChanges }
  removeCommandArg: { commandId: string; argId: string }
  addStruct: { struct: SentStruct }
  updateStruct: { structId: string; changes: Partial<Omit<SentStruct, 'id'>> }
  removeStruct: { structId: string }
  addStructParam: { structId: string; parameter: Added<PluginParameter> }
  updateStructParam: { structId: string; paramId: string; changes: ParameterChanges }
  removeStructParam: { structId: string; paramId: string }
  setCustomCode: { code: string }
  replaceCode: { oldText: string; newText: string }
  insertTemplate: { templateId: string; values: Record<string, unknown> }
}

export type McpEditName = keyof McpEditArguments

/**
One step of an edit, named after what the editor does
*/
export type McpEditOperation<K extends McpEditName = McpEditName> = {
  [P in K]: { op: P } & McpEditArguments[P]
}[K]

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
  get_project_data: { kind: ProjectDataKind; search?: string; offset?: number }
  list_project_plugins: { offset?: number }
  get_plugin: { tabId: string; page?: ListPage; text?: TextWindow }
  list_templates: { templateId?: string; offset?: number }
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
An open plugin in the list of them; `file` is the one it was last read from or saved to
*/
export interface McpTab {
  tabId: string
  name: string
  dirty: boolean
  file?: string
  rawMode: boolean
  active: boolean
}

/**
What a client needs of a code template to choose it
*/
interface McpTemplateSummary {
  id: string
  name: string
  category: string
  description: string
}

/**
What it needs to insert one
*/
interface McpTemplate extends McpTemplateSummary {
  fields: readonly TemplateField[]
}

/**
What every tool answers when it did what a call asked for. The descriptions name each field. Main
takes any object as a value, and TypeScript lets an object type pass for one, but no interface.
*/
export interface McpToolValues {
  get_studio_state: {
    project?: { name: string; path: string }
    tabs: McpTab[]
    tabsLeftOut?: number
  }
  get_project_data: {
    kind: ProjectDataKind
    entries: McpPage<{ id: number; name: string }>
    searched?: number
  }
  list_project_plugins: { files: McpPage<string> }
  get_plugin: { plugin: McpPlugin; text?: McpLineWindow }
  list_templates: { templates: McpPage<McpTemplateSummary> } | { template: McpTemplate }
  generate_code: {
    length: number
    lineCount: number
    sha256: string
    needsConfirmation: boolean
    parseError?: string
    engineResidual?: readonly string[]
    window?: McpLineWindow
  }
  validate_plugin: {
    errors: string[]
    errorsLeftOut?: number
    warnings: string[]
    warningsLeftOut?: number
  }
  create_plugin: { tabId: string }
  open_project_plugin: { tabId: string; alreadyOpen: boolean }
  edit_plugin: { applied: number; createdIds: string[]; createdIdsLeftOut?: number }
  save_plugin: {
    file: string
    syntaxWarning?: { message: string; line?: number }
    parseError?: string
    engineResidual?: readonly string[]
    dirtyAfter: boolean
  }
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
  readonly maxItems?: number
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
const newId: McpSchema = {
  ...nonEmptyText,
  description:
    'Leave it out for a new id, or give one that a later operation of the same list can name'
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
  default: {
    description: 'For type array or struct: its value as JSON text',
    oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }]
  },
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

const metaFields: McpObjectSchema<Partial<PluginMeta>>['properties'] = {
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
}

/**
The schema of `clear`: the names of the fields that can be missing
*/
const clearOf = <T>(fields: Readonly<Record<OptionalKey<T>, true>>): McpSchema => ({
  ...listOf({ type: 'string', enum: Object.keys(fields) }),
  description: 'Fields to take away; one named here cannot be in the changes too'
})

/**
The fields of each operation beside `op`
*/
const OPERATION_FIELDS: {
  readonly [O in McpEditName]: McpObjectSchema<McpEditArguments[O]>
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
  replaceCode: objectOf({ oldText: nonEmptyText, newText: text }, { oldText: true, newText: true }),
  insertTemplate: objectOf(
    {
      templateId: { type: 'string', description: 'The id of a template in list_templates' },
      values: {
        type: 'object',
        description:
          "Values for the template's fields, by the id of the field: list_templates with this templateId gives them. One left out gets its default; pluginName gets the name of the plugin."
      }
    },
    { templateId: true, values: true }
  )
}

/**
Where the custom code of a plugin runs, which its text alone does not show
*/
const CODE_PLACE =
  "Custom code runs inside the plugin's own function, after const PLUGIN_NAME and, if the plugin has parameters, const params and a constant for each (const moveSpeed for move-speed) but dividers, whose name has --- or ===. Do not declare these again, and add no header."

/**
What a client could not tell from an operation's name and fields
*/
const OPERATION_NOTES: Readonly<Record<string, string>> = {
  updateParameter:
    "With raw mode off, a new name also renames the parameter's constant, but not where the custom code uses it.",
  updateCommand:
    'With raw mode off, a new name also replaces the old one where the custom code registers the command in the form the studio writes.',
  addCommand:
    "Adds the command to the header only. Its code goes into the custom code: PluginManager.registerCommand(PLUGIN_NAME, 'name', args => { ... })",
  updateCommandArg: 'A new name does not change where the custom code reads the argument.',
  setCustomCode: `Replaces all of the custom code. ${CODE_PLACE}`,
  replaceCode:
    'Replaces one piece of the custom code: oldText, which the code must have exactly once, with newText. Take oldText from get_plugin, with its indentation; generate_code indents the code further. Line ends need not match.',
  insertTemplate:
    'Adds the code of a template below the custom code. When that code registers a plugin command, the command is added to the header too, with its id in createdIds, unless the plugin has one of that name.'
} satisfies Partial<Record<McpEditName, string>>

/**
The shapes the tools' schemas share, each written once
*/
const SCHEMA_DEFS = {
  parameter: objectOf<Added<PluginParameter>>(
    { id: newId, ...parameterFields },
    { name: true, text: true, desc: true, type: true, default: true }
  ),
  parameterChanges: objectOf<ParameterChanges>(
    {
      ...parameterFields,
      clear: clearOf<PluginParameter>({
        min: true,
        max: true,
        decimals: true,
        options: true,
        structType: true,
        arrayType: true,
        dir: true,
        require: true,
        parent: true,
        rawType: true,
        onLabel: true,
        offLabel: true
      })
    },
    {}
  ),
  command: objectOf<Added<PluginCommand>>(
    { id: newId, ...commandFields },
    { name: true, text: true, desc: true, args: true }
  ),
  commandChanges: objectOf<Changes<PluginCommand>>(commandFields, {}),
  struct: objectOf<Added<PluginStruct>>(
    { id: newId, ...structFields },
    { name: true, parameters: true }
  ),
  structChanges: objectOf<Changes<PluginStruct>>(structFields, {}),
  metaChanges: objectOf<MetaChanges>(
    {
      ...metaFields,
      clear: clearOf<PluginMeta>({
        orderAfter: true,
        orderBefore: true,
        noteParams: true,
        requiredAssets: true,
        localizations: true
      })
    },
    {}
  )
} as const satisfies Record<string, McpSchema>

/**
One operation of an edit. Each form is written where it is used: a client that shortens a long
schema drops the shared definitions first, and the names of the operations with them.
*/
const OPERATION: McpSchema = {
  oneOf: Object.entries<McpObjectSchema<unknown>>(OPERATION_FIELDS).map(([op, fields]) => ({
    ...(Object.hasOwn(OPERATION_NOTES, op) && { description: OPERATION_NOTES[op] }),
    ...fields,
    properties: { op: { const: op }, ...fields.properties },
    required: ['op', ...fields.required]
  }))
}

/**
Every operation with its fields, for a client that shows its model no more than the description
*/
const OPERATION_LIST = Object.entries<McpObjectSchema<unknown>>(OPERATION_FIELDS)
  .map(([op, { properties }]) => `${op} (${Object.keys(properties).join(', ')})`)
  .join(', ')

/**
What a client is told when it connects. Some show their model only this and the names of the tools
until it looks for one, so it says what the server is for and in which order the tools are used.
*/
export const MCP_INSTRUCTIONS = `Edits JavaScript plugins for RPG Maker MZ in MZ Plugin Studio, a desktop app. Use it for the plugins of the project open there instead of editing their files: the user can undo each edit, and a save is refused if the file changed meanwhile.

Order of work: get_studio_state; open_project_plugin or create_plugin; get_plugin; edit_plugin; generate_code to check the file a save would write; save_plugin. Only save_plugin writes a file.

${CODE_PLACE}

An imported plugin opens in raw mode: its code cannot be edited until the user turns that off. edit_plugin says more.`

interface McpToolDescriptor<Args> {
  /**
  What a client shows a person in place of the name
  */
  readonly title: string
  readonly description: string
  readonly inputSchema: McpObjectSchema<Args>
  readonly annotations: {
    readonly readOnlyHint: boolean
    readonly destructiveHint: boolean
    readonly openWorldHint: false
  }
}

/**
What a tool does at most. A client may run one that is not destructive without asking its user, so
only a tool that adds is that: an edit the user can undo still takes away what was there.
*/
const READS = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const
const ADDS = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const
const REPLACES = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const

/**
What raw mode means for a client, for each tool that gives it a plugin in raw mode or edits one
*/
const RAW_MODE =
  'In raw mode an imported plugin keeps its code and its translated texts as the file has them. Its header, parameters, commands and structs can be edited if the file has a main annotation block; its code only after the user has turned raw mode off. A new name of a parameter, a command or an argument does not reach the code, so one the code uses must keep its name until then.'

const NEXT_PAGE =
  'In pages: items has the part of the list from offset on, and total is how long the list is. Call again with nextOffset as offset until an answer has none.'
const IN_PAGES = `${NEXT_PAGE} A change between two calls can repeat or miss an entry.`

/**
What `tools/list` publishes of each tool beside its name
*/
export const MCP_TOOL_DESCRIPTORS: {
  readonly [T in McpToolName]: McpToolDescriptor<McpToolArgs[T]>
} = {
  get_studio_state: {
    title: 'Get the studio state',
    description: `The project that is open, if one is, by name and path, and every open plugin in tabs: tabId is what other tools take, and file where it was last read from or saved to. dirty: it has changes that are not saved. active: the user has it in view. rawMode: it is in raw mode. tabsLeftOut is how many more are open than fit into the answer. ${RAW_MODE}`,
    inputSchema: objectOf({}, {}),
    annotations: READS
  },
  get_project_data: {
    title: 'Read project data',
    description: `One list of the open project, such as its switches or its actors: kind says which, and entries has the id and the name of each. With search only those whose name contains that text, in upper or lower case: total then counts these, so 0 means that no name has it, and searched is how many entries were looked through. ${IN_PAGES} Keep search the same from page to page.`,
    inputSchema: objectOf(
      {
        kind: { type: 'string', enum: Object.keys(PROJECT_DATA_KINDS) },
        search: {
          type: 'string',
          description: 'A part of the name to look for, in upper or lower case; no pattern'
        },
        offset
      },
      { kind: true }
    ),
    annotations: READS
  },
  list_project_plugins: {
    title: 'List project plugins',
    description: `The names of the plugin files in the open project's js/plugins folder, in files. ${IN_PAGES}`,
    inputSchema: objectOf({ offset }, {}),
    annotations: READS
  },
  get_plugin: {
    title: 'Read a plugin',
    description:
      'An open plugin, in plugin: its id, its header in meta, the first of its parameters, commands and structs, and the size of its help and its customCode, as length in characters and lineCount. rawSourceLength: the characters in the file it was imported from, which raw mode keeps. Of a list, items has the part from offset on, and total is how long it is; for the rest ask for page with its nextOffset. For the lines of the help or the custom code ask for text, which has them from fromLine on, and go on from nextLine: all lines in a row are the whole text. The custom code of an imported plugin can be only a part of its code, as when the studio wrote the file, since a save writes the rest again, or when an earlier version of the studio opened it; else it is all of it, and reads the parameters itself, so change a parameter there too. generate_code has the whole file while raw mode is on. An answer to page or text leaves the lists not asked for empty. An edit between two calls can repeat or miss an entry or a line.',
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
    title: 'List code templates',
    description: `The code templates edit_plugin inserts with insertTemplate. Without templateId: all of them to choose from, in templates, with the id, name, category and description of each. ${NEXT_PAGE} With templateId: that one, in template, and in its fields what it takes. A field has an id, a label and a type, and maybe help, a placeholder, a group and a default, which counts when you give no value. A required field must have a value, one with options takes only the value of an option, and one with dependsOn counts only while that other field has the value named.`,
    inputSchema: objectOf(
      {
        templateId: {
          type: 'string',
          description: 'The template to read with its fields; leave it out for the list of all'
        },
        offset
      },
      {}
    ),
    annotations: READS
  },
  generate_code: {
    title: 'Preview the plugin file',
    description:
      'The plugin file a save would write: its size, as length in characters and lineCount, its SHA-256 in sha256, and in window the text of the lines asked for, from fromLine on; go on from nextLine, and start again if sha256 changed. needsConfirmation: save_plugin is refused until the user has saved this plugin in the studio. parseError: why RPG Maker MZ cannot run the file. engineResidual: syntax in it that the engine of RPG Maker MZ lacks.',
    inputSchema: objectOf(
      { tabId, window: objectOf<LineWindow>(lineWindow, { fromLine: true, lineCount: true }) },
      { tabId: true }
    ),
    annotations: READS
  },
  validate_plugin: {
    title: 'Validate a plugin',
    description:
      'The errors and warnings the studio finds in the header, parameters, commands and structs of an open plugin; errorsLeftOut and warningsLeftOut are how many more there are than fit into the answer. Whether its code can run is in the parseError of generate_code.',
    inputSchema: objectOf({ tabId }, { tabId: true }),
    annotations: READS
  },
  create_plugin: {
    title: 'Create a plugin',
    description:
      'Opens a new plugin in a background tab, and gives its tabId. Nothing is written until save_plugin.',
    inputSchema: {
      ...objectOf<McpToolArgs['create_plugin']>({ meta: { $ref: '#/$defs/metaChanges' } }, {}),
      $defs: { metaChanges: objectOf<Partial<PluginMeta>>(metaFields, {}) }
    },
    annotations: ADDS
  },
  open_project_plugin: {
    title: 'Open a project plugin',
    description: `Opens a file of the open project's js/plugins folder in a background tab, or finds the tab that has it, and gives the tabId. alreadyOpen: there was such a tab. It opens in raw mode. ${RAW_MODE}`,
    inputSchema: objectOf({ filename: nonEmptyText }, { filename: true }),
    annotations: ADDS
  },
  edit_plugin: {
    title: 'Edit a plugin',
    description: `Applies a list of at most ${String(MAX_OPERATIONS)} operations to an open plugin, in their order, as one step the user can undo: all of them, or none. applied is the number of operations made. createdIds has the id of each item added, in the order of the list; createdIdsLeftOut is how many more there are than fit into the answer. Nothing is written until save_plugin. Each operation is an object with its name in op and these fields beside it: ${OPERATION_LIST}. To change a part of the custom code use replaceCode, which needs only that part; setCustomCode is for a whole new text. A parameter, a command or a struct has the fields get_plugin shows of one, and changes only those to change. ${RAW_MODE}`,
    inputSchema: {
      ...objectOf<McpToolArgs['edit_plugin']>(
        {
          tabId,
          operations: { ...listOf(OPERATION), maxItems: MAX_OPERATIONS }
        },
        { tabId: true, operations: true }
      ),
      $defs: SCHEMA_DEFS
    },
    annotations: REPLACES
  },
  save_plugin: {
    title: 'Save a plugin',
    description:
      "Writes an open plugin into the open project's js/plugins folder, the user's unsaved changes to it included. Refused when the file there is not as the tab last read or saved it, and when the user has to agree first. file is the path of the file it wrote. syntaxWarning: why that file does not compile, in message, and at which line if that is known. parseError and engineResidual: as in generate_code. dirtyAfter: the user changed the plugin during the save, and those changes are not in the file.",
    inputSchema: objectOf({ tabId }, { tabId: true }),
    annotations: REPLACES
  }
}
