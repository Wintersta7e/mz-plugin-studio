// The MCP server is off unless its settings file says otherwise; it keeps the port it first got,
// and says why when it cannot listen. The key is made up at run time.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { MessageBoxReturnValue } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMcpController } from '../../src/main/mcp-controller'
import * as listener from '../../src/main/mcp/server'
import * as settingsFile from '../../src/main/mcp-settings'

const KEY = 'a1'.repeat(32)
const log = { info: vi.fn<(line: string) => void>(), warn: vi.fn<(line: string) => void>() }
const state = { directory: '' }
const holders: Server[] = []

const file = (): string => path.join(state.directory, 'mcp-server.json')
const save = (settings: object): void => {
  writeFileSync(file(), JSON.stringify({ key: KEY, ...settings }))
}
const savedPort = (): unknown => {
  const saved: unknown = JSON.parse(readFileSync(file(), 'utf8'))
  return typeof saved === 'object' && saved !== null && 'port' in saved ? saved.port : undefined
}

async function started() {
  const controller = createMcpController({
    userData: state.directory,
    appVersion: '1.2.3',
    log,
    dialog: { showMessageBox: vi.fn<(...args: unknown[]) => Promise<MessageBoxReturnValue>>() },
    writeClipboard: vi.fn<(text: string) => Promise<void>>(),
    sendCall: vi.fn<() => void>()
  })
  await controller.start()
  return controller
}

/**
A port another program holds
*/
async function takenPort(): Promise<number> {
  const holder = createServer()
  holders.push(holder)
  await new Promise<void>((resolve) => {
    holder.listen(0, '127.0.0.1', resolve)
  })
  const address = holder.address()
  return typeof address === 'object' && address !== null ? address.port : 0
}

function prepare(): void {
  state.directory = mkdtempSync(path.join(tmpdir(), 'mcp-controller-'))
  vi.clearAllMocks()
}

function clear(): void {
  vi.restoreAllMocks()
  for (const holder of holders.splice(0)) holder.close()
  rmSync(state.directory, { recursive: true, force: true })
}

describe('start of the MCP server', () => {
  beforeEach(prepare)

  afterEach(clear)

  it('stays off on a fresh profile, and leaves no file', async () => {
    expect.assertions(3)

    const controller = await started()

    await expect(controller.status()).resolves.toStrictEqual({ state: 'off' })
    expect(existsSync(file())).toBe(false)
    expect(log.warn).not.toHaveBeenCalled()
  })

  it('stays off when the file says so', async () => {
    expect.hasAssertions()

    save({ enabled: false, port: 1 })
    const controller = await started()

    await expect(controller.status()).resolves.toStrictEqual({ state: 'off' })
  })

  it('stays off when the file is damaged, and does not log what is in it', async () => {
    expect.assertions(2)

    writeFileSync(file(), `{"enabled":true,"key":"${KEY}"`)
    const controller = await started()

    await expect(controller.status()).resolves.toStrictEqual({ state: 'off' })
    expect(log.warn.mock.calls).toStrictEqual([
      ['[mcp] Off, as its settings cannot be used: it is not a settings file']
    ])
  })

  it('listens on loopback when turned on, and comes back on the port it first got', async () => {
    expect.assertions(4)

    save({ enabled: true })
    const first = await started()
    const { state: status, url } = await first.status()
    const port = savedPort()
    await first.stop()

    expect(status).toBe('listening')
    expect(url).toBe(`http://127.0.0.1:${String(port)}/mcp`)
    await expect(first.status()).resolves.toStrictEqual({ state: 'off' })

    const second = await started()
    const again = await second.status()
    await second.stop()

    expect(again).toStrictEqual({ state: 'listening', url })
  })

  it('says a taken port is taken, and picks no other', async () => {
    expect.assertions(2)

    const port = await takenPort()
    save({ enabled: true, port })
    const controller = await started()

    await expect(controller.status()).resolves.toStrictEqual({ state: 'port-in-use' })
    expect(savedPort()).toBe(port)
  })

  it('does not listen on a port it cannot keep', async () => {
    expect.assertions(2)

    save({ enabled: true })
    vi.spyOn(settingsFile, 'writeMcpSettings').mockRejectedValue(new Error('disk full'))
    const controller = await started()

    await expect(controller.status()).resolves.toStrictEqual({ state: 'error', error: 'disk full' })
    expect(log.info).not.toHaveBeenCalled()
  })
})

describe('start of the MCP server on a port it does not get', () => {
  beforeEach(prepare)

  afterEach(clear)

  it.each([
    ['another program has', 'EADDRINUSE', 'port-in-use'],
    ['the system keeps for itself', 'EACCES', 'port-in-use'],
    ['has no address', 'EADDRNOTAVAIL', 'error']
  ])('answers for a port that %s', async (_name, code, answered) => {
    expect.assertions(2)

    save({ enabled: true, port: 50_000 })
    const refused = Object.assign(new Error(`listen ${code}`), { code })
    const close = vi.fn<listener.McpServer['close']>().mockResolvedValue()
    vi.spyOn(listener, 'createMcpServer').mockReturnValue({
      listen: vi.fn<listener.McpServer['listen']>().mockRejectedValue(refused),
      close,
      dropConnections: vi.fn<listener.McpServer['dropConnections']>()
    })
    const controller = await started()

    await expect(controller.status()).resolves.toMatchObject({ state: answered })
    expect(savedPort()).toBe(50_000)
  })
})
