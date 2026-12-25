// What a client that keeps tool schemas short makes of one that is too long: it takes away the
// descriptions, then the shared definitions with all that refers to them, then what lies deep
// inside, then every choice of forms, and stops as soon as the rest fits. What only a part taken
// away says, the model behind such a client never reads.
import type { McpSchema } from '../../src/shared/mcp-tools'

/**
Most bytes of JSON such a client lets a schema have
*/
const MOST_BYTES = 5000

/**
How many levels down a schema may still say what is inside it
*/
const MOST_LEVELS = 3

type WritableSchema = { -readonly [K in keyof McpSchema]: McpSchema[K] }

type Change = (part: McpSchema) => McpSchema

const changedEach = (
  parts: Readonly<Record<string, McpSchema>>,
  change: Change
): Record<string, McpSchema> =>
  Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, change(part)]))

/**
`schema` with `change` made to every schema directly inside it
*/
function changedInside(schema: McpSchema, change: Change): McpSchema {
  const { properties, items, oneOf, additionalProperties, $defs } = schema
  return {
    ...schema,
    ...(properties !== undefined && { properties: changedEach(properties, change) }),
    ...(items !== undefined && { items: change(items) }),
    ...(oneOf !== undefined && { oneOf: oneOf.map((form) => change(form)) }),
    ...(typeof additionalProperties === 'object' && {
      additionalProperties: change(additionalProperties)
    }),
    ...($defs !== undefined && { $defs: changedEach($defs, change) })
  }
}

/**
The schema in the client's own words: a constant is a list of one, and an object names its fields
*/
function normalized(schema: McpSchema): McpSchema {
  const { const: only, ...rest } = changedInside(schema, normalized)
  return {
    ...rest,
    ...(rest.type === 'object' && { properties: rest.properties ?? {} }),
    ...(only !== undefined && { type: 'string', enum: [only] })
  }
}

function withoutDescriptions(schema: McpSchema): McpSchema {
  const rest: WritableSchema = { ...schema }
  delete rest.description
  return changedInside(rest, withoutDescriptions)
}

function withoutDefinitions(schema: McpSchema): McpSchema {
  if (schema.$ref !== undefined) return {}
  const rest: WritableSchema = { ...schema }
  delete rest.$defs
  return changedInside(rest, withoutDefinitions)
}

function withoutDepths(schema: McpSchema, level = 0): McpSchema {
  const { properties, items, oneOf, additionalProperties } = schema
  const inner = [properties, items, oneOf, additionalProperties]
  return level >= MOST_LEVELS && inner.some((part) => part !== undefined)
    ? {}
    : changedInside(schema, (part) => withoutDepths(part, level + 1))
}

function withoutForms(schema: McpSchema): McpSchema {
  return schema.oneOf === undefined ? changedInside(schema, withoutForms) : {}
}

const PASSES: Change[] = [
  withoutDescriptions,
  withoutDefinitions,
  (schema) => withoutDepths(schema),
  withoutForms
]

const isShort = (text: string): boolean => Buffer.byteLength(text) <= MOST_BYTES

/**
A schema as such a client passes it on: its text, and how many times something was taken away
*/
export function shrunkSchema(schema: McpSchema): { text: string; passes: number } {
  let left = normalized(schema)
  let passes = 0
  for (const pass of PASSES) {
    if (isShort(JSON.stringify(left))) break
    left = pass(left)
    passes += 1
  }
  return { text: JSON.stringify(left), passes }
}
