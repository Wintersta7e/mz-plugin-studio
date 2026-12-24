// The MCP server's settings file: read as a whole or not at all, and never mistaken for an absent
// one when it only cannot be read. Its key is made up at run time.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readMcpSettings, rewriteMcpSettings } from '../../src/main/mcp-settings'

const KEY = 'a1'.repeat(32)
const state = { directory: '' }
const file = (): string => path.join(state.directory, 'mcp-server.json')
const readAs = async (text: string): Promise<unknown> => {
  writeFileSync(file(), text)
  return readMcpSettings(state.directory)
}

describe('settings file of the MCP server', () => {
  beforeEach(() => {
    state.directory = mkdtempSync(path.join(tmpdir(), 'mcp-settings-'))
  })

  afterEach(() => {
    rmSync(state.directory, { recursive: true, force: true })
  })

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
    ['a field it does not know', JSON.stringify({ enabled: true, key: KEY, host: '0.0.0.0' })]
  ])('refuses %s as a whole', async (_name, text) => {
    expect.hasAssertions()

    await expect(readAs(text)).resolves.toStrictEqual({ kind: 'invalid' })
  })

  it.each([
    ['without a port', { enabled: false, key: KEY }],
    ['with a port', { enabled: true, port: 65_535, key: KEY }]
  ])('reads back what it wrote, %s', async (_name, settings) => {
    expect.assertions(2)

    writeFileSync(file(), 'anything')
    await rewriteMcpSettings(state.directory, settings)

    await expect(readMcpSettings(state.directory)).resolves.toStrictEqual({ kind: 'ok', settings })
    const saved = readFileSync(file(), 'utf8')
    expect(JSON.parse(saved)).toStrictEqual(settings)
  })
})
