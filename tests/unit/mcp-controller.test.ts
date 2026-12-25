// The MCP server is off unless its settings file says otherwise; it keeps the port it first got,
// and says why when it cannot listen. The key is made up at run time.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { MessageBoxReturnValue } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMcpController, type McpController } from '../../src/main/mcp-controller'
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
const saved = (): unknown => JSON.parse(readFileSync(file(), 'utf8'))
const savedPort = (): unknown => {
  const settings = saved()
  return typeof settings === 'object' && settings !== null && 'port' in settings
    ? settings.port
    : undefined
}

/**
When this process was created, as the system tells main and as the file has it
*/
const CREATED_AT = 1_798_209_263_359.98
const PROCESS = { pid: process.pid, pidCreatedAt: 1_798_209_263_359 }

const createController = (createdAt: number | undefined): McpController =>
  createMcpController({
    userData: state.directory,
    appVersion: '1.2.3',
    createdAt,
    host: { platform: 'linux', portableDirectory: undefined, appData: state.directory },
    log,
    // The first button, which is the one that says yes
    showMessageBox: vi
      .fn<(...args: unknown[]) => Promise<MessageBoxReturnValue>>()
      .mockResolvedValue({ response: 0, checkboxChecked: false }),
    writeClipboard: vi.fn<(text: string) => Promise<void>>(),
    sendCall: vi.fn<() => void>()
  })

async function started(): Promise<McpController> {
  const controller = createController(CREATED_AT)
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

    await expect(controller.status()).resolves.toStrictEqual({
      state: 'off',
      error:
        'The server did not start, because its settings file mcp-server.json is damaged. When you turn it on, it gets a new port and a new access key, so every program that connects to the address needs the new connection.'
    })
    expect(log.warn.mock.calls).toStrictEqual([
      ['[mcp] Off, as its settings cannot be used: it is not a settings file']
    ])
  })

  it('stays off when the file cannot be read, and says why and what to do', async () => {
    expect.assertions(1)

    // A folder in its place fails the read on every system, for an administrator too
    mkdirSync(file())
    const controller = await started()

    await expect(controller.status()).resolves.toStrictEqual({
      state: 'off',
      error: expect.stringMatching(
        /^The server did not start, because its settings file mcp-server\.json cannot be read\. Once it can be, turn the server on\. The reason: \S/
      ) as unknown
    })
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

/**
A process id that is not this one's, as a crash leaves in the file
*/
const OLD_PID = process.pid + 1

/**
A port nothing holds at the moment
*/
async function freePort(): Promise<number> {
  const port = await takenPort()
  await new Promise((resolve) => holders.pop()?.close(resolve))
  return port
}

/**
Has the next write of the settings file wait, and answers how to let it through
*/
function holdNextSave() {
  const { writeMcpSettings } = settingsFile
  const begun = Promise.withResolvers<undefined>()
  const released = Promise.withResolvers<undefined>()
  const write = vi
    .spyOn(settingsFile, 'writeMcpSettings')
    .mockImplementationOnce(async (...args) => {
      begun.resolve(undefined)
      await released.promise
      await writeMcpSettings(...args)
    })
  return {
    write,
    begun: begun.promise,
    release: () => {
      released.resolve(undefined)
    }
  }
}

describe('process of the MCP server in its settings file, at a start', () => {
  beforeEach(prepare)

  afterEach(clear)

  it.each([
    ['names another process', { pid: OLD_PID }],
    ['names an older one of the same number', { ...PROCESS, pidCreatedAt: 1_798_209_263_358 }],
    ['does not say when it was created', { pid: process.pid }],
    ['names none', {}]
  ])('is this one, on the port it had, when the file %s', async (_name, before) => {
    expect.assertions(1)

    const port = await freePort()
    save({ enabled: true, port, ...before })
    const controller = await started()
    const during = saved()
    await controller.stop()

    expect(during).toStrictEqual({ enabled: true, port, key: KEY, ...PROCESS })
  })

  it('has no creation time when the system does not say, not even an old one', async () => {
    expect.assertions(1)

    const port = await freePort()
    save({ enabled: true, port, ...PROCESS })
    const controller = createController(undefined)
    await controller.start()
    const during = saved()
    await controller.stop()

    expect(during).toStrictEqual({ enabled: true, port, key: KEY, pid: process.pid })
  })

  it('may be missing: the server listens all the same, and the log says so', async () => {
    expect.assertions(4)

    const port = await freePort()
    save({ enabled: true, port, pid: OLD_PID })
    vi.spyOn(settingsFile, 'writeMcpSettings').mockRejectedValueOnce(new Error('disk full'))
    const controller = await started()

    await expect(controller.status()).resolves.toMatchObject({ state: 'listening' })
    expect(saved()).toStrictEqual({ enabled: true, port, key: KEY, pid: OLD_PID })

    await controller.stop()

    expect(log.info.mock.calls).toStrictEqual([[`[mcp] Listening on 127.0.0.1:${String(port)}`]])
    expect(log.warn.mock.calls).toStrictEqual([
      ['[mcp] The relay will not connect, as the settings do not name this process: disk full']
    ])
  })

  it('is left as it was when the port is taken', async () => {
    expect.assertions(1)

    const port = await takenPort()
    save({ enabled: true, port, pid: OLD_PID })
    await started()

    expect(saved()).toStrictEqual({ enabled: true, port, key: KEY, pid: OLD_PID })
  })
})

describe('process of the MCP server in its settings file, at the end of the app', () => {
  beforeEach(prepare)

  afterEach(clear)

  it('stays, and nothing is written', async () => {
    expect.assertions(3)

    const port = await freePort()
    save({ enabled: true, port })
    const controller = await started()
    const write = vi.spyOn(settingsFile, 'writeMcpSettings')
    await controller.stop()

    expect(write).not.toHaveBeenCalled()
    expect(saved()).toStrictEqual({ enabled: true, port, key: KEY, ...PROCESS })
    expect(log.warn).not.toHaveBeenCalled()
  })

  it.each([
    ['is off', { enabled: false }],
    ['is damaged', { enabled: 'yes' }]
  ])('writes nothing when the file %s and names none', async (_name, settings) => {
    expect.assertions(1)

    save(settings)
    const write = vi.spyOn(settingsFile, 'writeMcpSettings')
    const controller = await started()
    await controller.stop()

    expect(write).not.toHaveBeenCalled()
  })

  it('stays when nothing can be saved, and nothing is logged', async () => {
    expect.assertions(3)

    save({ enabled: true, port: await freePort() })
    const controller = await started()
    vi.spyOn(settingsFile, 'writeMcpSettings').mockRejectedValueOnce(new Error('disk full'))

    await expect(controller.stop()).resolves.toBeUndefined()
    expect(saved()).toMatchObject({ pid: process.pid })
    expect(log.warn).not.toHaveBeenCalled()
  })

  it('does not hold the app open when the disk does not answer', async () => {
    expect.assertions(2)

    save({ enabled: true, port: await freePort() })
    const controller = await started()
    const { begun, release } = holdNextSave()
    const changed = controller.configure({ enabled: false })
    await begun

    await expect(controller.stop()).resolves.toBeUndefined()

    release()

    await expect(changed).resolves.toStrictEqual({ state: 'off' })
  })

  it.each([
    ['key', { newKey: true }, freePort],
    // Which the server gets only while its own is taken
    ['port', { newPort: true }, takenPort]
  ] as const)(
    'is left alone while a new %s is being saved, which is kept',
    async (_name, change, portOf) => {
      expect.assertions(5)

      const port = await portOf()
      save({ enabled: true, port })
      const controller = await started()
      const { write, begun, release } = holdNextSave()
      const changed = controller.configure(change)
      await begun

      await expect(controller.stop()).resolves.toBeUndefined()

      release()
      await changed
      // Runs after every step that was asked for before it, a write by the end of the app too
      await expect(controller.copyConnection()).rejects.toThrow('The MCP server is not on')

      const sent = write.mock.lastCall?.[1]

      expect(write).toHaveBeenCalledTimes(1)
      expect(saved()).toStrictEqual(sent)
      expect(sent?.key).not.toBe(KEY)
    }
  )
})
