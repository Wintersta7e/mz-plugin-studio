// The schemas the MCP server publishes for a parameter, a command and a struct name exactly the
// fields the studio keeps of one: a field missing on either side would be lost without a word. And
// the description of each tool names every field of its answer, as no schema tells a client those.
import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  MCP_TOOL_DESCRIPTORS,
  MCP_TOOLS,
  type McpEditName,
  type McpPlugin,
  type McpSchema,
  type McpToolName,
  type McpToolValues
} from '../../src/shared/mcp-tools'
import {
  ALL_PARAM_TYPES,
  type OptionalKey,
  type PluginCommand,
  type PluginMeta,
  type PluginParameter,
  type PluginStruct
} from '../../src/shared/types/plugin'
import { checkSavedParameter } from '../../src/renderer/src/lib/param-io'
import type { PluginEditOperation } from '../../src/renderer/src/stores/plugin-edits'
import { checkCommand, checkStruct } from '../../src/renderer/src/stores/plugin-store'
import { shrunkSchema } from '../helpers/shrunk-schema'

const PARAMETER: Required<PluginParameter> = {
  id: 'p1',
  name: 'speed',
  text: 'Speed',
  desc: 'How fast',
  type: 'number',
  default: 1,
  min: 0,
  max: 9,
  decimals: 1,
  options: [{ value: 'a', text: 'A' }],
  structType: 'Pace',
  arrayType: 'string',
  dir: 'img/pictures/',
  require: true,
  parent: 'motion',
  rawType: 'number',
  onLabel: 'Yes',
  offLabel: 'No'
}
const COMMAND: Required<PluginCommand> = {
  id: 'c1',
  name: 'run',
  text: 'Run',
  desc: 'Runs',
  args: [PARAMETER]
}
const STRUCT: Required<PluginStruct> = { id: 's1', name: 'Pace', parameters: [PARAMETER] }

const definitions = MCP_TOOL_DESCRIPTORS.edit_plugin.inputSchema.$defs ?? {}
/**
The form each operation of an edit has
*/
const operations =
  MCP_TOOL_DESCRIPTORS.edit_plugin.inputSchema.properties.operations.items?.oneOf ?? []
const operationName = ({ properties }: McpSchema): string => properties?.['op']?.const ?? ''
const fieldsOf = (schema: McpSchema | undefined): string[] =>
  Object.keys(schema?.properties ?? {}).toSorted((a, b) => a.localeCompare(b))

/**
Every schema inside `schema`, itself included
*/
function schemasIn(schema: McpSchema): McpSchema[] {
  const { properties = {}, items, additionalProperties, oneOf = [], $defs = {} } = schema
  const inner = [...Object.values(properties), ...oneOf, ...Object.values($defs)]
  if (items !== undefined) inner.push(items)
  if (typeof additionalProperties === 'object') inner.push(additionalProperties)
  return [schema, ...inner.flatMap((part) => schemasIn(part))]
}

const clearable = (schema: McpSchema | undefined): readonly string[] | undefined =>
  schema?.properties?.['clear']?.items?.enum

describe('schemas of the MCP tools', () => {
  it.each([
    ['parameter', PARAMETER, checkSavedParameter],
    ['command', COMMAND, checkCommand],
    ['struct', STRUCT, checkStruct]
  ])('names every field the studio keeps of a %s, and no other', (name, value, check) => {
    expect.assertions(4)

    const dropped: unknown[] = []
    const kept = check(value, (field) => {
      dropped.push(field)
    })
    const published = fieldsOf(definitions[name])
    process.stdout.write(`${name}: fields compared ${String(published.length)}\n`)

    expect(published.length).toBeGreaterThan(0)
    expect(dropped).toStrictEqual([])
    expect(kept).toStrictEqual(value)
    expect(Object.keys(kept ?? {}).toSorted((a, b) => a.localeCompare(b))).toStrictEqual(published)
  })

  it('lets an edit clear the fields that can be missing, and create_plugin none', () => {
    expect.assertions(4)

    const created = MCP_TOOL_DESCRIPTORS.create_plugin.inputSchema.$defs?.['metaChanges']
    // A command and a struct have no field to clear
    const typeChecks = [
      expectTypeOf<OptionalKey<PluginCommand>>().toBeNever(),
      expectTypeOf<OptionalKey<PluginStruct>>().toBeNever(),
      expectTypeOf<OptionalKey<PluginMeta>>().not.toBeNever()
    ]
    const required = new Set(definitions['parameter']?.required)

    expect(clearable(definitions['parameterChanges'])).toStrictEqual(
      Object.keys(PARAMETER).filter((field) => field !== 'id' && !required.has(field))
    )
    expect(clearable(definitions['metaChanges'])).toContain('localizations')
    expect(clearable(created)).toBeUndefined()
    expect(typeChecks).toHaveLength(3)
  })

  it('has an operation for every edit of the editor', () => {
    const isSame =
      expectTypeOf<
        Exclude<PluginEditOperation['op'], 'updateCommandAndCode'>
      >().toEqualTypeOf<McpEditName>()

    expect(isSame).toBe(true)
  })

  it('publishes the parameter types the studio knows', () => {
    expect(definitions['parameter']?.properties?.['type']?.enum).toStrictEqual([...ALL_PARAM_TYPES])
  })

  it('resolves every reference inside the schema that makes it', () => {
    const missing = MCP_TOOLS.flatMap((tool) => {
      const { inputSchema } = MCP_TOOL_DESCRIPTORS[tool]
      const own = new Set(Object.keys(inputSchema.$defs ?? {}).map((name) => `#/$defs/${name}`))
      return schemasIn(inputSchema)
        .map(({ $ref }) => $ref)
        .filter(($ref) => $ref !== undefined && !own.has($ref))
    })

    expect(missing).toStrictEqual([])
  })

  it('requires each operation to name itself, and no two share a name', () => {
    expect.assertions(2)

    const names = operations.map((operation) => operationName(operation))

    expect(operations.filter(({ required }) => required?.includes('op') !== true)).toStrictEqual([])
    expect(new Set(names).size).toBe(21)
  })
})

describe('schemas of the MCP tools, in a client that shortens them', () => {
  it('still name every operation of an edit', () => {
    expect.assertions(4)

    const { text, passes } = shrunkSchema(MCP_TOOL_DESCRIPTORS.edit_plugin.inputSchema)
    const lost = operations
      .map((operation) => operationName(operation))
      .filter((name) => !text.includes(`"enum":["${name}"]`))
    process.stdout.write(`edit_plugin shortened to ${String(text.length)} characters\n`)

    // Were it short enough as it is, this would show nothing
    expect(passes).toBeGreaterThan(0)
    expect(operations.length).toBeGreaterThan(0)
    expect(lost).toStrictEqual([])
    expect(text).toContain('"parameterId"')
  })

  it.each(MCP_TOOLS.filter((tool) => tool !== 'edit_plugin'))('leave %s as it is', (tool) => {
    expect(shrunkSchema(MCP_TOOL_DESCRIPTORS[tool].inputSchema).passes).toBe(0)
  })

  it('are not all that says what an edit can do: the description lists it too', () => {
    expect.assertions(2)

    const { description } = MCP_TOOL_DESCRIPTORS.edit_plugin
    const listed = operations.map((operation) => {
      const fields = Object.keys(operation.properties ?? {}).filter((field) => field !== 'op')
      return `${operationName(operation)} (${fields.join(', ')})`
    })

    expect(listed.length).toBeGreaterThan(0)
    expect(listed.filter((entry) => !description.includes(entry))).toStrictEqual([])
  })
})

/**
What a plugin is made of: edit_plugin publishes the fields of these
*/
type PluginPart = PluginParameter | PluginCommand | PluginStruct | McpPlugin['meta']

/**
The names of the fields of an answer, and of what is inside it
*/
type FieldIn<T> = T extends readonly (infer Entry)[]
  ? FieldIn<Entry>
  : T extends PluginPart
    ? never
    : T extends object
      ? { [K in keyof T & string]-?: K | FieldIn<T[K]> }[keyof T & string]
      : never

const PAGE = { total: true, offset: true, nextOffset: true, items: true } as const
const LINES = { fromLine: true, lineCount: true, text: true, nextLine: true } as const

const ANSWER_FIELDS: {
  readonly [T in McpToolName]: Readonly<Record<FieldIn<McpToolValues[T]>, true>>
} = {
  get_studio_state: {
    project: true,
    name: true,
    path: true,
    tabs: true,
    tabId: true,
    dirty: true,
    file: true,
    rawMode: true,
    active: true,
    tabsLeftOut: true
  },
  get_project_data: {
    kind: true,
    entries: true,
    id: true,
    name: true,
    searched: true,
    ...PAGE
  },
  list_project_plugins: { files: true, ...PAGE },
  get_plugin: {
    plugin: true,
    id: true,
    meta: true,
    customCode: true,
    length: true,
    rawSourceLength: true,
    parameters: true,
    commands: true,
    structs: true,
    ...PAGE,
    ...LINES
  },
  list_templates: {
    templates: true,
    template: true,
    id: true,
    name: true,
    category: true,
    description: true,
    fields: true,
    label: true,
    type: true,
    options: true,
    value: true,
    group: true,
    default: true,
    dependsOn: true,
    field: true,
    required: true,
    placeholder: true,
    help: true,
    ...PAGE
  },
  generate_code: {
    length: true,
    sha256: true,
    needsConfirmation: true,
    parseError: true,
    engineResidual: true,
    window: true,
    ...LINES
  },
  validate_plugin: { errors: true, errorsLeftOut: true, warnings: true, warningsLeftOut: true },
  create_plugin: { tabId: true },
  open_project_plugin: { tabId: true, alreadyOpen: true },
  edit_plugin: { applied: true, createdIds: true, createdIdsLeftOut: true },
  save_plugin: {
    file: true,
    syntaxWarning: true,
    message: true,
    line: true,
    parseError: true,
    engineResidual: true,
    dirtyAfter: true
  }
}

describe('what the MCP tools say of their answers', () => {
  it.each(MCP_TOOLS)('is the name of every field: %s', (tool) => {
    expect.assertions(2)

    const said = new Set(MCP_TOOL_DESCRIPTORS[tool].description.split(/\W+/))
    const fields = Object.keys(ANSWER_FIELDS[tool])
    process.stdout.write(`${tool}: fields looked for ${String(fields.length)}\n`)

    expect(fields.length).toBeGreaterThan(0)
    expect(fields.filter((field) => !said.has(field))).toStrictEqual([])
  })
})
