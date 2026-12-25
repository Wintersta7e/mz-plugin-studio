// Tests for scripts/ci-policy.mjs, run as a child process against synthetic inputs
import { afterEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { RELAY_OUTPUT, RELAY_SOURCE } from '../../scripts/compile-relay.mjs'
import { ownImportScanners } from '../helpers/import-scanners'
import type { ExitStatus } from '../helpers/exit-status'

const SCRIPT = path.resolve('scripts/ci-policy.mjs')
const RELAY = path.posix.basename(RELAY_OUTPUT)
const RELAY_CODE = path.posix.basename(RELAY_SOURCE)

// A file the archive lists but keeps beside itself
class Unpacked {
  readonly size: number

  constructor(size: number) {
    this.size = size
  }
}

// Each file by its size, each folder by what it holds
interface AsarTree {
  [name: string]: number | Unpacked | AsarTree
}

function runPolicy(args: string[], cwd?: string): { status: ExitStatus; out: string } {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' })
  return { status: result.status, out: result.stdout + result.stderr }
}

function lines(out: string): string[] {
  return out.split(/\r?\n/)
}

function headerOf(tree: AsarTree, next: { offset: number }): { files: Record<string, unknown> } {
  const files: Record<string, unknown> = {}
  for (const [name, node] of Object.entries(tree)) {
    if (typeof node === 'number') {
      files[name] = { size: node, offset: String(next.offset) }
      next.offset += node
    } else if (node instanceof Unpacked) {
      files[name] = { size: node.size, unpacked: true }
    } else {
      files[name] = headerOf(node, next)
    }
  }
  return { files }
}

// Header only: u32le 4, header size H, H - 4, i32le JSON length, JSON padded to 4 bytes
function writeAsar(file: string, tree: AsarTree): void {
  const json = Buffer.from(JSON.stringify(headerOf(tree, { offset: 0 })))
  const size = 8 + Math.ceil(json.length / 4) * 4
  const buffer = Buffer.alloc(8 + size)
  buffer.writeUInt32LE(4, 0)
  buffer.writeUInt32LE(size, 4)
  buffer.writeUInt32LE(size - 4, 8)
  buffer.writeInt32LE(json.length, 12)
  json.copy(buffer, 16)
  writeFileSync(file, buffer)
}

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'ci-policy-'))
  temporaryDirectories.push(directory)
  return directory
}

function removeTemporaryDirectories(): void {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), content)
  }
}

// The one native module the app ships, as the packager lays it out
const NATIVE = 50
const LEVEL: AsarTree = {
  'index.js': 20,
  prebuilds: { 'linux-x64': { 'classic-level.node': new Unpacked(NATIVE) } }
}
const PREBUILDS = 'node_modules/classic-level/prebuilds'
const RENDERER = 300

const ALLOWED: AsarTree = {
  out: { main: { 'index.js': 1000 }, renderer: { 'index.html': RENDERER } },
  resources: { 'icon.png': 200 },
  node_modules: {
    '@scope': { a: { 'index.js': 30 } },
    b: { node_modules: { c: { 'index.js': 40 } } },
    'classic-level': LEVEL
  },
  'package.json': 5,
  LICENSE: 6,
  'THIRD_PARTY_LICENSES.md': 7
}

function checkAsar(tree: AsarTree): { status: ExitStatus; out: string } {
  const file = path.join(temporaryDirectory(), 'app.asar')
  writeAsar(file, tree)
  return runPolicy(['package', file])
}

// The allowed layout with these entries in the native module's package instead
const checkLevel = (level: AsarTree): ReturnType<typeof checkAsar> =>
  checkAsar({ ...ALLOWED, node_modules: { 'classic-level': level } })

// The allowed layout with this many bytes in node_modules/, or in out/
const checkModules = (size: number): ReturnType<typeof checkAsar> =>
  checkAsar({
    ...ALLOWED,
    node_modules: {
      x: { 'index.js': size - NATIVE },
      'classic-level': { prebuilds: LEVEL['prebuilds'] ?? {} }
    }
  })
const checkOut = (size: number): ReturnType<typeof checkAsar> =>
  checkAsar({
    ...ALLOWED,
    out: { main: { 'index.js': size - RENDERER }, renderer: { 'index.html': RENDERER } }
  })

describe('ci-policy package', () => {
  afterEach(removeTemporaryDirectories)

  it('accepts the allowed layout and reports its sizes and packages', () => {
    const { status, out } = checkAsar(ALLOWED)

    expect(lines(out).slice(1)).toStrictEqual([
      'entries 10; total 1658 bytes; out/ 1300 bytes (budget 14221312); node_modules/ 90 bytes packed, 50 bytes unpacked (budget 2097152)',
      'top-level: LICENSE, THIRD_PARTY_LICENSES.md, node_modules/, out/, package.json, resources/',
      'node_modules packages 4: @scope/a, b, c, classic-level',
      `native modules 1: ${PREBUILDS}/linux-x64/classic-level.node`,
      'renderer files 1',
      'ci-policy package: ok',
      ''
    ])
    expect(status).toBe(0)
  })

  it('rejects a top-level entry outside the allowed set', () => {
    const { status, out } = checkAsar({ ...ALLOWED, tests: { 'a.test.ts': 1 } })

    expect(lines(out)).toContain('FAIL disallowed top-level entry: tests/')
    expect(status).toBe(1)
  })

  it('rejects an allowed name of the wrong kind', () => {
    const { status, out } = checkAsar({ ...ALLOWED, out: 1 })

    expect(lines(out)).toContain('FAIL disallowed top-level entry: out')
    expect(status).toBe(1)
  })

  it('accepts node_modules at the budget and rejects one byte over', () => {
    const atBudget = checkModules(2_097_152)

    expect(atBudget.status).toBe(0)

    const over = checkModules(2_097_153)

    expect(lines(over.out)).toContain('FAIL node_modules/ 2097153 bytes > budget 2097152')
    expect(over.status).toBe(1)
  })

  it('accepts out at the budget and rejects one byte over', () => {
    const atBudget = checkOut(14_221_312)

    expect(atBudget.status).toBe(0)

    const over = checkOut(14_221_313)

    expect(lines(over.out)).toContain('FAIL out/ 14221313 bytes > budget 14221312')
    expect(over.status).toBe(1)
  })

  it('requires the third-party licence file', () => {
    const tree = Object.fromEntries(
      Object.entries(ALLOWED).filter(([name]) => name !== 'THIRD_PARTY_LICENSES.md')
    )
    const { status, out } = checkAsar(tree)

    expect(lines(out)).toContain('FAIL missing: THIRD_PARTY_LICENSES.md')
    expect(status).toBe(1)
  })

  it('fails an archive with no entries', () => {
    const { status, out } = checkAsar({})

    expect(lines(out)).toContain('FAIL 0 entries scanned')
    expect(status).toBe(1)
  })

  it('fails a file that is not an asar archive', () => {
    const file = path.join(temporaryDirectory(), 'app.asar')
    writeFileSync(file, Buffer.alloc(64, 0xff))
    const { status, out } = runPolicy(['package', file])

    expect(lines(out)).toContain('FAIL not an asar header')
    expect(status).toBe(1)
  })

  it('fails a path that does not exist', () => {
    const missing = path.join(temporaryDirectory(), 'missing.asar')
    const { status, out } = runPolicy(['package', missing])

    expect(lines(out)).toContain(`not found: ${missing}`)
    expect(status).toBe(1)
  })
})

describe('ci-policy package: what lies outside the archive', () => {
  afterEach(removeTemporaryDirectories)

  it.each<[string, AsarTree, string]>([
    [
      'a second file outside the archive',
      { ...LEVEL, 'binding.js': new Unpacked(10) },
      'outside the archive: node_modules/classic-level/binding.js'
    ],
    [
      'a native module inside the archive',
      { prebuilds: { 'linux-x64': { 'classic-level.node': NATIVE } } },
      `native module inside the archive: ${PREBUILDS}/linux-x64/classic-level.node`
    ],
    [
      'the prebuilds of two systems',
      {
        prebuilds: {
          'linux-x64': { 'classic-level.node': new Unpacked(NATIVE) },
          'win32-x64': { 'notes.txt': 1 }
        }
      },
      `prebuild folders 2, expected 1: ${PREBUILDS}/linux-x64, ${PREBUILDS}/win32-x64`
    ],
    [
      'the sources a native module is compiled from',
      { ...LEVEL, deps: { leveldb: { 'db.cc': 1, 'db.h': 1 } } },
      'native sources: node_modules/classic-level/deps'
    ],
    [
      'a native module for musl',
      { prebuilds: { 'linux-x64': { 'classic-level.musl.node': new Unpacked(NATIVE) } } },
      `native module for musl: ${PREBUILDS}/linux-x64/classic-level.musl.node`
    ],
    [
      'two native modules',
      {
        prebuilds: {
          'linux-x64': { 'a.node': new Unpacked(NATIVE), 'b.node': new Unpacked(NATIVE) }
        }
      },
      `native modules 2, expected 1: ${PREBUILDS}/linux-x64/a.node, ${PREBUILDS}/linux-x64/b.node`
    ],
    ['no native module', { 'index.js': 20 }, 'native modules 0, expected 1:']
  ])('rejects %s', (_name, level, problem) => {
    const { status, out } = checkLevel(level)

    expect(lines(out)).toContain(`FAIL ${problem}`)
    expect(lines(out)).toContain('ci-policy package: FAILED (1 problems)')
    expect(status).toBe(1)
  })

  it("rejects the app's own code outside the archive", () => {
    const main = { 'index.js': new Unpacked(1000) }
    const { status, out } = checkAsar({ ...ALLOWED, out: { main, renderer: { 'a.js': 1 } } })

    expect(lines(out)).toContain('FAIL outside the archive: out/main/index.js')
    expect(status).toBe(1)
  })

  it('fails an archive without renderer files', () => {
    const { status, out } = checkAsar({ ...ALLOWED, out: { main: { 'index.js': 1000 } } })

    expect(lines(out)).toContain('renderer files 0')
    expect(lines(out)).toContain('FAIL no file under out/renderer/')
    expect(status).toBe(1)
  })
})

describe('ci-policy package: the stdio relay', () => {
  afterEach(removeTemporaryDirectories)

  it.each<[string, AsarTree, string]>([
    [
      'the compiled relay among the app code',
      {
        ...ALLOWED,
        out: { main: { 'index.js': 1000, [RELAY]: 9 }, renderer: { 'index.html': RENDERER } }
      },
      `out/main/${RELAY}`
    ],
    [
      'the compiled relay beside the archive',
      { ...ALLOWED, resources: { 'icon.png': 200, [RELAY]: new Unpacked(9) } },
      `resources/${RELAY}`
    ],
    [
      "the relay's source",
      { ...ALLOWED, resources: { 'icon.png': 200, relay: { [RELAY_CODE]: 9 } } },
      `resources/relay/${RELAY_CODE}`
    ]
  ])('rejects %s', (_name, tree, file) => {
    const { status, out } = checkAsar(tree)

    expect(lines(out)).toContain(`FAIL stdio relay inside the app package: ${file}`)
    expect(lines(out)).toContain('ci-policy package: FAILED (1 problems)')
    expect(status).toBe(1)
  })
})

const MAIN_SOURCE = [
  'import {',
  '  one,',
  '  type Two',
  "} from 'a/sub'",
  "import { type T, v } from '@s/b'",
  "import { type Only } from 'typeonly1'",
  "import type D from 'typeonly2'",
  "export type { E } from 'typeonly3'",
  "import { app } from 'electron'",
  "import { join } from 'path'",
  "import { readFile } from 'node:fs/promises'",
  "import y from './y'",
  ''
].join('\n')

const DEPENDENCIES = { a: '1.0.0', '@s/b': '1.0.0', f: '1.0.0', g: '1.0.0' }

function sourceRoot(dependencies: Record<string, string>, mainSource = MAIN_SOURCE): string {
  const root = temporaryDirectory()
  writeFiles(root, {
    'package.json': JSON.stringify({ name: 'fixture', dependencies }),
    'src/main/x.ts': mainSource,
    'src/preload/p.ts': "const m = await import('f')\n",
    'src/shared/s.ts': "import 'g'\n",
    'src/shared/t.d.ts': "import z from 'dts-only'\n"
  })
  return root
}

function scanImports(
  dependencies: Record<string, string>,
  mainSource?: string
): ReturnType<typeof runPolicy> {
  return runPolicy(['runtime-deps'], sourceRoot(dependencies, mainSource))
}

const SCANNED_ONE_EACH =
  'ci-policy runtime-deps: files scanned 3 (src/main 1, src/preload 1, src/shared 1)'
const SCANNED_NONE =
  'ci-policy runtime-deps: files scanned 0 (src/main 0, src/preload 0, src/shared 0)'

const LINE_COMMENT_DEPENDENCIES = { 'line-comment': '1.0.0', f: '1.0.0', g: '1.0.0' }

const LINE_COMMENT_SOURCE = [
  'import {',
  "  one, // was from 'old-name'",
  '  two',
  "} from 'line-comment'",
  'import {',
  '  type A, // a type',
  '  type B',
  "} from 'typeonly-commented'",
  ''
].join('\n')

const BLOCK_COMMENT_SOURCE = [
  "import { one /* why */, two } from 'block-comment'",
  "import /* default */ three from 'block-default'",
  ''
].join('\n')

const BLOCK_COMMENT_DEPENDENCIES = {
  'block-comment': '1.0.0',
  'block-default': '1.0.0',
  f: '1.0.0',
  g: '1.0.0'
}

const COMMENTED_SOURCES = [
  ['a local export list', "export { // was from 'commented-dep'\n  local\n}\nconst local = 1\n"],
  [
    'a clause no pattern reads',
    "import { // from 'commented-dep'\n  'a-b' as ab\n} from './local'\n"
  ]
]

describe('ci-policy runtime-deps', () => {
  afterEach(removeTemporaryDirectories)

  it('counts value imports and skips type-only, relative, builtin and electron imports', () => {
    const { status, out } = scanImports(DEPENDENCIES)

    expect(status).toBe(0)
    expect(lines(out)).toContain(SCANNED_ONE_EACH)
    expect(lines(out)).toContain('value imports 4: @s/b, a, f, g')
    expect(lines(out)).toContain('ci-policy runtime-deps: ok')
  })

  it('fails a dependency nothing imports', () => {
    const { status, out } = scanImports({ ...DEPENDENCIES, c: '1.0.0' })

    expect(lines(out)).toContain('in dependencies, not imported 1: c')
    expect(status).toBe(1)
  })

  it('fails an import missing from dependencies', () => {
    const { status, out } = scanImports(DEPENDENCIES, `${MAIN_SOURCE}export { h } from 'h'\n`)

    expect(lines(out)).toContain('imported, not in dependencies 1: h')
    expect(status).toBe(1)
  })

  it('fails when no source file is scanned', () => {
    const root = temporaryDirectory()
    writeFiles(root, { 'package.json': JSON.stringify({ name: 'fixture', dependencies: {} }) })
    const { status, out } = runPolicy(['runtime-deps'], root)

    expect(lines(out)).toContain(SCANNED_NONE)
    expect(status).toBe(1)
  })

  it('reads an import clause that holds a line comment', () => {
    const { status, out } = scanImports(LINE_COMMENT_DEPENDENCIES, LINE_COMMENT_SOURCE)

    expect(lines(out)).toContain('value imports 3: f, g, line-comment')
    expect(lines(out)).toContain('unclassified imports 0:')
    expect(status).toBe(0)
  })

  it('reads an import clause that holds a block comment', () => {
    const { status, out } = scanImports(BLOCK_COMMENT_DEPENDENCIES, BLOCK_COMMENT_SOURCE)

    expect(lines(out)).toContain('value imports 4: block-comment, block-default, f, g')
    expect(status).toBe(0)
  })

  it('reads a re-export that follows a local type export', () => {
    const source = "export type { E }\nexport { h } from 'after-type-export'\n"
    const dependencies = { 'after-type-export': '1.0.0', f: '1.0.0', g: '1.0.0' }
    const { status, out } = scanImports(dependencies, source)

    expect(lines(out)).toContain('value imports 3: after-type-export, f, g')
    expect(status).toBe(0)
  })

  it('reads a default import named type as a value import', () => {
    const source = "import type from 'default-named-type'\n"
    const dependencies = { 'default-named-type': '1.0.0', f: '1.0.0', g: '1.0.0' }
    const { status, out } = scanImports(dependencies, source)

    expect(lines(out)).toContain('value imports 3: default-named-type, f, g')
    expect(status).toBe(0)
  })

  it('fails a from-import no pattern reads, naming its file and line', () => {
    const source = "import { app } from 'electron'\nimport { 'a-b' as ab } from 'quoted-name'\n"
    const { status, out } = scanImports({ f: '1.0.0', g: '1.0.0' }, source)

    expect(lines(out)).toContain('unclassified imports 1: src/main/x.ts:2')
    expect(lines(out)).toContain('ci-policy runtime-deps: FAILED')
    expect(status).toBe(1)
  })

  it.each(COMMENTED_SOURCES)(
    'never reads the source from a line comment inside %s',
    (_shape, source) => {
      const dependencies = { 'commented-dep': '1.0.0', f: '1.0.0', g: '1.0.0' }
      const { status, out } = scanImports(dependencies, source)

      expect(lines(out)).toContain('value imports 2: f, g')
      expect(lines(out)).toContain('unclassified imports 1: src/main/x.ts:1')
      expect(status).toBe(1)
    }
  )

  it('passes on the repository tree', () => {
    const { status, out } = runPolicy(['runtime-deps'])
    const lineStarting = (prefix: string) => lines(out).find((line) => line.startsWith(prefix))

    expect(lineStarting('in dependencies, not imported')).toBe('in dependencies, not imported 0:')
    expect(lineStarting('imported, not in dependencies')).toBe('imported, not in dependencies 0:')
    expect(lineStarting('unclassified imports')).toBe('unclassified imports 0:')
    expect(out).toMatch(/files scanned [1-9]\d* \(/)
    expect(status).toBe(0)
  })
})

describe('ci-policy runtime-deps import reader', () => {
  it('reads imports through the shared reader and declares no scanner of its own', () => {
    expect(ownImportScanners('scripts/ci-policy.mjs')).toBe(
      'import scanners declared in scripts/ci-policy.mjs: 0 of 18 counted (); shared reader imported: true'
    )
  })
})

describe('ci-policy usage', () => {
  it('fails without a subcommand or with an unknown one', () => {
    for (const args of [[], ['bogus']]) {
      const { status, out } = runPolicy(args)

      expect(out).toContain(
        'usage: ci-policy <package <app.asar> | runtime-deps | toolchain [--electron] | needs | diff-coverage <lcov.info> <diff-cover.json> | codeql <sarif-dir> | osv-ignores | fuses <executable>>'
      )
      expect(status).toBe(1)
    }
  })
})
