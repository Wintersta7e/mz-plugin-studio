// Coverage output and local tool scripts must never show up as untracked changes, and the trees
// whose bytes are a fixture must never pass through line-ending conversion
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { V190_PROFILE_DIR } from '../../e2e/fixtures/profile-fixture'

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
  it.each(IGNORED_PATHS)('%s is ignored by git', (file) => {
    const result = spawnSync('git', ['check-ignore', '-q', file], { cwd: process.cwd() })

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

  it('tracks the whole saved profile, its database log included, with no conversion', () => {
    const files = readdirSync(V190_PROFILE_DIR, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        path.relative(process.cwd(), path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')
      )
    const { stdout } = spawnSync('git', ['ls-files', '-z', '--', V190_PROFILE_DIR], {
      cwd: process.cwd(),
      encoding: 'utf8'
    })
    process.stdout.write(`saved profile: tracked files ${String(files.length)}\n`)

    expect(files.some((file) => file.endsWith('.log'))).toBe(true)
    expect(new Set(stdout.split('\0').filter(Boolean))).toStrictEqual(new Set(files))
    expect(files.map((file) => `${file}: ${textAttribute(file)}`)).toStrictEqual(
      files.map((file) => `${file}: unset`)
    )
  })
})
