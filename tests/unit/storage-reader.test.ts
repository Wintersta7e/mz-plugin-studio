// Reading what an earlier version saved: the copy of the browser's database, the check of the
// native module that opens it, and the text it gives back
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import {
  describeValue,
  readExpected,
  V190_DELETED_KEY,
  V190_PROFILE_DIR
} from '../../e2e/fixtures/profile-fixture'
import {
  checkNativePin,
  copyStorageDirectory,
  decodeEntries,
  readFileOriginEntries
} from '../../src/main/storage-reader'
import { afterAllTests } from '../helpers/after-all-tests'
import { BYTE_ONE, E_ACUTE } from '../helpers/characters'

const { listFailures } = vi.hoisted(() => ({
  /**
  Errors the next folder listings fail with, one each
  */
  listFailures: [] as Error[]
}))
vi.mock(import('node:fs'), async (importOriginal) => {
  const actual: Record<string, unknown> = { ...(await importOriginal()) }
  const { readdirSync: list } = actual
  if (typeof list !== 'function') throw new TypeError('node:fs has no readdirSync')
  const wrapped: Record<string, unknown> = {
    ...actual,
    readdirSync: (...args: unknown[]): unknown => {
      const failure = listFailures.shift()
      if (failure !== undefined) throw failure
      return Reflect.apply(list, undefined, args)
    }
  }
  return wrapped
})

const SAVED = path.join(V190_PROFILE_DIR, 'Local Storage/leveldb')
const requireHere = createRequire(import.meta.url)
const LEVEL = path.dirname(requireHere.resolve('classic-level/package.json'))
const BINDING = `prebuilds/${process.platform}-${process.arch}/classic-level.node`

const temps: string[] = []

function freshFolder(): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'storage-reader-'))
  temps.push(folder)
  return folder
}

function removeTemps(): void {
  for (const folder of temps.splice(0)) rmSync(folder, { recursive: true, force: true })
}

/**
A copy of the saved profile's database, and where its scratch copy goes
*/
function savedDatabase(): { source: string; target: string } {
  const root = freshFolder()
  const source = path.join(root, 'leveldb')
  cpSync(SAVED, source, { recursive: true })
  return { source, target: path.join(root, 'scratch') }
}

const sha256 = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex')

/**
Every file of `folder` with its hash
*/
function fingerprint(folder: string): [string, string][] {
  return readdirSync(folder).map((name) => [name, sha256(path.join(folder, name))])
}

/**
A copy of the database package holding what loading its binding needs
*/
function levelCopy(): string {
  const folder = path.join(freshFolder(), 'classic-level')
  for (const part of ['package.json', 'binding.js', BINDING]) {
    cpSync(path.join(LEVEL, part), path.join(folder, part))
  }
  cpSync(
    path.dirname(requireHere.resolve('node-gyp-build/package.json')),
    path.join(folder, 'node_modules/node-gyp-build'),
    { recursive: true }
  )
  return folder
}

function pinFile(pin: unknown): string {
  const file = path.join(freshFolder(), 'native-pin.json')
  writeFileSync(file, JSON.stringify(pin))
  return file
}

const shippedPin = (): string =>
  pinFile({ file: BINDING, sha256: sha256(path.join(LEVEL, BINDING)) })

const counted = { entries: 0, rows: 0 }
const DESCRIBES = 2
const ended = { describes: 0 }

/**
Describe blocks run in shuffled order: the count prints once the last of them ends
*/
function readerProblems(): string[] {
  ended.describes += 1
  if (ended.describes < DESCRIBES) return []
  const { entries, rows } = counted
  process.stdout.write(`reader: entries ${String(entries)}, decode rows ${String(rows)}\n`)
  return entries > 0 && rows > 0 ? [] : ['no saved entry or no encoding was read']
}

describe('copy of the saved database', () => {
  afterEach(removeTemps)

  it('holds every file but the lock, and nothing an earlier copy left', () => {
    const { source, target } = savedDatabase()
    const files = fingerprint(source)
    writeFileSync(path.join(source, 'LOCK'), '')
    mkdirSync(target)
    writeFileSync(path.join(target, '000099.ldb'), 'left behind')

    expect(copyStorageDirectory(source, target)).toBe('copied')
    expect(files).toHaveLength(4)
    expect(fingerprint(target)).toStrictEqual(files)
  })

  it('leaves out a folder inside the database', () => {
    const { source, target } = savedDatabase()
    mkdirSync(path.join(source, 'lost'))

    expect(copyStorageDirectory(source, target)).toBe('copied')
    expect(existsSync(path.join(target, 'lost'))).toBe(false)
  })

  it('is absent when nothing was ever saved', () => {
    const { source, target } = savedDatabase()

    expect(copyStorageDirectory(path.join(source, 'missing'), target)).toBe('absent')

    rmSync(path.join(source, 'CURRENT'))

    expect(copyStorageDirectory(source, target)).toBe('absent')
    expect(existsSync(target)).toBe(false)
  })

  it('fails, rather than counting as absent, when the folder cannot be read', () => {
    const { source, target } = savedDatabase()

    expect(() => copyStorageDirectory(path.join(source, 'CURRENT'), target)).toThrow(/ENOTDIR/)

    listFailures.push(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }))

    expect(() => copyStorageDirectory(source, target)).toThrow(/EACCES/)
    expect(listFailures).toStrictEqual([])
  })
})

describe('saved entries', () => {
  afterEach(removeTemps)

  afterAll(afterAllTests(readerProblems))

  it('gives back every entry of the 1.9.0 profile, and no deleted or internal one', async () => {
    expect.assertions(4)

    const { source, target } = savedDatabase()
    copyStorageDirectory(source, target)
    const entries = await readFileOriginEntries(target)
    counted.entries += entries.length

    expect(entries.length).toBeGreaterThan(0)
    expect(
      new Map(entries.map(([key, value]) => [key, describeValue(value)] as const))
    ).toStrictEqual(readExpected())
    expect(entries.map(([key]) => key)).not.toContain(V190_DELETED_KEY)
    expect(entries.filter(([key]) => /^(?:META|VERSION)/.test(key))).toStrictEqual([])
  })

  it('leaves the original database byte for byte as it was, and no copy of it', async () => {
    expect.assertions(3)

    const { source, target } = savedDatabase()
    const before = fingerprint(source)
    copyStorageDirectory(source, target)
    await readFileOriginEntries(target)

    expect(before.length).toBeGreaterThan(0)
    expect(fingerprint(source)).toStrictEqual(before)
    expect(existsSync(target)).toBe(false)
  })

  it('removes the copy when it cannot be opened', async () => {
    expect.assertions(2)

    const { source, target } = savedDatabase()
    copyStorageDirectory(source, target)
    writeFileSync(path.join(target, 'CURRENT'), 'MANIFEST-000404\n')

    await expect(readFileOriginEntries(target)).rejects.toThrow('Database failed to open')
    expect(existsSync(target)).toBe(false)
  })

  it('never makes a database where none is', async () => {
    expect.assertions(2)

    const target = path.join(freshFolder(), 'scratch')

    await expect(readFileOriginEntries(target)).rejects.toThrow('Database failed to open')
    expect(existsSync(target)).toBe(false)
  })
})

const PREFIX = Buffer.from('_file://\0', 'latin1')
const LATIN_KEY = Buffer.concat([PREFIX, Buffer.from(`${BYTE_ONE}key`, 'latin1')])

describe('text encodings', () => {
  afterAll(afterAllTests(readerProblems))

  it.each([
    ['UTF-16 behind byte 0', Buffer.from('\0速度', 'utf16le').subarray(1), '速度'],
    ['Latin-1 behind byte 1', Buffer.from(`${BYTE_ONE}caf${E_ACUTE}`, 'latin1'), `caf${E_ACUTE}`]
  ])('reads %s', async (_what, stored, text) => {
    expect.assertions(1)

    counted.rows += 1

    await expect(decodeEntries([[LATIN_KEY, stored]])).resolves.toStrictEqual([['key', text]])
  })

  it.each([
    ['UTF-16 with half a character', [0, 0x61, 0, 0x62], 'byte 0x00 and an odd length'],
    ['an unknown encoding', [2, 0x61, 0x62], 'byte 0x02']
  ])('refuses %s, naming the entry and never what it holds', async (_what, bytes, reason) => {
    expect.assertions(2)

    counted.rows += 1
    const readable: [Buffer, Buffer] = [LATIN_KEY, Buffer.from(`${BYTE_ONE}x`, 'latin1')]
    const stored = Buffer.from(bytes)

    await expect(decodeEntries([readable, [LATIN_KEY, stored]])).rejects.toThrow(
      new Error(`Saved entry 1 has a value that cannot be read: ${reason}`)
    )
    await expect(
      decodeEntries([readable, readable, [Buffer.concat([PREFIX, stored]), stored]])
    ).rejects.toThrow(new Error(`Saved entry 2 has a key that cannot be read: ${reason}`))
  })

  it('refuses an entry without an encoding byte', async () => {
    expect.assertions(1)

    await expect(decodeEntries([[LATIN_KEY, Buffer.alloc(0)]])).rejects.toThrow(
      new Error('Saved entry 0 has a value that cannot be read: it is empty')
    )
  })
})

describe('native module pin', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    removeTemps()
  })

  it('loads the pinned file and returns its path', () => {
    const binding = path.join(LEVEL, BINDING)
    // Another test may have loaded it already
    Reflect.deleteProperty(requireHere.cache, binding)

    expect(checkNativePin(LEVEL, shippedPin())).toBe(binding)
    expect(Object.keys(requireHere.cache)).toContain(binding)
  })

  it('refuses a locally built module, even with the pinned bytes, and never loads it', () => {
    const level = levelCopy()
    const built = path.join(level, 'build/Release/classic-level.node')
    cpSync(path.join(LEVEL, BINDING), built)

    expect(() => checkNativePin(level, shippedPin())).toThrow(
      'Native module is not the shipped one: build/Release/classic-level.node'
    )
    expect(Object.keys(requireHere.cache)).not.toContain(built)
  })

  it('refuses a module the environment points at', () => {
    const elsewhere = levelCopy()
    vi.stubEnv('CLASSIC_LEVEL_PREBUILD', elsewhere)

    expect(() => checkNativePin(LEVEL, shippedPin())).toThrow(
      /^Native module is not the shipped one: /
    )
    expect(Object.keys(requireHere.cache)).not.toContain(path.join(elsewhere, BINDING))
  })

  it('refuses changed bytes and never loads them', () => {
    const level = levelCopy()
    const binding = path.join(level, BINDING)
    const bytes = readFileSync(binding)
    writeFileSync(binding, Buffer.concat([bytes, Buffer.from([0])]))

    expect(() => checkNativePin(level, shippedPin())).toThrow(
      `Native module was changed since it shipped: ${BINDING}`
    )
    expect(Object.keys(requireHere.cache)).not.toContain(binding)
  })

  it('refuses a missing module', () => {
    const level = levelCopy()
    rmSync(path.join(level, 'prebuilds'), { recursive: true })

    expect(() => checkNativePin(level, shippedPin())).toThrow(/^No native build was found /)
  })

  it.each([[{ file: BINDING }], [{ sha256: 'x' }], ['text']])('refuses the pin %j', (pin) => {
    expect(() => checkNativePin(LEVEL, pinFile(pin))).toThrow(
      'The native module pin holds no file and sha256'
    )
  })
})
