import { childNodes, type AnyNode, type Program } from './parse'

/**
The forms of the parse level's edition that the engine MZ runs plugins in does not have: each with
its name in a message and how its syntax tree node is told. A file holding one does not load.
*/
const ENGINE_RESIDUAL: readonly { label: string; detect: (node: AnyNode) => boolean }[] = [
  {
    label: 'a static { } block in a class',
    detect: (node) => node.type === 'StaticBlock'
  },
  {
    label: '#name in object',
    detect: (node) => node.type === 'BinaryExpression' && node.left.type === 'PrivateIdentifier'
  },
  {
    label: 'the regular expression flag d',
    detect: (node) => node.type === 'Literal' && node.regex?.flags.includes('d') === true
  }
]

/**
The names of the forms `program` holds that parse but that the engine does not have, each once.
*/
export function residualFormsIn(program: Program): string[] {
  const found = new Set<string>()
  const open: AnyNode[] = [program]
  for (let node = open.pop(); node !== undefined; node = open.pop()) {
    for (const { label, detect } of ENGINE_RESIDUAL) if (detect(node)) found.add(label)
    for (const child of childNodes(node)) open.push(child)
  }
  return ENGINE_RESIDUAL.map(({ label }) => label).filter((label) => found.has(label))
}
