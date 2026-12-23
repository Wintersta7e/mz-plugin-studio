// Reads what an earlier version saved for its page, which loaded from disk: that page's
// localStorage lives in a LevelDB folder of the profile, under an origin this version no longer
// opens. The database is only ever opened as a copy, as opening one rewrites its files.
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const BYTE_ONE = '\u{1}'

/**
A localStorage key and its value
*/
export type StorageEntry = readonly [key: string, value: string]

/**
What every key of a page from disk starts with, and the first key after all of them. The browser's
own `META:` and `VERSION` keys sort outside.
*/
const ORIGIN_START = Buffer.from('_file://\0', 'latin1')
const ORIGIN_END = Buffer.from(`_file://${BYTE_ONE}`, 'latin1')

/**
Copies the database folder `source` to `target`, replacing what `target` held; its lock file stays
behind. A folder that does not exist, or holds no `CURRENT` file and so no database, is absent. One
that cannot be read throws, so it never passes for one with nothing saved.
*/
export function copyStorageDirectory(source: string, target: string): 'copied' | 'absent' {
  rmSync(target, { recursive: true, force: true })
  let files: string[]
  try {
    files = readdirSync(source, { withFileTypes: true })
      .filter((entry) => !entry.isDirectory() && entry.name !== 'LOCK')
      .map((entry) => entry.name)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 'absent'
    throw error
  }
  if (!files.includes('CURRENT')) return 'absent'
  mkdirSync(target, { recursive: true })
  for (const file of files) copyFileSync(path.join(source, file), path.join(target, file))
  return 'copied'
}

function readPin(pinFile: string): { file: string; sha256: string } {
  const pin: unknown = JSON.parse(readFileSync(pinFile, 'utf8'))
  if (typeof pin === 'object' && pin !== null && 'file' in pin && 'sha256' in pin) {
    const { file, sha256 } = pin
    if (typeof file === 'string' && typeof sha256 === 'string') return { file, sha256 }
  }
  throw new TypeError('The native module pin holds no file and sha256')
}

/**
The binding file the package's own loader picks for this machine
*/
function resolveBinding(loadModule: NodeJS.Require, levelDirectory: string): string {
  const loader: unknown = loadModule('node-gyp-build')
  if (typeof loader === 'function' && 'resolve' in loader && typeof loader.resolve === 'function') {
    const binding: unknown = Reflect.apply(loader.resolve, undefined, [levelDirectory])
    if (typeof binding === 'string') return binding
  }
  throw new TypeError('The native module loader names no file')
}

/**
Checks that the database's native module is the file the build shipped, by the pin the build wrote,
then loads it and returns its path. The package asks for the same path later and gets the module
loaded here, so the bytes that run are the bytes that were hashed. Throws, loading nothing, when
the package would pick another file or the file changed.
*/
export function checkNativePin(levelDirectory: string, pinFile: string): string {
  const pin = readPin(pinFile)
  const loadModule = createRequire(path.join(levelDirectory, 'package.json'))
  const binding = resolveBinding(loadModule, levelDirectory)
  const file = path.relative(levelDirectory, binding).replaceAll(path.sep, '/')
  if (file !== pin.file) throw new Error(`Native module is not the shipped one: ${file}`)
  const sha256 = createHash('sha256').update(readFileSync(binding)).digest('hex')
  if (sha256 !== pin.sha256) {
    throw new Error(`Native module was changed since it shipped: ${file}`)
  }
  loadModule(binding)
  return binding
}

/**
The text the browser stored: UTF-16 behind byte 0, Latin-1 behind byte 1. An error names the entry
and the byte, never the text.
*/
function decodeText(stored: Buffer, index: number, part: 'key' | 'value'): string {
  const [encoding] = stored
  const text = stored.subarray(1)
  if (encoding === 0 && text.length % 2 === 0) return text.toString('utf16le')
  if (encoding === 1) return text.toString('latin1')
  let reason = 'it is empty'
  if (encoding !== undefined) reason = `byte 0x${encoding.toString(16).padStart(2, '0')}`
  if (encoding === 0) reason += ' and an odd length'
  throw new Error(`Saved entry ${String(index)} has a ${part} that cannot be read: ${reason}`)
}

/**
The entries of stored key and value pairs, each key still behind its origin
@internal exported for tests
*/
export async function decodeEntries(
  stored: AsyncIterable<[Buffer, Buffer]> | Iterable<[Buffer, Buffer]>
): Promise<readonly StorageEntry[]> {
  const entries: StorageEntry[] = []
  for await (const [key, value] of stored) {
    const index = entries.length
    entries.push([
      decodeText(key.subarray(ORIGIN_START.length), index, 'key'),
      decodeText(value, index, 'value')
    ])
  }
  return entries
}

/**
Every entry the page from disk saved, read from the database copy `copyDirectory`, which is gone
afterwards. Call `checkNativePin` first: this loads the native module.
*/
export async function readFileOriginEntries(
  copyDirectory: string
): Promise<readonly StorageEntry[]> {
  try {
    const { ClassicLevel } = await import('classic-level')
    const database = new ClassicLevel<Buffer, Buffer>(copyDirectory, {
      createIfMissing: false,
      keyEncoding: 'buffer',
      valueEncoding: 'buffer'
    })
    await database.open()
    try {
      return await decodeEntries(database.iterator({ gte: ORIGIN_START, lt: ORIGIN_END }))
    } finally {
      await database.close()
    }
  } finally {
    // On Windows a virus scanner may hold a new file for a moment
    await rm(copyDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
