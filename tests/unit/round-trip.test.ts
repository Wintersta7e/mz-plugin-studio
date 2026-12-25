// Round-trip properties of an imported plugin over every fixture plugin and every kind of edit:
// open the file, edit, save, and compare the bytes with the file. KNOWN_FAILING lists the
// (fixture, property) pairs that fail today; a listed pair must fail and an unlisted pair must
// hold, so a fix that makes a listed pair hold fails here until its row is removed.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { PluginParser } from '../../src/main/services/plugin-parser'
import { generatePluginOutput } from '../../src/renderer/src/lib/plugin-output'
import { generatePlugin } from '../../src/renderer/src/lib/generator/index'
import { toBaseline, type PluginDefinition } from '../../src/shared/types/plugin'
import { EDITS, type Edit } from '../golden/corpus/raw-mode'
import { GENERATOR_ENTRIES } from '../golden/corpus/generator'
import { compileCheck } from '../../src/main/services/syntax-check'
import { fixturePath } from '../helpers/fixture-project'
import { BOM } from '../helpers/characters'
import { evaluatePlugin } from '../helpers/evaluate-plugin'

const NAMES = [
  'unedited',
  'revert',
  'edited-regions',
  'encoding',
  'idempotent',
  'scaffold-once',
  'no-structural-fallback',
  'lf-twin',
  'main-block-by-rule',
  'command-text',
  'code-body',
  'raw-off-compiles'
] as const

type PropertyName = (typeof NAMES)[number]

const KNOWN_FAILING: Partial<Record<string, PropertyName[]>> = {}

const PLUGIN_DIR = fixturePath('js', 'plugins')
const LF_TWIN = 'Fixture_HandWritten.js'
const CRLF_TWIN = 'Fixture_HandWritten_CRLF.js'

function byCodeUnit(left: string, right: string): number {
  if (left === right) return 0
  return left < right ? -1 : 1
}

const FIXTURES = readdirSync(PLUGIN_DIR)
  .filter((f) => f.endsWith('.js'))
  .toSorted(byCodeUnit)

const read = (file: string): string => readFileSync(path.join(PLUGIN_DIR, file), 'utf8')
const open = (text: string, file: string): PluginDefinition => PluginParser.parsePlugin(text, file)

/**
The save under test: raw mode on, the definition loaded from the file as the baseline.
*/
function save(plugin: PluginDefinition, opened: PluginDefinition): string {
  const out = generatePluginOutput(plugin, true, toBaseline(opened))
  if (!out.ok) throw new Error(out.message)
  return out.code
}

/**
A save that refuses throws; `null` stands for the refusal.
*/
function attempt(plugin: PluginDefinition, opened: PluginDefinition): string | null {
  try {
    return save(plugin, opened)
  } catch {
    return null
  }
}

// ---- Oracle block cutter (independent of src/) ----

interface Block {
  opener: string
  lang: string
  struct: string | null
  start: number
  end: number
}

const OPENER = /\/\*(?::([a-z]{0,2})|~struct~(\w+):([a-z]{0,2}))/g

/**
Every annotation block; each ends at the first `*\/` after its opener.
*/
function blocks(text: string): Block[] {
  const found: Block[] = []
  let from = 0
  for (const m of text.matchAll(OPENER)) {
    if (m.index < from) continue
    const close = text.indexOf('*/', m.index + m[0].length)
    const end = close === -1 ? text.length : close + 2
    found.push({
      opener: m[0],
      lang: m.at(1) ?? m.at(3) ?? '',
      struct: m.at(2) ?? null,
      start: m.index,
      end
    })
    from = end
  }
  return found
}

const headers = (text: string): Block[] => blocks(text).filter((b) => b.struct === null)

/**
The bare `/*:` block, else `/*:en`.
*/
function mainBlock(text: string): Block | undefined {
  const list = headers(text)
  return list.find((b) => b.lang === '') ?? list.find((b) => b.lang === 'en')
}

/**
A struct's bare or `:en` block.
*/
function structBlock(text: string, name: string): Block | undefined {
  const list = blocks(text).filter((b) => b.struct === name)
  return list.find((b) => b.lang === '') ?? list.find((b) => b.lang === 'en')
}

const bodyOf = (text: string, block: Block): string => text.slice(block.start, block.end)

/**
The text with the given blocks removed.
*/
function cut(text: string, remove: Block[]): string {
  let out = ''
  let at = 0
  const ordered = remove.toSorted((x, y) => x.start - y.start)
  for (const b of ordered) {
    out += text.slice(at, b.start)
    at = b.end
  }
  return out + text.slice(at)
}

/**
Text outside every annotation block.
*/
const codeOf = (text: string): string => cut(text, blocks(text))

const count = (text: string, needle: string): number => text.split(needle).length - 1

/**
Inserted text when `after` equals `before` plus one contiguous insertion, else null.
*/
function insertion(before: string, after: string): string | null {
  let p = 0
  while (p < before.length && p < after.length && before[p] === after[p]) p++
  let s = 0
  while (
    s < before.length - p &&
    s < after.length - p &&
    before[before.length - 1 - s] === after[after.length - 1 - s]
  )
    s++
  return p + s === before.length ? after.slice(p, after.length - s) : null
}

const touched = (a: PluginDefinition, b: PluginDefinition): (keyof PluginDefinition)[] =>
  (['meta', 'parameters', 'commands', 'structs'] as const).filter(
    (k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])
  )

const addedNames = (edited: PluginDefinition, base: PluginDefinition): string[] => {
  const names = (d: PluginDefinition): string[] => [
    ...d.parameters.map((p) => p.name),
    ...d.commands.map((c) => c.name)
  ]
  const before = new Set(names(base))
  return names(edited).filter((n) => !before.has(n))
}

// ---- Per-fixture inputs ----

interface Run {
  edit: Edit
  edited: PluginDefinition
  out: string | null
}

interface Loaded {
  text: string
  base: PluginDefinition
  compiles: boolean
  runs: Run[]
}

const cache = new Map<string, Loaded>()

function load(file: string): Loaded {
  let loaded = cache.get(file)
  if (loaded === undefined) {
    const text = read(file)
    const base = open(text, file)
    const runs = EDITS.map((edit) => {
      const edited = edit.apply(base)
      return { edit, edited, out: attempt(edited, base) }
    })
    loaded = { text, base, compiles: compileCheck(text, file) === null, runs }
    cache.set(file, loaded)
  }
  return loaded
}

/**
The whole file a save with raw mode off writes for the fixture as it was opened.
*/
const regenerated = (file: string): string =>
  generatePlugin({ ...load(file).base, importedFrom: file })

const HEADER_EDITS = new Set([
  'meta-description',
  'meta-version',
  'param-added',
  'param-removed',
  'param-default',
  'command-added',
  'command-arg-added'
])

/**
The parsed file and its main block's text with LF line ends; undefined for a file without one.
*/
function mainBlockOf(file: string): { base: PluginDefinition; lf: string } | undefined {
  const { text, base } = load(file)
  const main = mainBlock(text)
  return main === undefined ? undefined : { base, lf: bodyOf(text, main).replaceAll('\r\n', '\n') }
}

// A CRLF file holds a line feed without its carriage return
const hasBareLf = (text: string): boolean => /(?:^|[^\r])\n/.test(text)

/**
Problems with the scaffold a save wrote for each added name; empty when each appears once and a
second save keeps it.
*/
function scaffoldProblems(run: Run, base: PluginDefinition, file: string, out: string): string[] {
  const problems: string[] = []
  for (const name of addedNames(run.edited, base)) {
    const once = count(codeOf(out), name)
    const reopened = open(out, file)
    const again = attempt(reopened, reopened)
    if (once !== 1) {
      problems.push(`${run.edit.name}: scaffold for ${name} appears ${String(once)} times`)
    }
    if (again !== null && count(codeOf(again), name) !== once) {
      problems.push(`${run.edit.name}: second save changes the scaffold for ${name}`)
    }
  }
  return problems
}

// Compares two parses without the generated ids and the raw source
const strip = (plugin: PluginDefinition): string =>
  JSON.stringify(plugin, (key, value: unknown) =>
    key === 'id' || key === 'rawSource' ? undefined : value
  )

/**
Problems found for one property; empty when it holds.
*/
const PROPERTIES: Record<PropertyName, (file: string) => string[]> = {
  unedited: (file) => {
    const { text, base, compiles } = load(file)
    if (!compiles) return []
    return attempt(base, base) === text ? [] : ['save(open(F)) differs from F']
  },

  revert: (file) => {
    const { text, base, compiles, runs } = load(file)
    if (!compiles) return []
    const problems: string[] = []
    for (const { edit, edited } of runs) {
      const reverted: PluginDefinition = { ...edited }
      for (const key of touched(edited, base)) {
        Object.assign(reverted, { [key]: structuredClone(base[key]) })
      }
      if (attempt(reverted, base) !== text) problems.push(`${edit.name} then reverted differs`)
    }
    return problems
  },

  'edited-regions': (file) => {
    const { text, base, runs } = load(file)
    const main = mainBlock(text)
    const problems: string[] = []
    for (const { edit, edited, out } of runs) {
      const isChanged = touched(edited, base).length > 0
      if (isChanged && main === undefined && HEADER_EDITS.has(edit.name)) {
        if (out !== null)
          problems.push(`${edit.name}: header edit without a main block not refused`)
        continue
      }
      if (out === null) {
        problems.push(`${edit.name}: refused`)
        continue
      }
      const allowedIn = (t: string): Block[] => {
        if (!isChanged) return []
        if (edit.name === 'struct-field-added') {
          const block = structBlock(t, base.structs.at(0)?.name ?? '')
          return block === undefined ? [] : [block]
        }
        const m = mainBlock(t)
        return m === undefined ? [] : [m]
      }
      const before = cut(text, allowedIn(text))
      const after = cut(out, allowedIn(out))
      if (before === after) continue
      const names = addedNames(edited, base)
      const inserted = insertion(before, after)
      const isScaffold =
        (edit.name === 'param-added' || edit.name === 'command-added') &&
        inserted !== null &&
        names.some((n) => inserted.includes(n))
      if (!isScaffold) problems.push(`${edit.name}: bytes outside the allowed blocks changed`)
    }
    return problems
  },

  encoding: (file) => {
    const { text, runs } = load(file)
    const isCrlf = text.includes('\r\n')
    const isBom = text.startsWith(BOM)
    const problems: string[] = []
    for (const { edit, out } of runs) {
      if (out === null) continue
      if (isCrlf && hasBareLf(out)) problems.push(`${edit.name}: bare LF in a CRLF file`)
      if (!isCrlf && out.includes('\r')) problems.push(`${edit.name}: CR in an LF file`)
      if (isBom && !out.startsWith(BOM)) problems.push(`${edit.name}: BOM lost`)
    }
    return problems
  },

  idempotent: (file) => {
    const problems: string[] = []
    for (const { edit, out } of load(file).runs) {
      if (out === null) continue
      const reopened = open(out, file)
      if (attempt(reopened, reopened) !== out) problems.push(`${edit.name}: second save differs`)
    }
    return problems
  },

  'scaffold-once': (file) => {
    const { text, base, runs } = load(file)
    const problems: string[] = []
    const present = [...base.parameters.map((p) => p.name), ...base.commands.map((c) => c.name)]
    for (const run of runs) {
      const { edit, out } = run
      if (out === null) continue
      for (const name of present) {
        if (count(codeOf(out), name) !== count(codeOf(text), name)) {
          problems.push(`${edit.name}: code mentions ${name} a different number of times`)
        }
      }
      problems.push(...scaffoldProblems(run, base, file, out))
    }
    return problems
  },

  'no-structural-fallback': (file) => {
    const { text, base } = load(file)
    if (headers(text).some((b) => b.lang === '')) return []
    return attempt(base, base) === text ? [] : ['unedited output differs from F']
  },

  'lf-twin': (file) => {
    if (file !== CRLF_TWIN) return []
    const crlf = open(read(CRLF_TWIN), LF_TWIN)
    Object.assign(crlf, {
      codeBody: crlf.codeBody?.replaceAll('\r\n', '\n'),
      customCode: crlf.customCode?.replaceAll('\r\n', '\n')
    })
    return strip(crlf) === strip(open(read(LF_TWIN), LF_TWIN)) ? [] : ['parse differs from LF twin']
  },

  'main-block-by-rule': (file) => {
    const block = mainBlockOf(file)
    if (block === undefined) return []
    const { base, lf } = block
    const problems: string[] = []
    const description = /@plugindesc (.*)/.exec(lf)?.[1] ?? ''
    if (base.meta.description !== description) problems.push('description not from main block')
    const names = lf
      .matchAll(/@param (\S+)/g)
      .map((m) => m.at(1))
      .toArray()
    if (JSON.stringify(base.parameters.map((p) => p.name)) !== JSON.stringify(names)) {
      problems.push('parameter names not from main block')
    }
    // Names alone match in every language block; labels tell which block was read.
    for (const m of lf.matchAll(/@param (\S+)(\s[\s\S]*?)?(?=@param\s|@command\s|\*\/)/g)) {
      const name = m.at(1) ?? ''
      const label = /@text (.*)/.exec(m.at(2) ?? '')?.[1]
      const param = base.parameters.find((p) => p.name === name)
      if (label !== undefined && param !== undefined && param.text !== label) {
        problems.push(`parameter ${name} text not from main block`)
      }
    }
    return problems
  },

  'command-text': (file) => {
    const block = mainBlockOf(file)
    if (block === undefined) return []
    const { base, lf } = block
    const problems: string[] = []
    for (const m of lf.matchAll(/@command (\S+)(\s[\s\S]*?)?(?=@command\s|@param\s|\*\/)/g)) {
      const name = m.at(1) ?? ''
      const head = (m.at(2) ?? '').split(/@arg\s/, 1).at(0) ?? ''
      const expectedText = /@text (.*)/.exec(head)?.[1] ?? name
      const expectedDesc = /@desc (.*)/.exec(head)?.[1]
      const command = base.commands.find((c) => c.name === name)
      if (command === undefined) problems.push(`command ${name} not read`)
      else if (command.text !== expectedText) problems.push(`command ${name} text`)
      else if (expectedDesc !== undefined && command.desc !== expectedDesc) {
        problems.push(`command ${name} desc`)
      }
    }
    return problems
  },

  'code-body': (file) => {
    const { text, base } = load(file)
    return (base.codeBody ?? '').trim() ===
      codeOf(text)
        .replace(/^\u{FEFF}/u, '')
        .trim()
      ? []
      : ['codeBody is not the text outside the blocks']
  },

  'raw-off-compiles': (file) => {
    const { base, compiles } = load(file)
    if (!compiles) return []
    const out = regenerated(file)
    const problem = compileCheck(out, file)
    if (problem !== null) {
      return [`raw-off save does not compile: ${problem.message} (line ${String(problem.line)})`]
    }
    const written = new Set(out.split('\n').map((line) => line.trim()))
    const missing = (base.customCode ?? '')
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line !== '' && !written.has(line))
    return missing === undefined ? [] : [`raw-off save leaves out the kept line: ${missing}`]
  }
}

const FAILS_TODAY = 'fails today'

// A listed pair passes while it fails; an unlisted pair passes with no problems
const outcome = (problems: string[], isListed: boolean): string[] | string =>
  isListed && problems.length > 0 ? FAILS_TODAY : problems

const CASES = FIXTURES.flatMap((file) =>
  NAMES.map((property): [string, string, PropertyName, boolean] => {
    const isListed = KNOWN_FAILING[file]?.includes(property) ?? false
    return [`${property}: ${file}${isListed ? ' (fails today)' : ''}`, file, property, isListed]
  })
)

describe('round trip of imported plugins', () => {
  it.each(CASES)('%s', (_title, file, property, isListed) => {
    expect(outcome(PROPERTIES[property](file), isListed)).toStrictEqual(isListed ? FAILS_TODAY : [])
  })

  it('covers every fixture and lists only real pairs', () => {
    const characterized = Object.values(KNOWN_FAILING).flat().length
    const compiling = FIXTURES.filter((f) => load(f).compiles).length
    process.stdout.write(
      `round-trip: fixtures ${String(FIXTURES.length)}, edits ${String(EDITS.length)}, ` +
        `cases ${String(FIXTURES.length * NAMES.length)}; characterized ${String(characterized)}\n` +
        `round-trip: unedited over ${String(compiling)} compiling fixtures\n`
    )

    expect(FIXTURES.length).toBeGreaterThan(0)
    expect(Object.keys(KNOWN_FAILING).filter((f) => !FIXTURES.includes(f))).toStrictEqual([])
  })
})

// ---- Saving with raw mode off ----

const linesEqualTo = (text: string, line: string): number =>
  text.split('\n').filter((candidate) => candidate.trim() === line).length

describe('saving an imported plugin with raw mode off', () => {
  it('closes the code block once for a file that starts with a licence notice', () => {
    const file = 'Fixture_HandWritten.js'
    const out = regenerated(file)

    expect({
      problem: compileCheck(out, file),
      updates: count(out, 'Scene_Map.prototype.update = function() {'),
      closes: linesEqualTo(out, '})();')
    }).toStrictEqual({ problem: null, updates: 1, closes: 1 })
  })

  it('reads the parameters once for a file that ends with its last command', () => {
    const file = 'Fixture_Bom.js'
    const out = regenerated(file)

    expect({
      problem: compileCheck(out, file),
      reads: count(out, 'PluginManager.parameters(')
    }).toStrictEqual({ problem: null, reads: 1 })
  })

  it.each([
    ['is called through .call(this)', '(function () {', '}).call(this);'],
    ['is called behind a !', '!function () {', '}();'],
    ['is called inside its bracket', '(function () {', '}());'],
    ['is given values', '(function ($) {', '})(window);'],
    ['is async', '(async () => {', '})();'],
    ['has code after it', '(() => {', '})();\nlast();'],
    ['has another function after it', '(() => {', '})();\n(() => {\n  last();\n})();']
  ])('writes each statement once when the function around the code %s', (_what, start, end) => {
    const file = 'Wrapped.js'
    const source = [
      '/*:\n * @target MZ\n * @plugindesc Wrapped\n * @param speed\n * @command heal\n */',
      start,
      "  const params = PluginManager.parameters('Wrapped');",
      "  PluginManager.registerCommand('Wrapped', 'heal', () => { gain(); });",
      '  after();',
      end,
      ''
    ].join('\n')

    for (const text of [source, source.replaceAll('\n', '\r\n')]) {
      const out = generatePlugin({ ...open(text, file), importedFrom: file })

      expect({
        problem: compileCheck(out, file),
        reads: count(out, 'PluginManager.parameters('),
        after: count(out, 'after();'),
        last: count(out, 'last();'),
        reopened: open(out, file).customCode?.includes('after();')
      }).toStrictEqual({
        problem: null,
        reads: 1,
        after: 1,
        last: count(source, 'last();'),
        reopened: true
      })
    }
  })
})

describe('saving an imported plugin with raw mode off after its last command held a comment', () => {
  it('reads the parameters once for a file with an apostrophe in a comment of its last command', () => {
    const file = 'Commented.js'
    const source = [
      '/*:\n * @target MZ\n * @plugindesc Commented\n * @param speed\n * @command heal\n */',
      '(() => {',
      "  const params = PluginManager.parameters('Commented');",
      "  PluginManager.registerCommand('Commented', 'heal', () => {",
      "    // don't heal twice",
      '    gain();',
      '  });',
      '  after();',
      '  last();',
      '})();',
      ''
    ].join('\n')
    const saved = [source, source.replaceAll('\n', '\r\n')].map((text) => {
      const out = generatePlugin({ ...open(text, file), importedFrom: file })
      return {
        problem: compileCheck(out, file),
        reads: count(out, 'const params = '),
        commands: count(out, 'PluginManager.registerCommand('),
        after: count(out, 'after();'),
        last: count(out, 'last();')
      }
    })
    const once = { problem: null, reads: 1, commands: 1, after: 1, last: 1 }

    expect(saved).toStrictEqual([once, once])
  })
})

describe('saving an imported plugin with raw mode off after its last command stood in a block', () => {
  const FILE = 'Nested.js'
  const HEAL = "PluginManager.registerCommand('Nested', 'heal', () => { gain(); });"
  const HURT = "PluginManager.registerCommand('Nested', 'hurt', () => { lose(); });"
  // Counts the registrations and the statements run; `T` is there before the plugin
  const COUNTERS =
    'var T = {}; var log = []; var ran = (name) => { log.push(name) };\n' +
    'PluginManager.registerCommand = (plugin, name) => { log.push(name) };\n'

  /**
  What the saved file does as it loads, and the error that stops it.
  */
  function runSaved(code: string): { threw: string | null; log: string } {
    const header = '/*:\n * @target MZ\n * @plugindesc x\n * @command heal\n * @command hurt\n */\n'
    const plugin = open(header + code, FILE)
    const { compileProblem, threw, context } = evaluatePlugin(
      COUNTERS + generatePlugin({ ...plugin, importedFrom: FILE }),
      { mode: 'generator', filename: FILE }
    )
    return { threw: compileProblem?.message ?? threw, log: String(context?.['log']) }
  }

  it.each([
    ['a function', `function registerAll() {\n  ${HEAL}\n}\nregisterAll();`, ''],
    ['a function with more code', `function f() {\n  ${HEAL}\n  ran('in');\n}\nf();`, 'in'],
    ['a method', `T.f = function () {\n  ${HEAL}\n};\nT.f();\nran('end');`, 'end'],
    ['a class', `class T {\n  static f() {\n    ${HEAL}\n    ran('in');\n  }\n}\nT.f();`, 'in'],
    ['an arrow function', `const f = () => {\n  ${HEAL}\n};\nf();\nran('end');`, 'end'],
    ['if', `if (true) {\n  ${HEAL}\n  ran('in');\n}\nran('end');`, 'in,end'],
    ['if with else', `if (false) {\n  ${HEAL}\n} else {\n  ran('else');\n}`, 'else'],
    ['else', `if (true) {\n  ran('if');\n} else {\n  ${HEAL}\n}`, 'if'],
    ['try', `try {\n  ${HEAL}\n  ran('in');\n} catch (e) {\n  ran('catch');\n}`, 'in'],
    ['two blocks', `if (true) {\n  if (true) {\n    ${HEAL}\n  }\n  ran('in');\n}`, 'in'],
    ['a function with two commands', `function f() {\n  ${HURT}\n  ${HEAL}\n}\nf();`, '']
  ])('runs each statement once when it stood in %s', (_what, code, ran) => {
    const wrapped = [code, `(() => {\n${code}\n})();`, `(function ($) {\n${code}\n})(1);`]
    const saved = [...wrapped, ...wrapped.map((text) => text.replaceAll('\n', '\r\n'))].map(
      (text) => runSaved(text)
    )
    const log = ['heal', 'hurt', ...(ran === '' ? [] : [ran])].join(',')

    expect(saved).toStrictEqual(saved.map(() => ({ threw: null, log })))
  })
})

// ---- The plugin version ----

const PLUGIN_CODE = ['(() => {', "  PluginManager.parameters('Versioned');", '})();', '']
const VERSIONED = [
  '/*:',
  ' * @target MZ',
  ' * @plugindesc Has a version',
  ' * @author Example Author',
  ' * @version 3.0',
  ' */',
  ...PLUGIN_CODE
].join('\n')
const VERSION_FIRST = [
  '/*:',
  ' * @version 3.0',
  ' * @target MZ',
  ' * @plugindesc Version above the other tags',
  ' */',
  ...PLUGIN_CODE
].join('\n')
const JA_BLOCK = ['/*:ja', ' * @plugindesc バージョンなし', ' */'].join('\n')
const UNVERSIONED = [
  '/*:',
  ' * @target MZ',
  ' * @plugindesc No version',
  ' */',
  JA_BLOCK,
  ...PLUGIN_CODE
].join('\n')

const versionLines = (text: string): string[] =>
  text.split('\n').filter((line) => /^\s*\*\s*@version(?!\S)/.test(line))

function generatorDefinition(name: string): PluginDefinition {
  const entry = GENERATOR_ENTRIES.find((candidate) => candidate.name === name)
  if (entry === undefined) throw new Error(`no generator entry ${name}`)
  return entry.def
}

/**
The file saved after `change`, and the version read back from it.
*/
function savedAfter(
  source: string,
  change: (plugin: PluginDefinition) => void
): { out: string; version: string } {
  const opened = open(source, 'Versioned.js')
  const edited = structuredClone(opened)
  change(edited)
  const out = save(edited, opened)
  return { out, version: open(out, 'Versioned.js').meta.version }
}

describe('the plugin version', () => {
  it('reads back the version a generated plugin writes', () => {
    const code = generatePlugin(generatorDefinition('meta-version'))

    expect(versionLines(code)).toStrictEqual([' * @version 2.5.0'])
    expect(PluginParser.parsePlugin(code, 'Fixture_Rows.js').meta.version).toBe('2.5.0')
  })

  it('reads the default version from a file without the tag', () => {
    expect(open(UNVERSIONED, 'Versioned.js').meta.version).toBe('1.0.0')
  })

  it('writes an unedited file with a version back byte for byte', () => {
    const opened = open(VERSIONED, 'Versioned.js')

    expect(opened.meta.version).toBe('3.0')
    expect(save(opened, opened)).toBe(VERSIONED)
  })

  it.each([
    ['after the author', VERSIONED],
    ['above the other tags', VERSION_FIRST]
  ])('keeps a version line written %s when the description is edited', (_where, source) => {
    const { out, version } = savedAfter(source, (plugin) => {
      plugin.meta.description = 'Edited description'
    })

    expect(versionLines(out)).toStrictEqual([' * @version 3.0'])
    expect(version).toBe('3.0')
  })

  it('adds no version line to a file without one when the description is edited', () => {
    const { out } = savedAfter(UNVERSIONED, (plugin) => {
      plugin.meta.description = 'Edited description'
    })

    expect(versionLines(out)).toStrictEqual([])
  })

  it('writes the version line when the version is edited, and none into a translated block', () => {
    const { out, version } = savedAfter(UNVERSIONED, (plugin) => {
      plugin.meta.version = '2.0.0'
    })

    expect(versionLines(out)).toStrictEqual([' * @version 2.0.0'])
    expect(version).toBe('2.0.0')
    expect(out).toContain(`\n${JA_BLOCK}\n`)
  })
})
