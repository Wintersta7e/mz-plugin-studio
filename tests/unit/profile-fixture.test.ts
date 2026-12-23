// The saved profile the upgrade checks start from: every file its reader needs is there, and its
// entries cover the shapes a reader can get wrong. That git keeps its bytes is checked in
// tests/integration/ignore-rules.test.ts
import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  readExpected,
  V190_DELETED_KEY,
  V190_PROFILE_DIR,
  type ExpectedValue
} from '../../e2e/fixtures/profile-fixture'
import { PERSISTED_KEYS, readPayloads } from '../helpers/persisted-payloads'

const LEVELDB = path.join(V190_PROFILE_DIR, 'Local Storage/leveldb')

// 600 000 code units above U+00FF, which the browser stores as two bytes each
const LARGE_VALUE = '速度'.repeat(300_000)

function digest(value: string): ExpectedValue {
  return {
    length: value.length,
    sha256: createHash('sha256').update(Buffer.from(value, 'utf16le')).digest('hex')
  }
}

/**
The file's kind: its name with the number the database gave it left out
*/
const kindOf = (file: string): string => file.replace(/\d+/, '<n>')

describe('saved 1.9.0 profile', () => {
  it('holds one table, one log and the files that name them, and no lock or text log', () => {
    const files = readdirSync(LEVELDB)
    process.stdout.write(
      `profile fixture: files ${String(files.length)}, keys ${String(readExpected().size)}\n`
    )

    expect(files).toHaveLength(4)
    expect(new Set(files.map((file) => kindOf(file)))).toStrictEqual(
      new Set(['<n>.ldb', '<n>.log', 'CURRENT', 'MANIFEST-<n>'])
    )
  })

  it('names every entry with a length and a digest, and not the deleted one', () => {
    const expected = readExpected()
    const malformed = expected
      .entries()
      .filter(
        ([, { length, sha256 }]) =>
          !Number.isSafeInteger(length) || length < 0 || !/^[\da-f]{64}$/v.test(sha256)
      )
      .toArray()

    expect(expected.size).toBeGreaterThan(0)
    expect(malformed).toStrictEqual([])
    expect(expected.has(V190_DELETED_KEY)).toBe(false)
  })

  it('covers the five stores and a backup of each value the 1.6.0 release wrote', () => {
    const expected = readExpected()
    const backups = Object.entries(readPayloads('v1.6.0'))

    expect(expected.keys().toArray()).toStrictEqual(expect.arrayContaining([...PERSISTED_KEYS]))
    expect(backups.length).toBeGreaterThan(0)
    expect(backups.map(([key]) => expected.get(`${key}.backup`))).toStrictEqual(
      backups.map(([, value]) => digest(value))
    )
  })

  it('covers a key outside Latin-1 and a value that takes more than 1 MB', () => {
    const expected = readExpected()
    const wide = expected
      .keys()
      .filter((key) => /[\u{100}-\u{10FFFF}]/v.test(key))
      .toArray()

    expect(wide).not.toStrictEqual([])
    expect(LARGE_VALUE.length).toBeGreaterThanOrEqual(524_288)
    expect(expected.values().toArray()).toContainEqual(digest(LARGE_VALUE))
  })
})
