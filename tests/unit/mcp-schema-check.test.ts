// The check of a tool call's arguments against the schema published for the tool: each keyword of
// JSON Schema the schemas use, then every tool's own schema with good and bad arguments.
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { assertSubset, checkSchema } from '../../src/main/mcp/schema-check'
import { MCP_TOOL_DESCRIPTORS, MCP_TOOLS, type McpSchema } from '../../src/shared/mcp-tools'
import { SAMPLE_ARGUMENTS } from '../helpers/mcp-samples'

const covered = { cases: 0 }

/**
A keyword, a schema that uses it, a value it lets through, one it refuses, and what it says of it
*/
const KEYWORDS: [string, McpSchema, unknown, unknown, string][] = [
  ['type object', { type: 'object' }, {}, [], 'arguments must be an object'],
  ['type array', { type: 'array' }, [], {}, 'arguments must be an array'],
  ['type string', { type: 'string' }, '', 1, 'arguments must be a string'],
  ['type number', { type: 'number' }, 0.5, '1', 'arguments must be a number'],
  ['type number, finite', { type: 'number' }, -1, Infinity, 'arguments must be a number'],
  ['type integer', { type: 'integer' }, 2, 2.5, 'arguments must be an integer'],
  ['type boolean', { type: 'boolean' }, false, 0, 'arguments must be a boolean'],
  [
    'properties',
    { properties: { a: { type: 'string' } } },
    { a: 'x', b: 1 },
    { a: 1 },
    '/a must be a string'
  ],
  ['required', { required: ['a'] }, { a: undefined }, {}, '/a is required'],
  [
    'required, of a name every object has',
    { required: ['constructor'] },
    { constructor: 1 },
    {},
    '/constructor is required'
  ],
  [
    'additionalProperties false',
    { properties: { a: {} }, additionalProperties: false },
    { a: 1 },
    { a: 1, b: 1 },
    '/b is not a field here'
  ],
  [
    'additionalProperties false, for a name every object has',
    { properties: {}, additionalProperties: false },
    {},
    JSON.parse('{"__proto__":1}'),
    '/__proto__ is not a field here'
  ],
  [
    'additionalProperties with a schema',
    { additionalProperties: { type: 'string' } },
    { ja: 'x' },
    { ja: 1 },
    '/ja must be a string'
  ],
  ['items', { items: { type: 'string' } }, ['a'], ['a', 1], '/1 must be a string'],
  ['maxItems', { maxItems: 2 }, [1, 2], [1, 2, 3], 'arguments must have at most 2 items'],
  ['enum', { enum: ['a', 'b'] }, 'b', 'c', 'arguments must be one of a, b'],
  ['const', { const: 'a' }, 'a', 'b', 'arguments must be a'],
  ['minimum', { minimum: 1 }, 1, 0, 'arguments must be at least 1'],
  ['maximum', { maximum: 9 }, 9, 10, 'arguments must be at most 9'],
  ['minLength', { minLength: 1 }, 'a', '', 'arguments must be at least 1 characters long'],
  [
    'oneOf',
    { oneOf: [{ type: 'string' }, { type: 'number' }] },
    1,
    true,
    'arguments must be a string or a number'
  ],
  [
    'oneOf, told apart by nothing a client can be told',
    { oneOf: [{ required: ['a'] }, { required: ['b'] }] },
    { a: 1 },
    {},
    'arguments has none of the forms it may take'
  ],
  [
    'oneOf, more than one',
    { oneOf: [{ type: 'number' }, { type: 'integer' }] },
    1.5,
    1,
    'arguments has more than one of the forms it may take'
  ],
  [
    'oneOf, the form a const names',
    {
      oneOf: ['x', 'y'].map((op) => ({
        properties: { op: { const: op }, [op]: { type: 'string' } },
        required: ['op', op]
      }))
    },
    { op: 'y', y: 'a' },
    { op: 'y', y: 1 },
    '/y must be a string'
  ],
  [
    '$ref',
    { items: { $ref: '#/$defs/name' }, $defs: { name: { type: 'string' } } },
    ['a'],
    [1],
    '/0 must be a string'
  ],
  [
    'a field whose name a pointer has to escape',
    { additionalProperties: false },
    {},
    { 'a/b~c': 1 },
    '/a~1b~0c is not a field here'
  ],
  [
    'a field with a very long name',
    { additionalProperties: false },
    {},
    { ['x'.repeat(5000)]: 1 },
    `/${'x'.repeat(100)} is not a field here`
  ]
]

/**
Keywords about what is inside a value, each with a schema that has it
*/
const STRUCTURE = {
  properties: { properties: { b: { type: 'string' } } },
  required: { required: ['b'] },
  additionalProperties: { additionalProperties: false },
  items: { items: { type: 'string' } }
} as const satisfies Partial<Record<keyof McpSchema, McpSchema>>

const edits = (operation: object): object => ({ tabId: 't', operations: [operation] })
const wrongType = (value: unknown): unknown => (typeof value === 'string' ? 7 : 'x')

describe('check of a piece of code to replace', () => {
  it.each([
    [
      'refuses to look for no text at all',
      '',
      '/operations/0/oldText must be at least 1 characters long'
    ],
    ['takes no text as the new one', 'a', undefined]
  ])('%s', (_, oldText, problem) => {
    const { inputSchema } = MCP_TOOL_DESCRIPTORS.edit_plugin

    expect(checkSchema(inputSchema, edits({ op: 'replaceCode', oldText, newText: '' }))).toBe(
      problem
    )
  })
})

describe('check of a value against a schema', () => {
  afterAll(() => {
    process.stdout.write(`schema cases ${String(covered.cases)}\n`)
  })

  it.each(KEYWORDS)('reads %s', (_name, schema, good, bad, problem) => {
    expect.assertions(3)

    covered.cases += 1

    expect(() => {
      assertSubset(schema)
    }).not.toThrow()
    expect(checkSchema(schema, good)).toBeUndefined()
    expect(checkSchema(schema, bad)).toBe(problem)
  })

  it('refuses a schema it could not check, wherever the part is', () => {
    expect.assertions(3)

    const pattern: McpSchema = Object.assign({ type: 'string' } as const, { pattern: '^a' })

    expect(() => {
      assertSubset(pattern)
    }).toThrow('Unsupported schema keyword: pattern')
    expect(() => {
      assertSubset({ properties: { a: { items: { oneOf: [pattern] } } } })
    }).toThrow('Unsupported schema keyword: pattern')
    expect(() => {
      assertSubset({ additionalProperties: { $ref: '#/$defs/gone' } })
    }).toThrow('Unknown schema reference: #/$defs/gone')
  })

  it.each(MCP_TOOLS)(
    "takes good arguments of %s by the tool's own schema, and no bad ones",
    (tool) => {
      expect.hasAssertions()

      const { inputSchema } = MCP_TOOL_DESCRIPTORS[tool]
      const sample: Record<string, unknown> = { ...SAMPLE_ARGUMENTS[tool] }

      expect(checkSchema(inputSchema, sample)).toBeUndefined()
      expect(checkSchema(inputSchema, { ...sample, extra: 1 })).toBe('/extra is not a field here')

      // A field the sample leaves out would not be tried
      expect(new Set(Object.keys(sample))).toStrictEqual(
        new Set(Object.keys(inputSchema.properties))
      )

      for (const name of inputSchema.required) {
        const rest = Object.fromEntries(Object.entries(sample).filter(([key]) => key !== name))

        expect(checkSchema(inputSchema, rest)).toBe(`/${name} is required`)
      }
      for (const [name, value] of Object.entries(sample)) {
        covered.cases += 1

        expect(checkSchema(inputSchema, { ...sample, [name]: wrongType(value) })).toMatch(
          new RegExp(`^/${name} must be `)
        )
      }
    }
  )

  it('names the operation and the field that is wrong in a list of edits', () => {
    expect.assertions(2)

    const { inputSchema } = MCP_TOOL_DESCRIPTORS.edit_plugin

    expect(checkSchema(inputSchema, edits({ op: 'removeCommand' }))).toBe(
      '/operations/0/commandId is required'
    )
    expect(checkSchema(inputSchema, edits({ op: 'formatDisk' }))).toMatch(
      /^\/operations\/0\/op must be one of updateMeta, .*, setCustomCode, /
    )
  })

  it.each<[string, unknown, RegExp]>([
    ['no name', { commandId: 'c' }, /^\/operations\/0\/op must be one of updateMeta, /],
    ['no fields at all', 'removeCommand', /^\/operations\/0 must be an object$/]
  ])('tells a client what an operation with %s should have been', (_name, operation, problem) => {
    expect.hasAssertions()

    const { inputSchema } = MCP_TOOL_DESCRIPTORS.edit_plugin

    expect(checkSchema(inputSchema, { tabId: 't', operations: [operation] })).toMatch(problem)
  })

  it.each([[['a', 'b']], [{ x: 1 }]])('names the types a default of %j can have', (value) => {
    expect.assertions(2)

    const { inputSchema } = MCP_TOOL_DESCRIPTORS.edit_plugin
    const parameter = { name: 'a', text: 'A', desc: '', type: 'array', default: value }
    const { description } = inputSchema.$defs?.['parameter']?.properties?.['default'] ?? {}

    expect(checkSchema(inputSchema, edits({ op: 'addParameter', parameter }))).toBe(
      '/operations/0/parameter/default must be a string, a number or a boolean'
    )
    expect(description).toMatch(/array or struct.*JSON text/)
  })
})

/**
Lists in lists: `depth` of them, read from text as a call's arguments are
*/
const nested = (depth: number): unknown => JSON.parse('['.repeat(depth) + ']'.repeat(depth))

const removals = (length: number): unknown[] =>
  Array.from({ length }, () => ({ op: 'removeCommand', commandId: 'c' }))

describe('check of how long a list of edits is', () => {
  it('takes as many as the description of the tool says, and refuses one more', () => {
    expect.assertions(3)

    const { description, inputSchema } = MCP_TOOL_DESCRIPTORS.edit_plugin
    const most = Number(/at most (\d+) operations/.exec(description)?.[1])

    expect(most).toBe(500)
    expect(checkSchema(inputSchema, { tabId: 't', operations: removals(most) })).toBeUndefined()
    expect(checkSchema(inputSchema, { tabId: 't', operations: removals(most + 1) })).toBe(
      '/operations must have at most 500 items'
    )
  })
})

describe('check of how deep a value is nested', () => {
  it('lets 32 levels through, and refuses one more by its place', () => {
    expect.assertions(3)

    expect(checkSchema({}, nested(32))).toBeUndefined()
    expect(checkSchema({}, nested(33))).toBe(
      `${'/0'.repeat(32)} is nested deeper than 32 levels, the most a call may have`
    )
    expect(checkSchema({ type: 'object' }, { a: nested(32) })).toBe(
      `/a${'/0'.repeat(31)} is nested deeper than 32 levels, the most a call may have`
    )
  })

  it.each([33, 1100, 200_000])(
    'refuses a template value %i levels deep, of which the schema says nothing',
    (depth) => {
      expect.assertions(1)

      const { inputSchema } = MCP_TOOL_DESCRIPTORS.edit_plugin
      const operation = { op: 'insertTemplate', templateId: 'x', values: { v: nested(depth) } }

      expect(checkSchema(inputSchema, edits(operation))).toMatch(
        /^\/operations\/0\/values\/v(?:\/0)+ is nested deeper than 32 levels/
      )
    }
  )
})

describe('guard of the schemas the check reads', () => {
  it.each<[string, McpSchema, string]>([
    [
      'a keyword beside a reference',
      { $ref: '#/$defs/name', minLength: 3 },
      'Unsupported schema keyword beside $ref: minLength'
    ],
    [
      'a reference to a reference',
      { $ref: '#/$defs/alias' },
      'Schema reference to another one: #/$defs/alias'
    ],
    ...(['properties', 'required', 'additionalProperties', 'items'] as const).map(
      (keyword): [string, McpSchema, string] => [
        `${keyword} beside oneOf`,
        { oneOf: [{ type: 'object' }], ...STRUCTURE[keyword] },
        `Unsupported schema keyword beside oneOf: ${keyword}`
      ]
    )
  ])('refuses %s, as it would pass over a part of the schema', (_name, part, problem) => {
    expect.assertions(2)

    const $defs: McpSchema['$defs'] = {
      name: { type: 'string' },
      alias: { $ref: '#/$defs/name', description: 'Another name' }
    }

    expect(() => {
      assertSubset({ properties: { a: part }, $defs })
    }).toThrow(problem)
    expect(() => {
      assertSubset({ properties: { a: { $ref: '#/$defs/name', description: 'Fine' } }, $defs })
    }).not.toThrow()
  })
})

describe('the server as it loads', () => {
  afterEach(() => {
    vi.doUnmock('../../src/shared/mcp-tools')
    vi.resetModules()
  })

  it.each(MCP_TOOLS)(
    'stops at a schema of %s that asks for more than the check reads',
    async (tool) => {
      expect.assertions(1)

      const pattern = { pattern: '^a' }
      const { inputSchema } = MCP_TOOL_DESCRIPTORS[tool]
      vi.resetModules()
      vi.doMock(import('../../src/shared/mcp-tools'), async (importOriginal) => ({
        ...(await importOriginal()),
        MCP_TOOL_DESCRIPTORS: {
          ...MCP_TOOL_DESCRIPTORS,
          [tool]: { ...MCP_TOOL_DESCRIPTORS[tool], inputSchema: { ...inputSchema, ...pattern } }
        }
      }))

      await expect(import('../../src/main/mcp/protocol')).rejects.toThrow(
        'Unsupported schema keyword: pattern'
      )
    }
  )
})
