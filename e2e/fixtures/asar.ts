// Reads single files out of a packaged app's archive, as they ship. The archive starts with a JSON
// table of its files, then holds their bytes one after the other.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { field } from './app'

/**
The archive of the packaged app `executable` starts
*/
export function appArchive(executable: string): string {
  return path.join(path.dirname(executable), 'resources', 'app.asar')
}

/**
The bytes of the file at `segments` inside `archive`. Throws when the archive holds no such file, or
only says that it lies outside.
*/
export function readPackedFile(archive: string, ...segments: string[]): Buffer {
  const bytes = readFileSync(archive)
  // u32 4, u32 the table's size, u32 that size less 4, i32 the JSON's length, then the JSON
  const table: unknown = JSON.parse(bytes.toString('utf8', 16, 16 + bytes.readInt32LE(12)))
  let entry = table
  for (const segment of segments) entry = field(field(entry, 'files'), segment)
  const offset = field(entry, 'offset')
  const size = field(entry, 'size')
  if (typeof offset !== 'string' || typeof size !== 'number') {
    throw new TypeError(`${archive} packs no file ${segments.join('/')}`)
  }
  const start = 8 + bytes.readUInt32LE(4) + Number(offset)
  return bytes.subarray(start, start + size)
}
