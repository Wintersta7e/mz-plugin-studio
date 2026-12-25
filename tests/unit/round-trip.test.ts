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
  // The studio's own function and parameter read, and those of the file inside it
  it('closes the code block once for a file that starts with a licence notice', () => {
    const file = 'Fixture_HandWritten.js'
    const out = regenerated(file)

    expect({
      problem: compileCheck(out, file),
      updates: count(out, 'Scene_Map.prototype.update = function() {'),
      closes: linesEqualTo(out, '})();')
    }).toStrictEqual({ problem: null, updates: 1, closes: 2 })
  })

  it('reads the parameters once for a file that ends with its last command', () => {
    const file = 'Fixture_Bom.js'
    const out = regenerated(file)

    expect({
      problem: compileCheck(out, file),
      reads: count(out, 'PluginManager.parameters(')
    }).toStrictEqual({ problem: null, reads: 2 })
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
        reads: 2,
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
    const once = { problem: null, reads: 2, commands: 1, after: 1, last: 1 }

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
    ['a function', `function registerAll() {\n  ${HEAL}\n}\nregisterAll();`, 'heal'],
    ['a function with more code', `function f() {\n  ${HEAL}\n  ran('in');\n}\nf();`, 'heal,in'],
    ['a method', `T.f = function () {\n  ${HEAL}\n};\nT.f();\nran('end');`, 'heal,end'],
    [
      'a class',
      `class T {\n  static f() {\n    ${HEAL}\n    ran('in');\n  }\n}\nT.f();`,
      'heal,in'
    ],
    ['an arrow function', `const f = () => {\n  ${HEAL}\n};\nf();\nran('end');`, 'heal,end'],
    ['if', `if (true) {\n  ${HEAL}\n  ran('in');\n}\nran('end');`, 'heal,in,end'],
    ['if with else', `if (false) {\n  ${HEAL}\n} else {\n  ran('else');\n}`, 'else'],
    ['else', `if (true) {\n  ran('if');\n} else {\n  ${HEAL}\n}`, 'if'],
    ['try', `try {\n  ${HEAL}\n  ran('in');\n} catch (e) {\n  ran('catch');\n}`, 'heal,in'],
    ['two blocks', `if (true) {\n  if (true) {\n    ${HEAL}\n  }\n  ran('in');\n}`, 'heal,in'],
    ['a function with two commands', `function f() {\n  ${HURT}\n  ${HEAL}\n}\nf();`, 'heal']
  ])('runs each statement once when it stood in %s', (_what, code, ran) => {
    const wrapped = [code, `(() => {\n${code}\n})();`, `(function ($) {\n${code}\n})(1);`]
    const saved = [...wrapped, ...wrapped.map((text) => text.replaceAll('\n', '\r\n'))].map(
      (text) => runSaved(text)
    )
    const log = `hurt,${ran}`

    expect(saved).toStrictEqual(saved.map(() => ({ threw: null, log })))
  })
})

// ---- What a plugin does after a save with raw mode off ----

const ACTS_HEADER = [
  '/*:',
  ' * @target MZ',
  ' * @plugindesc Acts',
  ' * @param speed',
  ' * @type number',
  ' * @default 5',
  ' * @command heal',
  ' * @arg id',
  ' */',
  ''
].join('\n')
// `T` is an engine class; what runs is logged, and a command registered twice is the last one
const ACTS_ENGINE = [
  'var log = [];',
  'var commands = {};',
  'var ran = (...what) => { log.push(what.join(" ")) };',
  'class T { start() { ran("engine start") } }',
  'var Utils = { RPGMAKER_NAME: "MZ" };',
  'var Graphics = { width: 816 };',
  'PluginManager.parameters = () => ({ speed: "3" });',
  'PluginManager.registerCommand = (plugin, name, run) => { commands[plugin + "/" + name] = run };',
  ''
].join('\n')
// The game: it starts, then calls every command registered
const ACTS_GAME = [
  '',
  'new T().start();',
  'for (const key of Object.keys(commands).sort()) { ran(key); commands[key]({ id: "7" }) }'
].join('\n')

/**
What a plugin's file does in the game: what ran, and the error that stops it.
*/
function acts(file: string): { threw: string | null; log: string } {
  const { compileProblem, threw, context } = evaluatePlugin(ACTS_ENGINE + file + ACTS_GAME, {
    mode: 'generator',
    filename: 'Acts.js'
  })
  return { threw: compileProblem?.message ?? threw, log: String(context?.['log']) }
}

const HEAL_ACTS =
  "PluginManager.registerCommand('Acts', 'heal', (args) => { ran('heals', args.id); });"
const HOOK_ACTS =
  "const _start = T.prototype.start;\nT.prototype.start = function () { _start.call(this); ran('hook'); };"

describe('a save with raw mode off leaves a plugin doing what its file does', () => {
  it.each([
    [
      'a namespace before the wrapper',
      `var Demo = Demo || {};\n(function () {\n${HEAL_ACTS}\nDemo.pub = 1;\nran(Demo.pub);\n})();`
    ],
    [
      'a namespace given to the wrapper',
      `var Demo;\n(function (Demo) {\n${HEAL_ACTS}\nDemo.pub = 1;\nran(Demo.pub);\n})(Demo || (Demo = {}));`
    ],
    [
      'parameters read under another name',
      `var Imported = 1;\n(() => {\nvar parameters = PluginManager.parameters('Acts');\nvar a = parameters['speed'];\n${HEAL_ACTS}\nran(a);\n})();`
    ],
    [
      'a value set before the command',
      `(function ($) {\nconst a = $;\n${HEAL_ACTS}\nran(a);\n})(2);`
    ],
    [
      'hooks before the command',
      `var Imported = 1;\n(function () {\n${HOOK_ACTS}\n${HEAL_ACTS}\n})();`
    ],
    [
      'a name without a value',
      `let ready;\nfunction reg() {\n${HEAL_ACTS}\nready = 1;\n}\nreg();\nran(ready);`
    ],
    [
      'names taken from an object',
      `const { width } = Graphics;\nfunction reg() {\n${HEAL_ACTS}\nran(width);\n}\nreg();`
    ],
    [
      'a name used in a template literal',
      `const label = 'x';\nfunction reg() {\n${HEAL_ACTS}\nran(\`\${label}\`);\n}\nreg();`
    ],
    [
      'an arrow function used after the block',
      `const setup = () => ran('setup');\nfunction reg() {\n${HEAL_ACTS}\n}\nreg();\nsetup();`
    ],
    [
      'an alias used after the block',
      `const _start = T.prototype.start;\nfunction reg() {\n${HEAL_ACTS}\n}\nreg();\nT.prototype.start = function () { _start.call(this); ran('after'); };`
    ],
    [
      'a hook in the condition of the command',
      `(() => {\nif (Utils.RPGMAKER_NAME === 'MZ') {\n${HOOK_ACTS}\n${HEAL_ACTS}\n}\n})();`
    ],
    [
      'handlers registered in a loop',
      "(() => {\nconst handlers = { heal: ({ id }) => ran('loop', id) };\nfor (const [name, run] of Object.entries(handlers)) {\nPluginManager.registerCommand('Acts', name, run);\n}\n})();"
    ],
    [
      'functions beside a command at the top level',
      `function gain(id) { ran('gains', id) }\nPluginManager.registerCommand('Acts', 'heal', ({ id }) => { gain(id); });`
    ],
    [
      'a handler without braces',
      "!function () {\nconst params = PluginManager.parameters('Acts');\nPluginManager.registerCommand('Acts', 'heal', args => ran(params['speed'], args.id))\n}();"
    ],
    [
      'the name of the plugin in a constant of its own',
      "(() => {\n'use strict';\nconst pluginName = 'Acts';\nPluginManager.registerCommand(pluginName, 'heal', (args) => { ran('own', args.id); });\n})();"
    ]
  ])('with %s', (_what, code) => {
    const file = ACTS_HEADER + code
    const original = acts(file)

    expect(original.threw).toBeNull()

    for (const text of [file, file.replaceAll('\n', '\r\n')]) {
      const opened = open(text, 'Acts.js')
      const saved = generatePlugin(opened)
      const again = generatePlugin(open(saved, 'Acts.js'))

      expect(opened.customCode).toBe(opened.codeBody)
      expect(acts(saved)).toStrictEqual(original)
      expect(again).toBe(saved)
    }
  })
})

// The lines of version 1.6, whose default is read with `||` and whose name is written out
const STUDIO_1_6 = [
  '(() => {',
  "    'use strict';",
  '',
  "    const PLUGIN_NAME = 'Acts';",
  '',
  '    // Parse plugin parameters',
  '    const params = PluginManager.parameters(PLUGIN_NAME);',
  '',
  "    const speed = Number(params['speed'] || 5);",
  '',
  '    // Register plugin commands',
  '',
  "    PluginManager.registerCommand(PLUGIN_NAME, 'heal', function(args) {",
  "        const id = args['id'] || '';",
  '',
  '        // TODO: Implement command logic',
  '        // Parsed args available as: id',
  '    });',
  '',
  '    // ========== Custom Plugin Code ==========',
  '',
  '    if (speed) {',
  '      ran(speed);',
  '    }',
  '',
  '',
  '})();'
].join('\n')
const STUDIO_OWN = '\nif (speed) {\n  ran(speed);\n}\n'

// The command the studio registers for the header, which does nothing yet
const HEAL_STUB = "PluginManager.registerCommand('Acts', 'heal', () => {});"

// A struct whose name no struct block can have is read as a comment in the code
const READABLE_ENTRIES = GENERATOR_ENTRIES.filter(({ def }) =>
  def.structs.every(({ name }) => /^\w+$/.test(name))
).map(({ name, def }): [string, PluginDefinition] => [name, def])

const SPEED = {
  id: 'p',
  name: 'speed',
  text: 'speed',
  desc: '',
  type: 'number',
  default: 5
} as const

const ownCode = (code: string): string | undefined =>
  open(ACTS_HEADER + code, 'Acts.js').customCode?.replaceAll('\r\n', '\n')

describe('opening a file the studio wrote', () => {
  it('gives only the code below its marker, and a save writes the same file again', () => {
    const saved = generatePlugin(open(ACTS_HEADER + STUDIO_1_6, 'Acts.js'))

    expect(ownCode(STUDIO_1_6)).toBe(STUDIO_OWN)
    expect(ownCode(STUDIO_1_6.replaceAll('\n', '\r\n'))).toBe(STUDIO_OWN)
    expect(open(saved, 'Acts.js').customCode).toBe(STUDIO_OWN)
    expect(generatePlugin(open(saved, 'Acts.js'))).toBe(saved)
  })

  it.each(READABLE_ENTRIES)('writes the generated plugin %s again as it was', (_name, plugin) => {
    const file = generatePlugin(plugin)
    const { customCode } = open(file, `${plugin.meta.name}.js`)
    const own = plugin.customCode ?? ''

    expect(customCode).toBe(own.trim() === '' ? '' : own)
    expect(generatePlugin(Object.assign({}, plugin, { customCode }))).toBe(file)
  })

  it.each([
    ['a filled command', '        // TODO: Implement command logic', '        ran(id);'],
    ['a statement above the marker', '    // Register plugin commands', '    ran();\n'],
    ['a changed parameter read', "Number(params['speed'] || 5)", "Number(params['speed']) * 2"],
    ['a renamed parameter constant', 'const speed =', 'const fast ='],
    ['a fallback of its own', "params['speed'] || 5", "params['speed'] || Graphics.boxWidth"],
    ['a read of another key', "params['speed']", "params['Speed (px)']"],
    ['a comment before the function', '(() => {', '// Mine\n(() => {'],
    ['code after the function', '\n})();', '\n})();\nran();'],
    ['another marker', '// ========== Custom Plugin Code ==========', '// Custom code']
  ])('gives all of the code with %s', (_what, line, own) => {
    const code = STUDIO_1_6.replace(line, () => own)

    expect(code).not.toBe(STUDIO_1_6)
    expect(ownCode(code)).toBe(code)
  })

  it('gives all of the code when its header has other parameters', () => {
    const header = ACTS_HEADER.replace('@param speed', '@param pace')

    expect(open(header + STUDIO_1_6, 'Acts.js').customCode).toBe(STUDIO_1_6)
  })

  it.each([
    ['a template literal', '  const text = `one\n  two\n\n   \n\tthree`;\n  ran(text);'],
    [
      'a string continued with a backslash',
      "  const text = 'one\\\n  two\\\n   \\\n';\n  ran(text);"
    ],
    [
      'code and a template literal inside one',
      '  const text = `one\n${[1, 2]\n  .map((n) => `\n  ${n}\n `)\n  .join()}\n  two`;\n  ran(text);'
    ]
  ])('leaves the lines inside %s as they are', (_what, own) => {
    for (const customCode of [own, own.replaceAll('\n', '\r\n')]) {
      const plugin = { ...open(ACTS_HEADER + STUDIO_1_6, 'Acts.js'), customCode }
      const saved = generatePlugin(plugin)
      const again = open(saved, 'Acts.js')

      expect(acts(saved)).toStrictEqual(
        acts(`${ACTS_HEADER}(() => {\n${customCode}\n})();\n${HEAL_STUB}`)
      )
      expect(again.customCode).toBe(customCode)
      expect(generatePlugin(again)).toBe(saved)
    }
  })

  it('keeps the spaces an older version put into a text', () => {
    const file = STUDIO_1_6.replace('ran(speed);', 'ran(`a\n    b`);')

    expect(ownCode(file)).toBe(STUDIO_OWN.replace('ran(speed);', 'ran(`a\n    b`);'))
  })

  it('keeps a command added in raw mode', () => {
    const opened = open(ACTS_HEADER + STUDIO_1_6, 'Acts.js')
    const hurt = { id: 'c', name: 'hurt', text: 'hurt', desc: '', args: [] }
    const file = save({ ...opened, commands: [...opened.commands, hurt] }, opened)
    const saved = generatePlugin(open(file, 'Acts.js'))

    expect(count(saved, "registerCommand(PLUGIN_NAME, 'hurt'")).toBe(1)
    expect(acts(saved)).toStrictEqual(acts(file))
  })
})

describe('the lines the studio writes around the code of a file', () => {
  it.each([
    ['another number to fall back on', '|| 5)', '|| -1.5e+21)'],
    ['another name', "PLUGIN_NAME = 'Acts'", "PLUGIN_NAME = 'Core'"],
    ['another command in a stub', "PLUGIN_NAME, 'heal'", "PLUGIN_NAME, 'cure'"],
    ['more after the arguments', 'available as: id', 'available as: id, in tiles']
  ])('gives only the code below its marker with %s', (_what, line, other) => {
    const code = STUDIO_1_6.replace(line, () => other)

    expect(code).not.toBe(STUDIO_1_6)
    expect(ownCode(code)).toBe(STUDIO_OWN)
  })

  it.each([
    ['that had parameters', [SPEED], 'ran(1 + speed);', '13'],
    ['that had none', [], 'ran(1);', '1']
  ])(
    'gives only its own code after parameters were added in raw mode to one %s',
    (_what, had, own, ran) => {
      let file = generatePlugin({
        ...open(ACTS_HEADER, 'Acts.js'),
        parameters: had,
        customCode: own
      })
      for (const name of ['power', "it's", 'a\\b']) {
        const opened = open(file, 'Acts.js')
        const parameter = { ...SPEED, name, type: 'string' as const, default: '2' }
        file = save({ ...opened, parameters: [...opened.parameters, parameter] }, opened)

        expect(open(file, 'Acts.js').customCode).toBe(own)
        expect(open(file.replaceAll('\n', '\r\n'), 'Acts.js').customCode).toBe(own)
      }

      const opened = open(file, 'Acts.js')
      const parameters = opened.parameters.map((parameter) => ({
        ...parameter,
        type: parameter.type === 'number' ? ('string' as const) : ('number' as const)
      }))
      const saved = generatePlugin({ ...opened, parameters })

      expect(count(saved, "const power = Number(params['power'] || 2);")).toBe(1)
      expect(count(saved, "params['power']")).toBe(1)
      expect(acts(saved).log.split(',')).toContain(ran)
    }
  )

  it('gives only its own code after version 1.6 declared everything twice in raw mode', () => {
    const [start, added, end] = [
      "'use strict';\n",
      "    // --- New parameters (added by MZ Plugin Studio) ---\n    const speed = Number(params['speed'] || 5);\n    // --- End new parameters ---\n",
      '    const params = PluginManager.parameters(PLUGIN_NAME);\n'
    ]
    const parsing = STUDIO_1_6.slice(
      STUDIO_1_6.indexOf('    // Parse'),
      STUDIO_1_6.indexOf('    // Register')
    )
    const without = STUDIO_1_6.replace(parsing, '')
    const name = "\n    const PLUGIN_NAME = 'Acts';\n"

    expect(ownCode(STUDIO_1_6.replace(end, () => `${end}\n${added}`))).toBe(STUDIO_OWN)
    expect(ownCode(without.replace(start, () => start + name + end + added))).toBe(STUDIO_OWN)
  })

  it('writes the same file again when a default holds a declaration', () => {
    const file = generatePlugin({
      ...open(ACTS_HEADER + STUDIO_1_6, 'Acts.js'),
      parameters: [{ ...SPEED, type: 'note', default: 'const a = 1;\nreturn a;' }]
    })
    const once = generatePlugin(open(file, 'Acts.js'))

    expect(open(file, 'Acts.js').customCode).toBe(STUDIO_OWN)
    expect(once).toBe(file)
    expect(generatePlugin(open(once, 'Acts.js'))).toBe(file)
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
