import { parse, type AnyNode, type ecmaVersion, type Program } from 'acorn'

export type {
  AnyNode,
  ArrowFunctionExpression,
  BlockStatement,
  FunctionExpression,
  Program
} from 'acorn'

/**
The language level of the engine MZ runs plugins in (NW.js 0.48.4, Chromium 85): the latest
edition of which it accepts a form, so no form it runs is refused. It lacks three forms of that
edition, which still parse here: class static blocks, `#name in object` and the regular
expression flag `d`.
*/
const ECMA_LEVEL: ecmaVersion = 2022

/**
Parses code the way MZ loads a plugin: as a classic script, at the engine's language level. The
parser takes a leading `#!` line for a later edition's, though the engine skips it.
*/
export const parseScript = (code: string): Program =>
  parse(code, { ecmaVersion: ECMA_LEVEL, sourceType: 'script', allowHashBang: true })

const isNode = (value: unknown): value is AnyNode =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { type?: unknown }).type === 'string'

/**
The nodes directly below `node` in the syntax tree.
*/
export function childNodes(node: AnyNode): AnyNode[] {
  const values: unknown[] = Object.values(node)
  return values.flat().filter(isNode)
}
