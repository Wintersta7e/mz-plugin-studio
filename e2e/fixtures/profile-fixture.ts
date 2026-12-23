// The only holder of the saved-profile fixture: the localStorage folder a build of the 1.9.0 tag
// left on disk, and what each of its entries holds. Imports no test library, so the unit suite
// reads the same fixture the flows do.
import { createHash } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync } from 'node:fs'
import path from 'node:path'

/**
A `--user-data-dir` as the 1.9.0 build left it, holding its localStorage and nothing else; copy
it before a launch
*/
export const V190_PROFILE_DIR = path.join(process.cwd(), 'e2e/fixtures/profiles/v1.9.0')

/**
Copies the profile to a new folder below `root`, for one app to run on
*/
export function copyV190Profile(root: string): string {
  const copy = mkdtempSync(path.join(root, 'profile-v190-'))
  cpSync(path.join(V190_PROFILE_DIR, 'Local Storage'), path.join(copy, 'Local Storage'), {
    recursive: true
  })
  return copy
}

/**
A key the profile's table still holds and its log deletes: a reader that skips the log finds it
*/
export const V190_DELETED_KEY = 'seed-deleted'

/**
An entry's value as its UTF-16 code units: how many, and their SHA-256 in little-endian order
*/
export interface ExpectedValue {
  length: number
  sha256: string
}

export function describeValue(value: string): ExpectedValue {
  return {
    length: value.length,
    sha256: createHash('sha256').update(Buffer.from(value, 'utf16le')).digest('hex')
  }
}

function toExpectedValue(key: string, value: unknown): ExpectedValue {
  if (typeof value === 'object' && value !== null && 'length' in value && 'sha256' in value) {
    const { length, sha256 } = value
    if (typeof length === 'number' && typeof sha256 === 'string') return { length, sha256 }
  }
  throw new TypeError(`expected.json: ${key} holds no length and sha256`)
}

/**
Every entry the profile holds, by key
*/
export function readExpected(): ReadonlyMap<string, ExpectedValue> {
  const file = path.join(V190_PROFILE_DIR, 'expected.json')
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null) {
    throw new TypeError('expected.json holds no entries')
  }
  return new Map(
    Object.entries(parsed).map(([key, value]: [string, unknown]) => [
      key,
      toExpectedValue(key, value)
    ])
  )
}
