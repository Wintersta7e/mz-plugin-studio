// The MCP server as Settings drives it: every request goes through the registration wrapper to the
// real controller, which listens on loopback and keeps its settings in a folder of the test's own.
// Its keys are the ones main makes up; no answer and no log line may hold one.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { MessageBoxOptions, MessageBoxReturnValue } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { createInvokeHandlers } from '../../src/main/ipc/handlers'
import { handleAll } from '../../src/main/ipc/registration'
import { createMcpController } from '../../src/main/mcp-controller'
import * as settingsFile from '../../src/main/mcp-settings'
import type { McpConfigureChange, McpStatus } from '../../src/shared/ipc-types'
import { MCP_MAX_RESULT_BYTES, MCP_QUEUE_CAP, type McpToolCall } from '../../src/shared/mcp-tools'
import { isRecord } from '../../src/shared/unknown-value'
import {
  createAppPage,
  createFakeRegistrar,
  fakeMainDependencies,
  type FakeRegistrar
} from '../helpers/fake-ipc'
import { connectionParts } from '../helpers/mcp-connection-text'

vi.mock<{ ipcMain: object }>(import('electron'), () => ({ ipcMain: {} }))

const log = { info: vi.fn<(line: string) => void>(), warn: vi.fn<(line: string) => void>() }
const showMessageBox = vi.fn<(...args: unknown[]) => Promise<MessageBoxReturnValue>>()
const unused = (): never => {
  throw new Error('not a dialog of the server')
}
const allDialogs = { showMessageBox, showOpenDialog: unused, showSaveDialog: unused }
const writeClipboard = vi.fn<(text: string) => Promise<void>>()
/**
Takes each call main sends to the window; a test's page answers it
*/
const sendCall = vi.fn<(call: McpToolCall) => void>()

interface Running {
  directory: string
  ipc: FakeRegistrar
  pageReset: () => void
  status: () => Promise<McpStatus>
  stop: () => Promise<void>
}

const state: { running?: Running; holder?: Server } = {}
/**
A key made up for settings a test writes itself
*/
const KEY = 'a1'.repeat(32)
/**
Every key the settings file held, and every answer of main, for the check after each test
*/
const seen = { keys: new Set<string>(), answers: [] as string[] }

function running(): Running {
  if (state.running === undefined) throw new Error('nothing was started')
  return state.running
}

const file = (): string => path.join(running().directory, 'mcp-server.json')

interface Saved {
  enabled?: unknown
  port?: unknown
  key?: unknown
  pid?: unknown
  pidCreatedAt?: unknown
}

function saved(): Saved {
  const value: unknown = JSON.parse(readFileSync(file(), 'utf8'))
  const settings: Saved = typeof value === 'object' && value !== null ? value : {}
  if (typeof settings.key === 'string') seen.keys.add(settings.key)
  return settings
}

/**
When this process was created, as the system tells main
*/
const CREATED_AT = 1_798_209_263_359

async function prepare(
  settings?: Saved | string,
  platform: NodeJS.Platform = 'linux'
): Promise<void> {
  const directory = mkdtempSync(path.join(tmpdir(), 'mcp-ipc-'))
  if (settings !== undefined) {
    const text = typeof settings === 'string' ? settings : JSON.stringify(settings)
    writeFileSync(path.join(directory, 'mcp-server.json'), text)
  }
  const controller = createMcpController({
    userData: directory,
    appVersion: '1.2.3',
    createdAt: CREATED_AT,
    host: { platform, portableDirectory: directory, appData: directory },
    log,
    showMessageBox,
    writeClipboard,
    sendCall
  })
  const page = createAppPage()
  const ipc = createFakeRegistrar(page.frame)
  const dependencies = { ...fakeMainDependencies(allDialogs), mcp: controller }
  handleAll(createInvokeHandlers(dependencies), page.isTrustedSender, ipc.registrar)
  state.running = {
    directory,
    ipc,
    pageReset: () => {
      controller.pageReset()
    },
    status: async () => controller.status(),
    stop: async () => controller.stop()
  }
  await controller.start()
}

async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const answer = await running().ipc.invoke(channel, ...args)
  seen.answers.push(JSON.stringify([answer]))
  return answer
}

const configure = async (change: unknown): Promise<unknown> => invoke('mcp:configure', change)

/**
The address in an answer of main, or an empty text when it has none
*/
const urlOf = (answer: unknown): string =>
  typeof answer === 'object' && answer !== null && 'url' in answer ? String(answer.url) : ''

/**
The server's address as main answers it, or an empty text while there is none
*/
async function address(): Promise<string> {
  await invoke('mcp:status')
  const { url = '' } = await running().status()
  return url
}

/**
The address and the key as a user gets them, from the text Copy Connection puts on the clipboard
*/
async function copyConnection(): Promise<{ url: string; key: string }> {
  await invoke('mcp:copy-connection')
  const text = writeClipboard.mock.lastCall?.[0] ?? ''
  const [, url = '', key = ''] = /^URL: (.+)\nAuthorization: Bearer (.+)\n/.exec(text) ?? []
  return { url, key }
}

/**
The question main asked, from the options it gave the message box
*/
function asked(options: unknown): Required<Pick<MessageBoxOptions, 'buttons'>> & MessageBoxOptions {
  const question: Partial<MessageBoxOptions> =
    typeof options === 'object' && options !== null ? options : {}
  return { message: '', buttons: [], ...question }
}

/**
The last question: its detail, how many buttons it had, and the ones Enter and Esc press
*/
function lastQuestion(): Record<'detail' | 'enter' | 'escape', unknown> & { count: number } {
  const options = asked(showMessageBox.mock.lastCall?.[0])
  const { buttons, defaultId = -1, cancelId = -1, detail } = options
  return { detail, count: buttons.length, enter: buttons[defaultId], escape: buttons[cancelId] }
}

/**
Chooses the confirm's button with this label
*/
function choose(label: string): void {
  showMessageBox.mockImplementationOnce(async (options) => {
    await Promise.resolve()
    return { response: asked(options).buttons.indexOf(label), checkboxChecked: false }
  })
}

async function turnOn(): Promise<unknown> {
  choose('Turn On')
  return configure({ enabled: true })
}

/**
Makes a change to a server that is on, and says yes if main asks first, as it does for a new key
*/
async function agreeTo(change: McpConfigureChange): Promise<unknown> {
  if ('newKey' in change) choose('Make New Key')
  return configure(change)
}

/**
Starts with the server turned on: on a port, or without it when `change` asks for a new one, as the
server gets one only then
*/
async function prepareFor(change: { newKey: true } | { newPort: true }): Promise<void> {
  const port = 'newPort' in change ? { port: await takenPort() } : {}
  await prepare({ enabled: true, ...port, key: KEY })
}

/**
Has the server that is on lose its port to another program, as it can only while it is off
*/
async function losePort(): Promise<void> {
  const { port } = new URL(await address())
  await configure({ enabled: false })
  await takenPort(Number(port))
  await turnOn()
}

const PING = '{"jsonrpc":"2.0","id":1,"method":"ping"}'

async function pingStatus(url: string, key: unknown): Promise<number> {
  const { status } = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${String(key)}`,
      'Content-Type': 'application/json',
      'MCP-Protocol-Version': '2025-11-25'
    },
    body: PING
  })
  return status
}

/**
What the server answers to the key it began with, or undefined while it has no address
*/
async function pingNow(): Promise<number | undefined> {
  const url = await address()
  return url === '' ? undefined : pingStatus(url, KEY)
}

async function isAnswered(url: string): Promise<boolean> {
  try {
    await fetch(url)
    return true
  } catch {
    return false
  }
}

/**
Has the next write of the settings file fail, and answers the record of the writes
*/
function failNextSave(): MockInstance<typeof settingsFile.writeMcpSettings> {
  return vi.spyOn(settingsFile, 'writeMcpSettings').mockRejectedValueOnce(new Error('disk full'))
}

/**
A port another program holds: `wanted`, or any
*/
async function takenPort(wanted = 0): Promise<number> {
  const holder = createServer()
  state.holder = holder
  await new Promise<void>((resolve) => {
    holder.listen(wanted, '127.0.0.1', resolve)
  })
  const address = holder.address()
  return typeof address === 'object' && address !== null ? address.port : 0
}

function clear(): void {
  vi.clearAllMocks()
  showMessageBox.mockReset().mockRejectedValue(new Error('no answer queued'))
  writeClipboard.mockReset().mockResolvedValue()
  sendCall.mockReset()
  seen.keys.clear()
  seen.answers.length = 0
}

async function finish(): Promise<void> {
  vi.restoreAllMocks()
  const { directory, stop } = running()
  if (existsSync(file()) && !existsSync(path.join(file(), 'x'))) {
    try {
      saved()
    } catch {
      // A folder or damaged text in its place holds no key
    }
  }
  await stop()
  state.holder?.close()
  delete state.holder
  rmSync(directory, { recursive: true, force: true })

  const told = [...seen.answers, ...log.info.mock.calls.flat(), ...log.warn.mock.calls.flat()]
  expect([...seen.keys].filter((key) => told.some((text) => text.includes(key)))).toStrictEqual([])
}

const listening = (url: string): McpStatus => ({ state: 'listening', url })

describe('turning the MCP server on', () => {
  beforeEach(clear)

  afterEach(finish)

  it('asks first, with Cancel on Enter and Esc, and Cancel changes nothing', async () => {
    expect.assertions(5)

    await prepare()
    choose('Cancel')

    await expect(configure({ enabled: true })).resolves.toStrictEqual({
      state: 'off',
      isCancelled: true
    })
    expect(showMessageBox).toHaveBeenCalledTimes(1)

    const { detail, ...keys } = lastQuestion()

    expect(keys).toStrictEqual({ count: 2, enter: 'Cancel', escape: 'Cancel' })
    expect(detail).toMatch(/on this computer.*access key.*change.*save/s)
    expect(existsSync(file())).toBe(false)
  })

  it('makes a key, keeps the choice and listens', async () => {
    expect.assertions(5)

    await prepare()
    const status = await turnOn()
    const { enabled, port, key } = saved()
    const url = `http://127.0.0.1:${String(port)}/mcp`

    expect(enabled).toBe(true)
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(status).toStrictEqual(listening(url))
    await expect(invoke('mcp:status')).resolves.toStrictEqual(status)

    const copied = await copyConnection()
    const ping = await pingStatus(copied.url, copied.key)

    expect({ ...copied, ping }).toStrictEqual({ url, key, ping: 200 })
  })

  it('asks again after it was turned off, and keeps the port and the key', async () => {
    expect.assertions(5)

    await prepare()
    const first = await turnOn()
    const url = await address()
    const { key } = saved()

    await expect(configure({ enabled: false })).resolves.toStrictEqual({ state: 'off' })
    expect(saved()).toMatchObject({ enabled: false, key })
    await expect(isAnswered(url)).resolves.toBe(false)

    const again = await turnOn()

    expect({ again, key: saved().key }).toStrictEqual({ again: first, key })
    expect(showMessageBox).toHaveBeenCalledTimes(2)
  })

  it('writes over a damaged file once the user says yes', async () => {
    expect.hasAssertions()

    await prepare('{"enabled":')

    await expect(turnOn()).resolves.toMatchObject({ state: 'listening' })
    expect(saved().enabled).toBe(true)
  })
})

describe('turning the MCP server on: what gets in the way', () => {
  beforeEach(clear)

  afterEach(finish)

  it('takes two requests one after the other, and asks once', async () => {
    expect.hasAssertions()

    await prepare()
    choose('Turn On')
    const change = { enabled: true }
    const [first, second] = await Promise.all([configure(change), configure(change)])

    expect(first).toMatchObject({ state: 'listening' })
    expect(second).toStrictEqual(first)
    expect(showMessageBox).toHaveBeenCalledTimes(1)
  })

  it('ends off when it is turned off while it is still coming on', async () => {
    expect.hasAssertions()

    await prepare()
    choose('Turn On')
    const answers = await Promise.all([configure({ enabled: true }), configure({ enabled: false })])

    expect(answers).toMatchObject([{ state: 'listening' }, { state: 'off' }])

    const { enabled, port } = saved()
    const url = urlOf(answers[0])

    expect(enabled).toBe(false)
    expect(url).toBe(`http://127.0.0.1:${String(port)}/mcp`)
    await expect(isAnswered(url)).resolves.toBe(false)
  })

  it('stays off, says why and leaves no server behind when the choice cannot be saved', async () => {
    expect.hasAssertions()

    await prepare()
    const write = failNextSave()

    await expect(turnOn()).resolves.toStrictEqual({
      state: 'off',
      error: 'The server was not turned on: disk full'
    })
    await expect(invoke('mcp:status')).resolves.toStrictEqual({ state: 'off' })

    const { port = 0 } = write.mock.lastCall?.[1] ?? {}
    const isServed = await isAnswered(`http://127.0.0.1:${String(port)}/mcp`)

    expect(port).toBeGreaterThan(0)
    expect({ isServed, isFileMade: existsSync(file()) }).toStrictEqual({
      isServed: false,
      isFileMade: false
    })
  })

  it('leaves settings it cannot read alone, and stays off', async () => {
    expect.hasAssertions()

    // A folder in its place fails the read on every system, for an administrator too
    await prepare()
    mkdirSync(file())

    await expect(turnOn()).resolves.toStrictEqual({
      state: 'off',
      error: expect.stringMatching(/^The server was not turned on: \S/) as unknown
    })
    expect(statSync(file()).isDirectory()).toBe(true)
  })
})

interface Connection {
  socket: Socket
  closed: Promise<void>
  /**
  Sends one more request, and answers whether the server served it
  */
  isServed: () => Promise<boolean>
}

/**
A connection to `url` that has had one request answered, and the moment it is closed
*/
async function openConnection(url: string): Promise<Connection> {
  const { host, port } = new URL(url)
  const socket = connect(Number(port), '127.0.0.1')
  const closed = Promise.withResolvers<undefined>()
  const answered = Promise.withResolvers<undefined>()
  socket.once('close', () => {
    closed.resolve(undefined)
  })
  socket.once('data', () => {
    answered.resolve(undefined)
  })
  const head = [
    'POST /mcp HTTP/1.1',
    `Host: ${host}`,
    `Authorization: Bearer ${KEY}`,
    'Content-Type: application/json',
    'MCP-Protocol-Version: 2025-11-25',
    `Content-Length: ${String(PING.length)}`
  ]
  const request = `${head.join('\r\n')}\r\n\r\n${PING}`
  socket.write(request)
  await answered.promise
  const isServed = async (): Promise<boolean> => {
    const served = Promise.withResolvers<boolean>()
    socket.on('data', (chunk) => {
      if (chunk.includes('HTTP/1.1 200')) served.resolve(true)
    })
    // One that was cut off resets the request, and closes after that
    socket.on('error', () => {
      served.resolve(false)
    })
    socket.write(request)
    const isCutOff = async (): Promise<boolean> => {
      await closed.promise
      return false
    }
    return Promise.race([served.promise, isCutOff()])
  }
  return { socket, closed: closed.promise, isServed }
}

const UNTOUCHED = { isServed: true, isSameFile: true, isCancelled: true }

/**
Asks for a change, and answers whether a program's connection and the settings file outlive it, and
what main says of it
*/
async function leavesAlone(change: McpConfigureChange): Promise<typeof UNTOUCHED> {
  const before = saved()
  const connection = await openConnection(await address())
  const answer = await configure(change)
  const isServed = await connection.isServed()
  connection.socket.destroy()
  return {
    isServed,
    isSameFile: isDeepStrictEqual(saved(), before),
    isCancelled: isRecord(answer) && answer['isCancelled'] === true
  }
}

describe('changing the MCP server while it is on', () => {
  beforeEach(clear)

  afterEach(finish)

  it('takes a new key: the old one and its connections are gone, the address stays', async () => {
    expect.assertions(5)

    await prepare({ enabled: true, key: KEY })
    seen.keys.add(KEY)
    const url = await address()
    const { socket, closed } = await openConnection(url)
    const wasOpen = !socket.destroyed

    await expect(agreeTo({ newKey: true })).resolves.toStrictEqual(listening(url))

    await closed
    const { key } = saved()

    expect({ wasOpen, isOldKey: key === KEY }).toStrictEqual({ wasOpen: true, isOldKey: false })

    const copied = await copyConnection()

    expect(copied).toStrictEqual({ url, key })
    await expect(
      Promise.all([pingStatus(url, KEY), pingStatus(url, copied.key)])
    ).resolves.toStrictEqual([401, 200])
    expect(showMessageBox).toHaveBeenCalledTimes(1)
  })

  it('takes no new port while it listens: the key, the port and the connections stay', async () => {
    expect.assertions(4)

    await prepare({ enabled: true, key: KEY })
    seen.keys.add(KEY)
    const url = await address()

    await expect(leavesAlone({ newPort: true })).resolves.toStrictEqual(UNTOUCHED)
    await expect(invoke('mcp:status')).resolves.toStrictEqual(listening(url))
    await expect(pingStatus(url, KEY)).resolves.toBe(200)
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it('takes a new port when its own is taken', async () => {
    expect.assertions(5)

    const port = await takenPort()
    await prepare({ enabled: true, port, key: KEY })
    seen.keys.add(KEY)

    await expect(invoke('mcp:status')).resolves.toStrictEqual({ state: 'port-in-use' })
    await expect(configure({ newPort: true })).resolves.toMatchObject({ state: 'listening' })

    const settings = saved()

    expect({ ...settings, isOldPort: settings.port === port }).toStrictEqual({
      enabled: true,
      port: expect.any(Number) as unknown,
      key: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
      pid: process.pid,
      pidCreatedAt: CREATED_AT,
      isOldPort: false
    })

    // Whoever holds the old port was sent the old key by every program that still calls there
    const url = await address()
    const copied = await copyConnection()

    expect(copied).toStrictEqual({ url, key: settings.key })
    await expect(
      Promise.all([pingStatus(url, KEY), pingStatus(url, copied.key)])
    ).resolves.toStrictEqual([401, 200])
  })

  it('keeps going and says what is wrong when its settings file is gone', async () => {
    expect.assertions(3)

    await prepare({ enabled: true, key: KEY })
    const url = await address()
    rmSync(file())

    await expect(agreeTo({ newKey: true })).resolves.toStrictEqual({
      ...listening(url),
      error: expect.stringContaining('mcp-server.json') as unknown
    })
    await expect(pingStatus(url, KEY)).resolves.toBe(200)
    await expect(configure({ enabled: false })).resolves.toStrictEqual({ state: 'off' })
  })
})

describe('asking before a new key for the MCP server', () => {
  beforeEach(clear)

  afterEach(finish)

  it('says what a new key does, with Cancel on Enter and Esc', async () => {
    expect.assertions(4)

    await prepare({ enabled: true, key: KEY })
    const url = await address()
    choose('Cancel')

    await expect(configure({ newKey: true })).resolves.toStrictEqual({
      ...listening(url),
      isCancelled: true
    })
    // Later looks at the server say nothing of the question
    await expect(invoke('mcp:status')).resolves.toStrictEqual(listening(url))

    const { detail, ...keys } = lastQuestion()

    expect(keys).toStrictEqual({ count: 2, enter: 'Cancel', escape: 'Cancel' })
    expect(detail).toMatch(
      /old key stops working.*every program that connects to the address.*cannot be undone/s
    )
  })

  it('changes nothing on Cancel: the key, its connections and the file stay', async () => {
    expect.assertions(2)

    await prepare({ enabled: true, key: KEY })
    seen.keys.add(KEY)
    const url = await address()
    choose('Cancel')

    await expect(leavesAlone({ newKey: true })).resolves.toStrictEqual(UNTOUCHED)
    await expect(pingStatus(url, KEY)).resolves.toBe(200)
  })
})

/**
A process id that is not this one's, as a crash leaves in the file
*/
const OLD_PID = process.pid + 1

describe('process of the MCP server in its settings file', () => {
  beforeEach(clear)

  afterEach(finish)

  it('is there once the server is turned on, and stays once it is turned off', async () => {
    expect.assertions(2)

    await prepare()
    await turnOn()
    const { port, key, pid, pidCreatedAt } = saved()

    expect([pid, pidCreatedAt]).toStrictEqual([process.pid, CREATED_AT])

    await configure({ enabled: false })

    expect(saved()).toStrictEqual({ enabled: false, port, key, pid, pidCreatedAt })
  })

  it.each([
    ['key', { newKey: true }],
    ['port', { newPort: true }]
  ] as const)(
    'is this one after a new %s, even if the start could not save it',
    async (_name, change) => {
      expect.assertions(2)

      await prepareFor(change)
      const { port } = saved()
      writeFileSync(file(), JSON.stringify({ enabled: true, port, key: KEY, pid: OLD_PID }))
      await agreeTo(change)

      const { key, pid, pidCreatedAt } = saved()

      expect([pid, pidCreatedAt]).toStrictEqual([process.pid, CREATED_AT])
      expect(key).not.toBe(KEY)
    }
  )

  it('is left as it was after a new key while the port is taken', async () => {
    expect.assertions(3)

    const port = await takenPort()
    await prepare({ enabled: true, port, key: KEY })
    writeFileSync(file(), JSON.stringify({ enabled: true, port, key: KEY, pid: OLD_PID }))

    await expect(agreeTo({ newKey: true })).resolves.toStrictEqual({ state: 'port-in-use' })

    const { key, ...others } = saved()

    expect(others).toStrictEqual({ enabled: true, port, pid: OLD_PID })
    expect(key).not.toBe(KEY)
  })

  it('is left as it was when the server is turned on and does not get its port', async () => {
    expect.assertions(2)

    const port = await takenPort()
    await prepare({ enabled: false, port, key: KEY, pid: OLD_PID })

    await expect(turnOn()).resolves.toStrictEqual({ state: 'port-in-use' })
    expect(saved()).toStrictEqual({ enabled: true, port, key: KEY, pid: OLD_PID })
  })
})

describe('changes to the MCP server that are not made', () => {
  beforeEach(clear)

  afterEach(finish)

  it.each([
    ['given a new key', { newKey: true }, 'listening', 200],
    ['given a new port', { newPort: true }, 'port-in-use', undefined]
  ] as const)(
    'stays as it was, and says so, when it cannot be saved as %s',
    async (_name, change, state, ping) => {
      expect.assertions(5)

      await prepareFor(change)
      const status = await running().status()
      const before = saved()
      failNextSave()

      expect(status.state).toBe(state)
      await expect(agreeTo(change)).resolves.toStrictEqual({ ...status, error: 'disk full' })
      await expect(invoke('mcp:status')).resolves.toStrictEqual(status)
      await expect(pingNow()).resolves.toBe(ping)
      expect(saved()).toStrictEqual(before)
    }
  )

  it.each([{ newKey: true }, { newPort: true }])(
    'does not come on through %j while it is off',
    async (change) => {
      expect.assertions(3)

      await prepare({ enabled: false, key: KEY })

      await expect(configure(change)).resolves.toStrictEqual({ state: 'off' })
      expect(saved().enabled).toBe(false)
      expect(showMessageBox).not.toHaveBeenCalled()
    }
  )
})

/**
Turns the server off, and checks that it is, and that the answer warns of the next start
*/
async function expectOffForNow(reason: RegExp): Promise<void> {
  const url = await address()
  const answer = await configure({ enabled: false })

  expect(answer).toStrictEqual({ state: 'off', error: expect.stringMatching(reason) as unknown })
  expect(answer).toMatchObject({
    error: expect.stringMatching(/^It is off now.*on again.*next time the studio starts/) as unknown
  })
  await expect(invoke('mcp:status')).resolves.toStrictEqual({ state: 'off' })
  await expect(isAnswered(url)).resolves.toBe(false)
}

describe('turning the MCP server off when that cannot be kept', () => {
  beforeEach(clear)

  afterEach(finish)

  it('stops all the same when its settings cannot be saved', async () => {
    expect.assertions(5)

    await prepare({ enabled: true, key: KEY })
    const before = saved()
    failNextSave()
    await expectOffForNow(/: disk full$/)

    expect(saved()).toStrictEqual(before)
  })

  it('stops all the same when its settings cannot be read', async () => {
    expect.assertions(5)

    // A folder in its place fails the read on every system, for an administrator too
    await prepare({ enabled: true, key: KEY })
    saved()
    rmSync(file())
    mkdirSync(file())
    await expectOffForNow(/: \S/)

    expect(statSync(file()).isDirectory()).toBe(true)
  })
})

/**
Each text put on the clipboard, its JSON apart from its lines
*/
const copiedParts = (): object[] => writeClipboard.mock.calls.map(([text]) => connectionParts(text))
const linesFor = (url: string): string =>
  `URL: ${url}\nAuthorization: Bearer ${KEY}\n\nJSON, for a client that is set up with a file:\n{}\n`
const httpServer = (url: string): object => ({
  type: 'http',
  url,
  headers: { Authorization: `Bearer ${KEY}` }
})
const entry = (server: object): object => ({ mcpServers: { 'mz-plugin-studio': server } })

describe('requests about the MCP server', () => {
  beforeEach(clear)

  afterEach(finish)

  it.each([
    ['nothing', undefined],
    ['text', 'enabled'],
    ['no member', {}],
    ['two members', { enabled: true, newKey: true }],
    ['a member it does not know', { port: 80 }],
    ['a member it does not know beside one it does', { newKey: true, key: KEY }],
    ['a flag that is text', { enabled: 'yes' }],
    ['a new key that is not asked for', { newKey: false }],
    ['a new port by number', { newPort: 80 }]
  ])('refuses a change with %s', async (_name, change) => {
    expect.assertions(2)

    await prepare()

    await expect(configure(change)).rejects.toThrow('Invalid arguments: mcp:configure')
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it('copies the address and the key while it listens, and answers nothing', async () => {
    expect.assertions(2)

    await prepare({ enabled: true, key: KEY })
    const url = await address()

    await expect(invoke('mcp:copy-connection')).resolves.toBeUndefined()
    expect(copiedParts()).toStrictEqual([
      { lines: linesFor(url), blocks: [entry(httpServer(url))] }
    ])
  })

  it('copies how to start the relay as well on Windows, for this data folder', async () => {
    expect.assertions(2)

    await prepare({ enabled: true, key: KEY }, 'win32')
    const url = await address()
    const { directory } = running()
    const relay = path.join(directory, 'mz-plugin-studio-mcp-relay.exe')
    writeFileSync(relay, '')

    await expect(invoke('mcp:copy-connection')).resolves.toBeUndefined()
    expect(copiedParts()).toStrictEqual([
      {
        lines: `${linesFor(url)}\nCommand, for a client that starts a program instead: "${relay}" --data-dir "${directory}"\nThe same command as JSON:\n{}\n`,
        blocks: [entry(httpServer(url)), entry({ command: relay, args: ['--data-dir', directory] })]
      }
    ])
  })

  it('refuses to copy while it is off, and when the clipboard does not take it', async () => {
    expect.assertions(3)

    await prepare()

    await expect(invoke('mcp:copy-connection')).rejects.toThrow('The MCP server is not on')
    expect(writeClipboard).not.toHaveBeenCalled()

    await turnOn()
    writeClipboard.mockRejectedValueOnce(new Error('clipboard busy'))

    await expect(invoke('mcp:copy-connection')).rejects.toThrow('clipboard busy')
  })
})

interface CallAnswer {
  isError?: boolean
  structuredContent?: { kind?: string; message?: string }
}

/**
Sends one message as a client does
*/
async function post(url: string, message: object): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
      'MCP-Protocol-Version': '2025-11-25'
    },
    body: JSON.stringify({ jsonrpc: '2.0', ...message })
  })
}

/**
Calls a tool as a client does, and answers what the server says of it
*/
async function callTool(url: string, name = 'get_studio_state', id = 1): Promise<CallAnswer> {
  const response = await post(url, { id, method: 'tools/call', params: { name } })
  const answer: unknown = await response.json()
  const result: unknown =
    typeof answer === 'object' && answer !== null && 'result' in answer ? answer.result : undefined
  return typeof result === 'object' && result !== null ? result : {}
}

/**
The id of the call the window was sent last, once it was sent `count` calls
*/
async function sentCall(count = 1): Promise<string> {
  await expect.poll(() => sendCall.mock.calls.length).toBe(count)
  return sendCall.mock.lastCall?.[0].callId ?? ''
}

/**
The server on, with a page that takes calls; answers its address
*/
async function attached(): Promise<string> {
  await prepare({ enabled: true, key: KEY })
  seen.keys.add(KEY)
  await invoke('mcp:attach')
  return address()
}

describe('calls of the MCP server, through the window', () => {
  beforeEach(clear)

  afterEach(finish)

  it('are refused until the page takes calls, and again once it is gone', async () => {
    expect.assertions(5)

    await prepare({ enabled: true, key: KEY })
    const url = await address()

    await expect(callTool(url)).resolves.toMatchObject({ structuredContent: { kind: 'not-ready' } })

    await invoke('mcp:attach')
    const cut = callTool(url)
    await sentCall()
    running().pageReset()

    await expect(cut).resolves.toMatchObject({ structuredContent: { kind: 'not-ready' } })
    await expect(callTool(url)).resolves.toMatchObject({ isError: true })
    expect(sendCall).toHaveBeenCalledTimes(1)
  })

  it('get the answer of the page', async () => {
    expect.assertions(4)

    const url = await attached()
    const answers = [callTool(url)]
    await invoke('mcp:tool-result', await sentCall(), { ok: true, value: { tabs: [] } })
    answers.push(callTool(url, 'list_project_plugins'))
    const refusal = { kind: 'failed', message: 'no luck' }
    await invoke('mcp:tool-result', await sentCall(2), { ok: false, ...refusal })

    await expect(Promise.all(answers)).resolves.toMatchObject([
      { structuredContent: { tabs: [] } },
      { isError: true, structuredContent: refusal }
    ])
    expect(sendCall.mock.calls.flat()).toMatchObject([
      { tool: 'get_studio_state', args: {} },
      { tool: 'list_project_plugins', args: {} }
    ])
  })

  it('hold up neither a look at the server nor a change to it', async () => {
    expect.assertions(4)

    const url = await attached()
    const waiting = callTool(url)
    await sentCall()

    await expect(invoke('mcp:status')).resolves.toStrictEqual(listening(url))
    await expect(configure({ enabled: true })).resolves.toStrictEqual(listening(url))

    await configure({ enabled: false })

    await expect(waiting).resolves.toMatchObject({ isError: true })
  })

  it.each([
    ['turned off', async () => configure({ enabled: false })],
    ['given a new key', async () => agreeTo({ newKey: true })],
    [
      'given a new port',
      async () => {
        await losePort()
        await configure({ newPort: true })
      }
    ]
  ])('are answered before the server is %s', async (_name, change) => {
    expect.assertions(4)

    const url = await attached()
    const running = callTool(url)
    await sentCall()
    const later = Array.from({ length: MCP_QUEUE_CAP + 1 }, async () => callTool(url))

    // One is over the limit and turned away at once, so by then all the others wait
    await expect(Promise.race(later)).resolves.toMatchObject({
      isError: true,
      structuredContent: { kind: 'busy' }
    })

    await change()

    await expect(running).resolves.toMatchObject({
      isError: true,
      structuredContent: {
        kind: 'server-off',
        message: expect.stringContaining('outcome unknown') as unknown
      }
    })

    const answers = await Promise.all(later)
    const reasons = answers.map(({ structuredContent }) => structuredContent?.message ?? '')

    expect(reasons.filter((reason) => reason.includes('not run'))).toHaveLength(MCP_QUEUE_CAP)
  })
})

describe('calls of the MCP server that their client cancels', () => {
  beforeEach(clear)

  afterEach(finish)

  it('never reach the page while they still wait', async () => {
    expect.assertions(4)

    const url = await attached()
    const first = callTool(url)
    const id = await sentCall()
    const answers: CallAnswer[] = []
    const keepAnswer = async (): Promise<void> => {
      answers.push(await callTool(url, 'list_project_plugins', 2))
    }
    const cancelled = keepAnswer()
    const cancel = { method: 'notifications/cancelled', params: { requestId: 2 } }
    // A call that has not arrived yet cannot be cancelled, so this is sent until the call is answered
    const cancelOnce = async (): Promise<CallAnswer[]> => {
      await post(url, cancel)
      return answers
    }

    await expect
      .poll(cancelOnce)
      .toMatchObject([{ isError: true, structuredContent: { kind: 'cancelled' } }])

    await cancelled
    await invoke('mcp:tool-result', id, { ok: true, value: {} })

    await expect(first).resolves.toMatchObject({ structuredContent: {} })
    expect(sendCall).toHaveBeenCalledTimes(1)
  })
})

describe('what the window may tell the MCP server', () => {
  beforeEach(clear)

  afterEach(finish)

  it.each([
    ['no id', [undefined, { ok: true, value: {} }]],
    ['an id that is a number', [1, { ok: true, value: {} }]],
    ['no result', ['1']],
    ['a value that is no object', ['1', { ok: true, value: 'text' }]],
    ['neither yes nor no', ['1', { value: {} }]],
    ['a kind only main may give', ['1', { ok: false, kind: 'server-off', message: '' }]],
    ['a refusal without a word', ['1', { ok: false, kind: 'failed' }]],
    [
      'more than its size limit',
      ['1', { ok: true, value: { text: 'x'.repeat(MCP_MAX_RESULT_BYTES) } }]
    ],
    [
      'more bytes than its size limit, in fewer characters',
      ['1', { ok: true, value: { text: '街'.repeat(MCP_MAX_RESULT_BYTES / 2) } }]
    ]
  ])('is no result with %s', async (_name, args) => {
    expect.assertions(1)

    await prepare()

    await expect(invoke('mcp:tool-result', ...args)).rejects.toThrow(
      'Invalid arguments: mcp:tool-result'
    )
  })

  it.each(['mcp:attach', 'mcp:tool-result', 'mcp:status'])(
    'does not come from another page: %s',
    async (channel) => {
      expect.assertions(1)

      await prepare()
      const frame = { url: 'https://evil.example/' }

      await expect(
        running().ipc.invokeFrom(frame, channel, '1', { ok: true, value: {} })
      ).rejects.toThrow('Access denied: sender')
    }
  )
})
