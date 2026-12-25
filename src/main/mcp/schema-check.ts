// Checks a value against the part of JSON Schema the tools' published schemas use, so that what a
// client reads in a schema is also what a call is held to: no tool has a second list of checks.
import type { McpSchema } from '../../shared/mcp-tools'

/**
Every keyword the check below reads; `description` says nothing to check
*/
const KEYWORDS: ReadonlySet<string> = new Set(
  Object.keys({
    description: true,
    type: true,
    properties: true,
    required: true,
    additionalProperties: true,
    items: true,
    maxItems: true,
    enum: true,
    const: true,
    minimum: true,
    maximum: true,
    minLength: true,
    oneOf: true,
    $ref: true,
    $defs: true
  } satisfies Record<keyof McpSchema, true>)
)

/**
What may stand beside `$ref`: the check goes on with the schema it names, and with nothing else
*/
const BESIDE_REFERENCE: ReadonlySet<string> = new Set(['$ref', 'description'])

/**
What may not stand beside `oneOf`: the check looks into a value by its forms alone
*/
const INSIDE_KEYWORDS = ['properties', 'required', 'additionalProperties', 'items'] as const

type Definitions = Readonly<Record<string, McpSchema>>

/**
Longest part of a field's name an answer repeats; the name is the client's and can be of any length
*/
const MAX_NAME = 100

/**
Most lists and objects inside each other a value may have, the outermost one included. No tool needs
near as many, and past about a thousand a call never reaches the window's page, which then never
answers it.
*/
const MAX_DEPTH = 32

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const isList = (value: unknown): value is unknown[] => Array.isArray(value)

/**
The schema a reference names, or the schema itself
*/
function resolved(schema: McpSchema, definitions: Definitions): McpSchema {
  if (schema.$ref === undefined) return schema
  const target = definitions[schema.$ref.slice('#/$defs/'.length)]
  if (target === undefined) throw new Error(`Unknown schema reference: ${schema.$ref}`)
  return target
}

/**
Throws when a keyword of `schema` is one the check would pass over because of another one
*/
function assertNothingHidden(schema: McpSchema, definitions: Definitions): void {
  const { $ref, oneOf } = schema
  if ($ref !== undefined) {
    const beside = Object.keys(schema).find((keyword) => !BESIDE_REFERENCE.has(keyword))
    if (beside !== undefined) throw new Error(`Unsupported schema keyword beside $ref: ${beside}`)
    if (resolved(schema, definitions).$ref !== undefined) {
      throw new Error(`Schema reference to another one: ${$ref}`)
    }
  }
  const beside = INSIDE_KEYWORDS.find((keyword) => schema[keyword] !== undefined)
  if (oneOf !== undefined && beside !== undefined) {
    throw new Error(`Unsupported schema keyword beside oneOf: ${beside}`)
  }
}

/**
Throws when any part of `schema` asks for something the check would pass over, or refers to nothing
*/
export function assertSubset(schema: McpSchema, definitions = schema.$defs ?? {}): void {
  const unknown = Object.keys(schema).find((keyword) => !KEYWORDS.has(keyword))
  if (unknown !== undefined) throw new Error(`Unsupported schema keyword: ${unknown}`)
  assertNothingHidden(schema, definitions)
  const { properties = {}, $defs = {}, oneOf = [], items = {}, additionalProperties } = schema
  const inner = [...Object.values(properties), ...Object.values($defs), ...oneOf]
  if (schema.items !== undefined) inner.push(items)
  if (typeof additionalProperties === 'object') inner.push(additionalProperties)
  for (const part of inner) assertSubset(part, definitions)
}

const TYPES: Record<
  NonNullable<McpSchema['type']>,
  { name: string; test: (value: unknown) => boolean }
> = {
  object: { name: 'an object', test: isRecord },
  array: { name: 'an array', test: isList },
  string: { name: 'a string', test: (value) => typeof value === 'string' },
  // JSON has no Infinity, but a number too large for a double is read as one
  number: { name: 'a number', test: Number.isFinite },
  integer: { name: 'an integer', test: Number.isInteger },
  boolean: { name: 'a boolean', test: (value) => typeof value === 'boolean' }
}

/**
What is wrong with the size of a number, a text or a list
*/
function sizeProblem(schema: McpSchema, value: unknown): string | undefined {
  const { minimum = -Infinity, maximum = Infinity, minLength = 0, maxItems = Infinity } = schema
  if (typeof value === 'number') {
    if (value < minimum) return `must be at least ${String(minimum)}`
    if (value > maximum) return `must be at most ${String(maximum)}`
  }
  if (typeof value === 'string' && value.length < minLength) {
    return `must be at least ${String(minLength)} characters long`
  }
  return isList(value) && value.length > maxItems
    ? `must have at most ${String(maxItems)} items`
    : undefined
}

/**
What is wrong with a value itself, whatever it holds
*/
function valueProblem(schema: McpSchema, value: unknown): string | undefined {
  const { type, enum: allowed, const: only } = schema
  if (type !== undefined && !TYPES[type].test(value)) return `must be ${TYPES[type].name}`
  if (allowed?.some((item) => item === value) === false) {
    return `must be one of ${allowed.join(', ')}`
  }
  if (only !== undefined && value !== only) return `must be ${only}`
  return sizeProblem(schema, value)
}

/**
Where a value is in the arguments, as a JSON Pointer, and the definitions its schema may refer to
*/
interface Place {
  pointer: string
  definitions: Definitions
}

const problemAt = ({ pointer }: Place, problem: string): string =>
  `${pointer === '' ? 'arguments' : pointer} ${problem}`

const inside = ({ pointer, definitions }: Place, name: string): Place => ({
  pointer: `${pointer}/${name.slice(0, MAX_NAME).replaceAll('~', '~0').replaceAll('/', '~1')}`,
  definitions
})

/**
The first problem of a named or numbered part of a value
*/
function firstProblem(
  parts: Record<string, unknown> | unknown[],
  find: (name: string, part: unknown) => string | undefined
): string | undefined {
  for (const [name, part] of Object.entries<unknown>(parts)) {
    const problem = find(name, part)
    if (problem !== undefined) return problem
  }
  return undefined
}

/**
The first part of `value` that is a list or object below `levels` others. It looks no deeper than
that, so no value is too deep for it.
*/
function depthProblem(value: unknown, place: Place, levels: number): string | undefined {
  if (!isRecord(value) && !isList(value)) return undefined
  return levels === 0
    ? problemAt(
        place,
        `is nested deeper than ${String(MAX_DEPTH)} levels, the most a call may have`
      )
    : firstProblem(value, (name, part) => depthProblem(part, inside(place, name), levels - 1))
}

function fieldProblem(
  schema: McpSchema,
  value: Record<string, unknown>,
  place: Place
): string | undefined {
  const { properties = {}, required = [], additionalProperties } = schema
  const missing = required.find((name) => !Object.hasOwn(value, name))
  if (missing !== undefined) return problemAt(inside(place, missing), 'is required')
  return firstProblem(value, (name, field) => {
    const at = inside(place, name)
    // `hasOwn`, as `__proto__` in a body is a field like any other
    const known = Object.hasOwn(properties, name) ? properties[name] : additionalProperties
    if (known === false) return problemAt(at, 'is not a field here')
    return known === undefined ? undefined : problemIn(known, field, at)
  })
}

/**
The fields a form gives one fixed value, each with that value
*/
const constantsOf = ({ properties = {} }: McpSchema): [string, string][] =>
  Object.entries(properties).flatMap(([name, { const: only }]) =>
    only === undefined ? [] : [[name, only]]
  )

/**
Whether every field a form gives one fixed value has that value: the form the client meant
*/
function isMeant(form: McpSchema, value: unknown): boolean {
  const fixed = constantsOf(form)
  return isRecord(value) && fixed.length > 0 && fixed.every(([name, only]) => value[name] === only)
}

const EITHER = new Intl.ListFormat('en-GB', { type: 'disjunction' })

/**
What a value that has none of `forms` should have been, as far as the forms can be told in short:
by their types when they say nothing else, or by the one field that names each
*/
function formsProblem(forms: readonly McpSchema[], value: unknown, place: Place): string {
  const types = forms
    .filter((form) => Object.keys(form).length === 1)
    .flatMap(({ type }) => (type === undefined ? [] : TYPES[type].name))
  if (types.length === forms.length) return problemAt(place, `must be ${EITHER.format(types)}`)
  const constants = forms.flatMap((form) => constantsOf(form))
  const [name, ...others] = new Set(constants.map(([field]) => field))
  if (name === undefined || others.length > 0 || constants.length !== forms.length) {
    return problemAt(place, 'has none of the forms it may take')
  }
  if (!isRecord(value)) return problemAt(place, `must be ${TYPES.object.name}`)
  const names = constants.map(([, only]) => only)
  return problemAt(inside(place, name), `must be one of ${names.join(', ')}`)
}

function formProblem(
  forms: readonly McpSchema[],
  value: unknown,
  place: Place
): string | undefined {
  const problems = forms.map((form) => problemIn(form, value, place))
  const fitting = problems.filter((problem) => problem === undefined).length
  if (fitting === 1) return undefined
  if (fitting > 1) return problemAt(place, 'has more than one of the forms it may take')
  const meant = forms.findIndex((form) => isMeant(form, value))
  return problems[meant] ?? formsProblem(forms, value, place)
}

function problemIn(schema: McpSchema, value: unknown, place: Place): string | undefined {
  const target = resolved(schema, place.definitions)
  const { items, oneOf } = target
  const own = valueProblem(target, value)
  if (own !== undefined) return problemAt(place, own)
  if (oneOf !== undefined) return formProblem(oneOf, value, place)
  if (isRecord(value)) return fieldProblem(target, value, place)
  return items !== undefined && isList(value)
    ? firstProblem(value, (index, item) => problemIn(items, item, inside(place, index)))
    : undefined
}

/**
The first thing in `value` that `schema` does not allow, named by its JSON Pointer; undefined when
there is none. A value nested too deep is not allowed even where `schema` says nothing of what is
inside. `schema` is one `assertSubset` let through.
*/
export function checkSchema(schema: McpSchema, value: unknown): string | undefined {
  const place: Place = { pointer: '', definitions: schema.$defs ?? {} }
  return depthProblem(value, place, MAX_DEPTH) ?? problemIn(schema, value, place)
}
