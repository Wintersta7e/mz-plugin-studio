// Coverage output and local tool scripts must never show up as untracked changes, and the trees
// whose bytes are a fixture must never pass through line-ending conversion
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'

const IGNORED_PATHS = [
  'coverage/coverage-summary.json',
  'coverage/golden/coverage-summary.json',
  '.dev/tools/term-scan.mjs'
]

// One path under each tree whose bytes are the fixture, and one source file that is not.
const FIXTURE_TREE_PATHS = [
  'tests/fixtures/a.js',
  'tests/golden/__golden__/a.js',
  'e2e/fixtures/profiles/v0/Local Storage/leveldb/000001.log'
]
const SOURCE_PATH = 'src/main/index.ts'

function textAttribute(file: string): string {
  const result = spawnSync('git', ['check-attr', 'text', '--', file], {
    cwd: process.cwd(),
    encoding: 'utf8'
  })
  const line = result.stdout.trim()
  return /: text: (\S+)$/.exec(line)?.[1] ?? `unparsed: ${line}`
}

describe('ignore rules', () => {
  it.each(IGNORED_PATHS)('%s is ignored by git', (path) => {
    const result = spawnSync('git', ['check-ignore', '-q', path], { cwd: process.cwd() })

    expect(result.status).toBe(0)
  })
})

describe('attribute rules', () => {
  it("keeps every fixture tree's bytes out of line-ending conversion", () => {
    process.stdout.write(
      `gitattributes -text trees ${String(FIXTURE_TREE_PATHS.length)}, ` +
        `checked paths ${String(FIXTURE_TREE_PATHS.length + 1)}\n`
    )

    expect(FIXTURE_TREE_PATHS.map((file) => `${file}: ${textAttribute(file)}`)).toStrictEqual(
      FIXTURE_TREE_PATHS.map((file) => `${file}: unset`)
    )
    expect(textAttribute(SOURCE_PATH)).not.toBe('unset')
  })
})
