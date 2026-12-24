// The schemas the MCP server publishes for a parameter, a command and a struct name exactly the
// fields the studio keeps of one: a field missing on either side would be lost without a word.
import { describe, expect, it } from 'vitest'
import { MCP_TOOL_DESCRIPTORS, MCP_TOOLS, type McpSchema } from '../../src/shared/mcp-tools'
import {
  ALL_PARAM_TYPES,
  type PluginCommand,
  type PluginParameter,
  type PluginStruct
} from '../../src/shared/types/plugin'
import { checkSavedParameter } from '../../src/renderer/src/lib/param-io'
import { checkCommand, checkStruct } from '../../src/renderer/src/stores/plugin-store'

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

    const operations = definitions['operation']?.oneOf ?? []
    const names = operations.map(({ properties }) => properties?.['op']?.const)

    expect(operations.filter(({ required }) => required?.includes('op') !== true)).toStrictEqual([])
    expect(new Set(names).size).toBe(20)
  })
})
