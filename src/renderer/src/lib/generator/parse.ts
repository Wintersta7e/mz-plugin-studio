import { parse, type Program } from 'acorn'

export type {
  AnyNode,
  ArrowFunctionExpression,
  BlockStatement,
  FunctionExpression,
  Program
} from 'acorn'

/**
Parses code the way MZ loads a plugin: as a classic script.
*/
export const parseScript = (code: string): Program =>
  parse(code, { ecmaVersion: 'latest', sourceType: 'script' })
