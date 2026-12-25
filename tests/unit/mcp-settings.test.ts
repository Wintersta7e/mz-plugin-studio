// The MCP server's settings file: read as a whole or not at all, and never mistaken for an absent
// one when it only cannot be read. Its key is made up at run time.
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import * as fsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMcpKey, readMcpSettings, writeMcpSettings } from '../../src/main/mcp-settings'

vi.mock(import('node:fs/promises'), async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, open: vi.fn<typeof actual.open>(actual.open) }
})

const KEY = 'a1'.repeat(32)
const state = { directory: '' }
const file = (): string => path.join(state.directory, 'mcp-server.json')
const readAs = async (text: string): Promise<unknown> => {
  writeFileSync(file(), text)
  return readMcpSettings(state.directory)
}

function prepare(): void {
  state.directory = mkdtempSync(path.join(tmpdir(), 'mcp-settings-'))
}

function clear(): void {
  rmSync(state.directory, { recursive: true, force: true })
}

describe('settings file of the MCP server', () => {
  beforeEach(prepare)

  afterEach(clear)

  it('answers absent when there is no file', async () => {
    expect.hasAssertions()

    await expect(readMcpSettings(state.directory)).resolves.toStrictEqual({ kind: 'absent' })
  })

  it('answers unreadable, not absent, when the file is there and cannot be read', async () => {
    expect.hasAssertions()

    // A folder in its place fails the read on every system, for an administrator too
    mkdirSync(file())

    await expect(readMcpSettings(state.directory)).resolves.toMatchObject({ kind: 'unreadable' })
  })

  it.each([
    ['text that is no JSON', '{"key":'],
    ['a list', '[]'],
    ['an empty object', '{}'],
    ['a flag that is text', JSON.stringify({ enabled: 'true', key: KEY })],
    ['a key one character short', JSON.stringify({ enabled: true, key: KEY.slice(1) })],
    ['a key in capitals', JSON.stringify({ enabled: true, key: KEY.toUpperCase() })],
    ['port 0', JSON.stringify({ enabled: true, port: 0, key: KEY })],
    ['port 65536', JSON.stringify({ enabled: true, port: 65_536, key: KEY })],
    ['half a port', JSON.stringify({ enabled: true, port: 1.5, key: KEY })],
    ['process 0', JSON.stringify({ enabled: true, key: KEY, pid: 0 })],
    ['half a process', JSON.stringify({ enabled: true, key: KEY, pid: 1.5 })],
    ['a process that is text', JSON.stringify({ enabled: true, key: KEY, pid: '4242' })],
    ['a process that is null', `{"enabled":true,"key":"${KEY}","pid":null}`],
    ['a creation time that is 0', JSON.stringify({ enabled: true, key: KEY, pidCreatedAt: 0 })],
    ['half a millisecond', JSON.stringify({ enabled: true, key: KEY, pidCreatedAt: 1.5 })],
    ['a creation time in words', JSON.stringify({ enabled: true, key: KEY, pidCreatedAt: '9' })]
  ])('refuses %s as a whole', async (_name, text) => {
    expect.hasAssertions()

    await expect(readAs(text)).resolves.toStrictEqual({ kind: 'invalid' })
  })

  it.each([
    ['without a port', { enabled: false, key: KEY }],
    ['with a port', { enabled: true, port: 65_535, key: KEY }],
    ['with a process', { enabled: true, port: 65_535, key: KEY, pid: 4242 }],
    ['with a process and no port', { enabled: true, key: KEY, pid: 1 }],
    ['with a process and its creation time', { enabled: true, key: KEY, pid: 1, pidCreatedAt: 9 }]
  ])('reads back what it wrote, %s', async (_name, settings) => {
    expect.assertions(2)

    writeFileSync(file(), 'anything')
    await writeMcpSettings(state.directory, settings, true)

    await expect(readMcpSettings(state.directory)).resolves.toStrictEqual({ kind: 'ok', settings })
    const saved = readFileSync(file(), 'utf8')
    expect(JSON.parse(saved)).toStrictEqual(settings)
  })

  it('leaves out a field it does not know, such as one of a later version', async () => {
    expect.hasAssertions()

    const settings = { enabled: true, key: KEY }

    await expect(readAs(JSON.stringify({ ...settings, host: '0.0.0.0' }))).resolves.toStrictEqual({
      kind: 'ok',
      settings
    })
  })

  it('makes a new key each time, of the shape it reads', async () => {
    expect.assertions(2)

    const [first, second] = [createMcpKey(), createMcpKey()]
    const settings = { enabled: true, key: first }

    expect(first).not.toBe(second)
    await expect(readAs(JSON.stringify(settings))).resolves.toStrictEqual({ kind: 'ok', settings })
  })
})

// Windows keeps only the read-only attribute, so every writable file reads back as 0o666 there
const onPosix = (mode: number): number => (process.platform === 'win32' ? 0o666 : mode)

/**
The permissions the next file has from the moment it is opened, before anything is in it
*/
async function modeAtOpen(write: () => Promise<void>): Promise<number> {
  const open = vi.mocked(fsPromises.open)
  const actual = await vi.importActual<typeof fsPromises>('node:fs/promises')
  const seen: number[] = []
  open.mockImplementationOnce(async (...args) => {
    const handle = await actual.open(...args)
    const { mode, size } = await handle.stat()
    seen.push(size === 0 ? mode & 0o777 : -1)
    return handle
  })
  await write()
  return seen.at(0) ?? -1
}

describe('settings file of the MCP server: who may read it', () => {
  beforeEach(prepare)

  afterEach(clear)

  it('is the user alone, from before the key is in it', async () => {
    expect.assertions(2)

    const atOpen = await modeAtOpen(async () =>
      writeMcpSettings(state.directory, { enabled: true, key: KEY }, false)
    )

    expect(atOpen).toBe(onPosix(0o600))
    expect(statSync(file()).mode & 0o777).toBe(onPosix(0o600))
  })

  it('is whom the user let read it once it exists, though not of the copy being written', async () => {
    expect.assertions(2)

    writeFileSync(file(), 'anything')
    chmodSync(file(), 0o640)
    const atOpen = await modeAtOpen(async () =>
      writeMcpSettings(state.directory, { enabled: true, key: KEY }, true)
    )

    expect(atOpen).toBe(onPosix(0o600))
    expect(statSync(file()).mode & 0o777).toBe(onPosix(0o640))
  })
})
