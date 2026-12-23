// Nothing in the app's stylesheets is dead: every class, keyframes name, theme token and root
// variable they define is used. Tailwind's own compiler decides which theme tokens are live, as it
// leaves the unused ones out of its output; css-tree reads the plain CSS it copies as written.
// Vertical stacks (`space-y-*`) space their children by the top margin alone.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { compile } from '@tailwindcss/node'
import { Scanner } from '@tailwindcss/oxide'
import { findAll, generate, ident, parse, type CssNode } from 'css-tree'
import { describe, expect, it } from 'vitest'
import { sourceFiles } from '../helpers/source-files'

const ROOT = process.cwd()
const THEME_TOKEN = /^--(?:color|animate|radius)-/
const STACK_TOKEN = /(?<![\w-])space-y-[^\s"'`)]+/g
const NUMERIC_STACK = /^space-y-\d+(?:\.\d+)?$/
const BOTTOM_MARGINS = new Set(['margin', 'margin-block', 'margin-block-end', 'margin-bottom'])

interface SourceText {
  path: string
  text: string
}

interface Definition {
  kind: 'class' | 'keyframes' | 'token' | 'variable'
  name: string
  line: number
}

interface StylesheetReport {
  /**
  What was scanned and found, one line per check
  */
  summary: string[]
  /**
  What makes the check fail, one line each
  */
  problems: string[]
}

const readSource = (file: string): SourceText => ({
  path: path.relative(ROOT, file).replaceAll('\\', '/'),
  text: readFileSync(file, 'utf8')
})

const stylesheets = sourceFiles(path.join(ROOT, 'src'), /\.css$/).map((file) => readSource(file))
const sources = sourceFiles(path.join(ROOT, 'src/renderer'), /\.(?:ts|tsx|html)$/).map((file) =>
  readSource(file)
)

const nodesOf = (ast: CssNode): CssNode[] => findAll(ast, () => true)

const lineOf = (node: CssNode): number => node.loc?.start.line ?? 0

const wordsOf = (text: string): Set<string> => new Set(text.match(/[\w-]+/g))

const variablesReadIn = (text: string): string[] =>
  text
    .matchAll(/var\(\s*(--[\w-]+)/g)
    .map(([, name = '']) => name)
    .toArray()

function definitions(
  ast: CssNode,
  kind: Definition['kind'],
  nameOf: (node: CssNode) => string | undefined
): Definition[] {
  return findAll(ast, (node) => nameOf(node) !== undefined).map((node) => ({
    kind,
    name: nameOf(node) ?? '',
    line: lineOf(node)
  }))
}

const keyframesName = (node: CssNode): string | undefined =>
  node.type === 'Atrule' && node.name === 'keyframes' && node.prelude !== null
    ? generate(node.prelude)
    : undefined

const tokenName = (node: CssNode): string | undefined =>
  node.type === 'Declaration' && THEME_TOKEN.test(node.property) ? node.property : undefined

const className = (node: CssNode): string | undefined =>
  node.type === 'ClassSelector' ? ident.decode(node.name) : undefined

const variableName = (node: CssNode): string | undefined =>
  node.type === 'Declaration' && node.property.startsWith('--') ? node.property : undefined

const isRootRule = (node: CssNode): boolean =>
  node.type === 'Rule' && generate(node.prelude).startsWith(':root')

/**
The definitions of a stylesheet. css-tree reads the body of `@theme` as one broken rule and loses
its first keyframes, so that body is parsed on its own, as a list of declarations; the rest is
parsed with the `@theme` and `@utility` blocks blanked out, which keeps every line number.
*/
function definitionsIn(css: string): Definition[] {
  const found: Definition[] = []
  let rest = css
  const blocks = nodesOf(parse(css, { positions: true }))
    .filter((node) => node.type === 'Atrule')
    .filter(({ name }) => name === 'theme' || name === 'utility')
  for (const node of blocks) {
    const { start, end } = node.block?.loc ?? {}
    if (start === undefined || end === undefined) continue
    const body = css.slice(start.offset + 1, end.offset - 1)
    rest =
      rest.slice(0, start.offset + 1) + body.replaceAll(/[^\n]/g, ' ') + rest.slice(end.offset - 1)
    if (node.name === 'utility') continue
    const theme = parse(body, {
      context: 'declarationList',
      positions: true,
      line: start.line,
      column: start.column + 1
    })
    found.push(
      ...definitions(theme, 'token', tokenName),
      ...definitions(theme, 'keyframes', keyframesName)
    )
  }
  const plain = parse(rest, { positions: true })
  const variables = findAll(plain, isRootRule).flatMap((rule) =>
    definitions(rule, 'variable', variableName)
  )
  return [
    ...found,
    ...definitions(plain, 'keyframes', keyframesName),
    ...definitions(plain, 'class', className),
    ...variables
  ]
}

/**
What the sources use: Tailwind's class candidates, every word, and the variables read by `var()`
*/
interface Usage {
  candidates: Set<string>
  words: Set<string>
  variables: Set<string>
}

function usageOf(files: readonly SourceText[]): Usage {
  const scanner = new Scanner({})
  const usage: Usage = { candidates: new Set(), words: new Set(), variables: new Set() }
  for (const { path: file, text } of files) {
    const extension = path.extname(file).slice(1)
    const found = scanner.getCandidatesWithPositions({ content: text, extension })
    for (const { candidate } of found) usage.candidates.add(candidate)
    for (const word of wordsOf(text)) usage.words.add(word)
    for (const name of variablesReadIn(text)) usage.variables.add(name)
  }
  return usage
}

/**
Compiles a stylesheet for the candidates, as the app's build does; fails when it imports Tailwind
and the compiler read no file for it, as the output would then hold no theme at all
*/
async function compileStylesheet(
  { path: file, text }: SourceText,
  candidates: Set<string>
): Promise<string> {
  const dependencies = new Set<string>()
  const compiler = await compile(text, {
    base: path.dirname(path.resolve(ROOT, file)),
    onDependency: (dependency) => dependencies.add(dependency)
  })
  if (text.includes("@import 'tailwindcss'") && dependencies.size === 0) {
    throw new Error(`${file}: the compiler resolved no import`)
  }
  return compiler.build([...candidates])
}

/**
Whether a definition is used, by the compiled stylesheet it is in or by the sources
*/
function usedBy(compiled: string, usage: Usage): (definition: Definition) => boolean {
  const declared = new Set<string>()
  const animations: string[] = []
  const declarations = nodesOf(parse(compiled)).filter((node) => node.type === 'Declaration')
  for (const { property, value } of declarations) {
    declared.add(property)
    if (/^(?:animation|animation-name|--animate-.+)$/.test(property)) {
      animations.push(generate(value))
    }
  }
  const used = {
    class: usage.candidates,
    token: declared,
    keyframes: usage.words.union(wordsOf(animations.join(' '))),
    variable: usage.variables.union(new Set(variablesReadIn(compiled)))
  }
  return ({ kind, name }) => used[kind].has(name)
}

// The bottom margin the last weightless rule on a stack's children sets; undefined without one
function lastBottomMargin(compiled: CssNode, token: string): string | undefined {
  const parents = [`.${ident.encode(token)}>`, '[class*="space-y-"]>']
  return nodesOf(compiled)
    .filter((node) => node.type === 'Rule')
    .filter(({ prelude }) => {
      const selector = generate(prelude)
      return parents.some((parent) => selector.startsWith(`:where(${parent}`))
    })
    .flatMap(({ block }) => block.children.toArray())
    .filter((node) => node.type === 'Declaration')
    .filter(({ property }) => BOTTOM_MARGINS.has(property))
    .map(({ value }) => generate(value))
    .at(-1)
}

/**
The stack classes in the sources: each has a numeric size, as the stylesheet's utility covers no
other, and its children end up without a bottom margin, whichever rule the compiler writes last
*/
function checkStacks(files: readonly SourceText[], compiled: string): StylesheetReport {
  const tokens = files.flatMap(({ path: file, text }) =>
    (text.match(STACK_TOKEN) ?? []).map((token) => ({ file, token }))
  )
  const nonNumeric = tokens.filter(({ token }) => !NUMERIC_STACK.test(token))
  const problems = nonNumeric.map(({ file, token }) => `${file}: ${token} has no numeric size`)
  if (tokens.length === 0) problems.push('space-y: no token found')
  const ast = parse(compiled)
  const names = new Set(tokens.map(({ token }) => token))
  for (const token of names) {
    const margin = lastBottomMargin(ast, token)
    if (margin !== '0') problems.push(`${token}: last bottom margin ${margin ?? 'not set'}`)
  }
  const counts = `tokens ${String(tokens.length)}, non-numeric ${String(nonNumeric.length)}`
  return { summary: [`space-y: ${counts}`], problems }
}

async function checkStylesheets(input: {
  stylesheets: readonly SourceText[]
  sources: readonly SourceText[]
}): Promise<StylesheetReport> {
  if (input.stylesheets.length === 0) throw new Error('no stylesheet scanned')
  if (input.sources.length === 0) throw new Error('no source scanned')
  const usage = usageOf(input.sources)
  const names = { class: new Set(), keyframes: new Set(), token: new Set(), variable: new Set() }
  const unreferenced: string[] = []
  const outputs: string[] = []
  for (const stylesheet of input.stylesheets) {
    const compiled = await compileStylesheet(stylesheet, usage.candidates)
    outputs.push(compiled)
    const isUsed = usedBy(compiled, usage)
    for (const definition of definitionsIn(stylesheet.text)) {
      const { kind, name, line } = definition
      names[kind].add(name)
      if (!isUsed(definition)) {
        unreferenced.push(`${stylesheet.path}:${String(line)} ${kind} ${name}`)
      }
    }
  }
  const counts = [
    `files ${String(input.stylesheets.length)}`,
    `sources ${String(input.sources.length)}`,
    `classes ${String(names.class.size)}`,
    `keyframes ${String(names.keyframes.size)}`,
    `tokens ${String(names.token.size)}`,
    `variables ${String(names.variable.size)}`,
    `unreferenced ${String(unreferenced.length)}`
  ]
  const stacks = checkStacks(input.sources, outputs.join('\n'))
  return {
    summary: [`stylesheet: ${counts.join(', ')}`, ...stacks.summary],
    problems: [...unreferenced, ...stacks.problems]
  }
}

// A field of an installed package's manifest
function manifestField(name: string, field: string): unknown {
  const file = path.join(ROOT, 'node_modules', name, 'package.json')
  const manifest: unknown = JSON.parse(readFileSync(file, 'utf8'))
  return typeof manifest === 'object' && manifest !== null
    ? Reflect.get(manifest, field)
    : undefined
}

describe('stylesheet usage', () => {
  it('uses every class, keyframes name, theme token and root variable', async () => {
    expect.assertions(1)

    const { summary, problems } = await checkStylesheets({ stylesheets, sources })
    process.stdout.write([...summary, ...problems, ''].join('\n'))

    expect(problems).toStrictEqual([])
  })

  it('fails when it is given nothing to scan', async () => {
    expect.assertions(2)

    await expect(checkStylesheets({ stylesheets, sources: [] })).rejects.toThrow(
      'no source scanned'
    )
    await expect(checkStylesheets({ stylesheets: [], sources })).rejects.toThrow(
      'no stylesheet scanned'
    )
  })

  it('compiles with the Tailwind compiler the build plugin pins', () => {
    expect(manifestField('@tailwindcss/vite', 'dependencies')).toMatchObject({
      '@tailwindcss/node': manifestField('@tailwindcss/node', 'version'),
      '@tailwindcss/oxide': manifestField('@tailwindcss/oxide', 'version')
    })
  })
})

describe('vertical stacks', () => {
  it('are spaced by one utility and one rule that resets the bottom margin', () => {
    const nodes = stylesheets.flatMap(({ text }) => nodesOf(parse(text)))
    const utilities = nodes
      .filter((node) => node.type === 'Atrule')
      .filter(({ name }) => name === 'utility')
      .map(({ prelude }) => prelude && generate(prelude))
    const rules = nodes
      .filter((node) => node.type === 'Rule')
      .map(({ prelude }) => generate(prelude))
      .filter((selector) => selector.includes('space-y-'))

    expect(utilities).toStrictEqual(['space-y-*'])
    expect(rules).toStrictEqual([':where([class*="space-y-"]>:not(:last-child))'])
  })

  it('fail on a size the utility does not cover', async () => {
    expect.assertions(2)

    const fixture = { path: 'fixture.tsx', text: '<div className="space-y-px" />' }
    const { summary, problems } = await checkStylesheets({
      stylesheets,
      sources: [...sources, fixture]
    })

    expect(problems).toStrictEqual(['fixture.tsx: space-y-px has no numeric size'])
    expect(summary.at(-1)).toMatch(/^space-y: tokens \d+, non-numeric 1$/)
  })

  it('fail when the bottom margin Tailwind sets is the last one', async () => {
    expect.assertions(1)

    const { problems } = await checkStylesheets({
      stylesheets: stylesheets.map(({ path: file, text }) => ({
        path: file,
        text: text.replaceAll('margin-bottom: 0;', '')
      })),
      sources: [{ path: 'fixture.tsx', text: '<div className="space-y-2" />' }]
    })

    expect(problems).toContain(
      'space-y-2: last bottom margin ' +
        'calc(calc(var(--spacing)*2)*calc(1 - var(--tw-space-y-reverse)))'
    )
  })
})
