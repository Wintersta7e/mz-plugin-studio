// The MCP endpoint over real loopback connections: who its front door turns away, what it answers,
// and the official client reading its tools. Every key here is made up at run time.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCallQueue } from '../../src/main/mcp/calls'
import {
  createMcpServer,
  type McpServer,
  type McpServerDependencies
} from '../../src/main/mcp/server'
import {
  MCP_INSTRUCTIONS,
  MCP_MAX_REQUEST_BYTES,
  MCP_QUEUE_CAP,
  MCP_TOOLS,
  type McpToolCall
} from '../../src/shared/mcp-tools'
import {
  ADMITTED,
  LATEST,
  message,
  PING,
  PONG,
  refusedRequests,
  sendRequest,
  startWith,
  STARTED_WITH,
  UNANSWERED,
  UNKNOWN,
  type Received,
  type Sent
} from '../helpers/mcp-requests'
import { MIB, nextOf, nextRequest, openRaw, type RawClient } from '../helpers/mcp-raw-client'

const KEY = 'a1'.repeat(32)
const NOT_READY = { kind: 'not-ready', message: 'No window yet' } as const

const lines: string[] = []
const log = {
  info: (line: string): void => {
    lines.push(line)
  },
  warn: (line: string): void => {
    lines.push(line)
  }
}
const onCall = vi.fn<McpServerDependencies['onCall']>()
const onCancel = vi.fn<McpServerDependencies['onCancel']>()

const current: { server?: McpServer; port: number } = { port: 0 }
const covered = { door: 0, protocol: 0 }

const send = async (sent: Sent): Promise<Received> =>
  sendRequest({ port: current.port, key: KEY }, sent)

/**
The JSON-RPC message a request is answered with
*/
async function ask(method: string, params?: object): Promise<unknown> {
  const { body } = await send({ body: message(method, params) })
  return JSON.parse(body)
}

/**
The official client, connected
*/
async function officialClient(): Promise<Client> {
  const client = new Client({ name: 'test', version: '0.0.0' })
  const url = new URL(`http://127.0.0.1:${String(current.port)}/mcp`)
  await client.connect(
    new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: `Bearer ${KEY}` } }
    })
  )
  return client
}

async function startServerWith(key: string): Promise<void> {
  current.server = createMcpServer({
    getKey: () => key,
    appVersion: '1.2.3',
    onCall,
    onCancel,
    log
  })
  current.port = await current.server.listen(0)
}

async function startServer(): Promise<void> {
  lines.length = 0
  onCancel.mockReset()
  onCall.mockReset().mockResolvedValue({ ok: false, ...NOT_READY })
  await startServerWith(KEY)
}

async function stopServer(): Promise<void> {
  await current.server?.close()
}

describe('front door of the MCP server', () => {
  beforeEach(startServer)

  afterEach(stopServer)

  afterAll(() => {
    process.stdout.write(`front door cases ${String(covered.door)}\n`)
  })

  it.each(refusedRequests(KEY))('refuses %s with %i', async (_name, status, sent) => {
    expect.assertions(3)

    covered.door += 1
    const answer = await send({ body: PING, ...sent })

    expect(answer.status).toBe(status)
    expect(JSON.parse(answer.body)).toMatchObject({ jsonrpc: '2.0', error: {} })
    expect(onCall).not.toHaveBeenCalled()
  })

  it.each(ADMITTED)('lets %s in', async (_name, sent) => {
    expect.assertions(2)

    covered.door += 1
    const answer = await send({ body: PING, ...sent })

    expect(answer.status).toBe(200)
    expect(answer.body).toBe(PONG)
  })
})

describe('front door of the MCP server: what it says', () => {
  beforeEach(startServer)

  afterEach(stopServer)

  it.each([
    ['no key', undefined],
    ['an empty key', 'Bearer '],
    ['any key', `Bearer ${KEY}`]
  ])('turns %s away while it has no key of its own', async (_name, Authorization) => {
    expect.hasAssertions()

    await stopServer()
    await startServerWith('')

    await expect(send({ headers: { Authorization }, body: PING })).resolves.toMatchObject({
      status: 401
    })
  })

  it('turns a body that says it is over the limit away before any of it comes', async () => {
    expect.hasAssertions()

    // Nothing follows the headers, so a server that waited for the body would never answer
    const headers = { 'Content-Length': String(MCP_MAX_REQUEST_BYTES + 1) }

    await expect(send({ headers })).resolves.toMatchObject({ status: 413 })
  })

  it('says which method and which kind of key it takes', async () => {
    expect.assertions(2)

    const get = await send({ method: 'GET' })
    const keyless = await send({ headers: { Authorization: undefined } })

    expect(get.headers.allow).toBe('POST')
    expect(keyless.headers['www-authenticate']).toBe('Bearer')
  })

  it('leaves the id out of an error about a body it cannot read', async () => {
    expect.assertions(2)

    const broken = await send({ body: '{' })
    const batch = await send({ body: '[]' })

    expect(JSON.parse(broken.body)).toStrictEqual({
      jsonrpc: '2.0',
      error: { code: -32_700, message: 'The body is not JSON in UTF-8' }
    })
    expect(JSON.parse(batch.body)).toStrictEqual({
      jsonrpc: '2.0',
      error: { code: -32_600, message: 'The body is not one JSON-RPC 2.0 message' }
    })
  })

  it('logs a reason once, and nothing a client sent', async () => {
    expect.assertions(2)

    const Authorization = `Bearer ${'c3'.repeat(32)}`
    await send({ headers: { Authorization } })
    await send({ headers: { Authorization } })
    await send({ headers: { Authorization } })
    await send({
      body: message('tools/call', { name: 'save_plugin', arguments: { tabId: 'my-tab' } })
    })
    await send({ body: message('tools/call', { name: 'my-tool' }) })

    expect(lines).toStrictEqual([
      '[mcp] Refused a request: The access key is missing or wrong',
      '[mcp] save_plugin: not-ready',
      '[mcp] Refused a request: Unknown tool'
    ])
    expect(lines.join('\n')).not.toMatch(/a1a1|c3c3|my-/)
  })

  it('drops the connection when a call fails, and keeps listening', async () => {
    expect.assertions(3)

    onCall.mockRejectedValueOnce(new Error(`secret ${KEY}`))
    const call = message('tools/call', { name: 'get_studio_state' })

    await expect(send({ body: call })).rejects.toThrow('socket hang up')
    await expect(send({ body: PING })).resolves.toMatchObject({ status: 200 })
    expect(lines).toStrictEqual(['[mcp] A request failed: Error'])
  })

  it('refuses a port that is taken, and frees its own when it closes', async () => {
    expect.assertions(2)

    const second = createMcpServer({
      getKey: () => KEY,
      appVersion: '1.2.3',
      onCall,
      onCancel,
      log
    })

    await expect(second.listen(current.port)).rejects.toMatchObject({ code: 'EADDRINUSE' })

    await stopServer()

    await expect(send({ body: PING })).rejects.toMatchObject({ code: 'ECONNREFUSED' })
  })
})

const rawClients: RawClient[] = []

/**
A client that has sent the head of a request with a body, to which `headers` are added
*/
async function sendHead(headers: readonly string[]): Promise<RawClient> {
  const client = await openRaw(current.port)
  rawClients.push(client)
  const head = [
    'POST /mcp HTTP/1.1',
    `Host: 127.0.0.1:${String(current.port)}`,
    'Content-Type: application/json',
    ...headers
  ]
  await client.write(`${head.join('\r\n')}\r\n\r\n`)
  return client
}

/**
Starts a server for which time passes only where a test says so
*/
async function startServerInStoppedTime(): Promise<void> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await startServer()
}

async function stopRawClients(): Promise<void> {
  for (const client of rawClients.splice(0)) client.destroy()
  await stopServer()
  vi.useRealTimers()
}

const chunkOf = (size: number): string => `${size.toString(16)}\r\n${'x'.repeat(size)}\r\n`

// More than the system holds for a connection, so all of it goes out only if the server reads it
const LARGE = 8 * MIB
const HOLDS_KEY = `Authorization: Bearer ${KEY}`
const SAYS_LENGTH = `Content-Length: ${String(LARGE)}`
const IN_CHUNKS = 'Transfer-Encoding: chunked'

describe('front door of the MCP server: a client that still sends', () => {
  beforeEach(startServerInStoppedTime)

  afterEach(stopRawClients)

  it.each([
    ['a body that says it is over the limit', 413, [HOLDS_KEY, SAYS_LENGTH], 'x'.repeat(LARGE)],
    [
      'a body over the limit that does not say so',
      413,
      [HOLDS_KEY, IN_CHUNKS],
      `${chunkOf(LARGE)}0\r\n\r\n`
    ],
    ['a large body without the key', 401, [SAYS_LENGTH], 'x'.repeat(LARGE)]
  ])(
    'gets its answer to %s whole after sending all of it',
    async (_name, status, headers, body) => {
      expect.assertions(3)

      const client = await sendHead(headers)
      await client.write(body)
      const { head, body: answer } = await client.readAll()

      expect(head).toMatch(new RegExp(String.raw`^HTTP/1\.1 ${String(status)} `))
      expect(head).toMatch(/^connection: close$/im)
      expect(JSON.parse(answer)).toMatchObject({ jsonrpc: '2.0', error: {} })
    }
  )

  it('is not read without end when it has no key', async () => {
    expect.assertions(2)

    const seen = nextRequest()
    const client = await sendHead([IN_CHUNKS])
    const { socket } = await seen
    const cutOff = nextOf(socket, 'close')
    const answer = client.readAll()
    const piece = chunkOf(MIB)
    let sent = 0
    try {
      for (; sent < 64; sent += 1) await client.write(piece)
    } catch {
      // Cut off, as it should be
    }
    client.destroy()
    await cutOff

    expect(socket.bytesRead).toBeLessThan(20 * MIB)
    await expect(answer).resolves.toMatchObject({
      head: expect.stringMatching(/^HTTP\/1\.1 401 /) as unknown
    })
  })

  it('does not hold its connection by sending little, or nothing', async () => {
    expect.assertions(3)

    const seen = nextRequest()
    const client = await sendHead([SAYS_LENGTH])
    const { request, socket } = await seen
    const answer = await client.readAnswer()
    const isOpenAfterAnswer = !socket.destroyed
    vi.advanceTimersByTime(1500)
    const byteRead = nextOf(request, 'data')
    await client.write('x')
    await byteRead
    const isOpenAfterByte = !socket.destroyed
    const cutOff = nextOf(socket, 'close')
    vi.advanceTimersByTime(1000)
    await cutOff

    expect(answer.head).toMatch(/^HTTP\/1\.1 401 /)
    expect({ isOpenAfterAnswer, isOpenAfterByte }).toStrictEqual({
      isOpenAfterAnswer: true,
      isOpenAfterByte: true
    })
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('front door of the MCP server: a refused client while the server goes', () => {
  beforeEach(startServerInStoppedTime)

  afterEach(stopRawClients)

  it.each([
    ['stops', async (server?: McpServer) => server?.close()],
    ['drops its connections', async (server?: McpServer) => server?.dropConnections()]
  ])('is cut off at once when the server %s', async (_name, cut) => {
    expect.assertions(3)

    const seen = nextRequest()
    const client = await sendHead([SAYS_LENGTH])
    const { request, socket } = await seen
    await client.readAnswer()

    expect(socket.destroyed).toBe(false)

    const ended = nextOf(request, 'close')
    await Promise.all([ended, cut(current.server)])

    expect(socket.destroyed).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('log of the MCP server', () => {
  beforeEach(startServer)

  afterEach(stopRawClients)

  it.each([
    ['a client that starts', startWith('2025-06-18'), 'Connected, protocol 2025-06-18'],
    [
      'a client that starts with another version',
      startWith('my-version'),
      `Connected, protocol ${LATEST}`
    ],
    ['an unknown method', { body: message('my/method') }, 'Refused a request: Method not found'],
    [
      'an unknown tool',
      { body: message('tools/call', { name: 'my-tool' }) },
      'Refused a request: Unknown tool'
    ],
    [
      'arguments that are no object',
      { body: message('tools/call', { name: 'get_plugin', arguments: ['my-tab'] }) },
      'get_plugin: invalid-arguments'
    ]
  ])('has one line about %s, in its own words', async (_name, sent, line) => {
    expect.assertions(1)

    await send(sent)

    expect(lines).toStrictEqual([`[mcp] ${line}`])
  })

  it('names each failure by its kind, also after a client that went away', async () => {
    expect.assertions(5)

    for (const count of [1, 2]) {
      const seen = nextRequest()
      const client = await sendHead([HOLDS_KEY, 'Content-Length: 10'])
      const { request } = await seen
      const lost = nextOf(request, 'close')
      client.destroy()
      await lost
      await send({ body: PING })

      expect(lines, `lost clients: ${String(count)}`).toStrictEqual([
        '[mcp] Refused a request: It could not be answered'
      ])
    }

    const unreadable = Object.assign(new RangeError(`my-text ${KEY}`), { code: 'ERR_OUT_OF_RANGE' })
    onCall.mockRejectedValueOnce(new TypeError(KEY)).mockRejectedValueOnce(unreadable)
    const body = message('tools/call', { name: 'get_studio_state' })

    await expect(send({ body })).rejects.toThrow('socket hang up')
    await expect(send({ body })).rejects.toThrow('socket hang up')
    expect(lines.slice(1)).toStrictEqual([
      '[mcp] A request failed: TypeError',
      '[mcp] A request failed: RangeError ERR_OUT_OF_RANGE'
    ])
  })

  it.each([
    [
      'is turned on again',
      async () => {
        await stopServer()
        current.port = (await current.server?.listen(0)) ?? 0
      }
    ],
    ['has a new key', async () => current.server?.dropConnections()]
  ])('repeats a reason once the server %s', async (_name, change) => {
    expect.assertions(1)

    const keyless = { headers: { Authorization: undefined } }
    const refusedTwice = Array.from({ length: 2 }, () => keyless)
    for (const sent of refusedTwice) await send(sent)
    await change()
    for (const sent of refusedTwice) await send(sent)
    const line = '[mcp] Refused a request: The access key is missing or wrong'

    expect(lines).toStrictEqual([line, line])
  })
})

describe('protocol of the MCP server', () => {
  beforeEach(startServer)

  afterEach(async () => {
    covered.protocol += 1
    await stopServer()
  })

  afterAll(() => {
    process.stdout.write(`protocol cases ${String(covered.protocol)}\n`)
  })

  it.each(STARTED_WITH)('answers a client that starts with %s in %s', async (asked, answered) => {
    expect.hasAssertions()

    const { body } = await send(startWith(asked))

    expect(JSON.parse(body)).toStrictEqual({
      jsonrpc: '2.0',
      id: 7,
      result: {
        protocolVersion: answered,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'mz-plugin-studio', version: '1.2.3' },
        instructions: MCP_INSTRUCTIONS
      }
    })
  })

  it.each(UNANSWERED)('takes %s without a word', async (_name, sent) => {
    expect.hasAssertions()

    const answer = await send({ body: JSON.stringify(sent) })

    expect({ status: answer.status, body: answer.body }).toStrictEqual({ status: 202, body: '' })
  })

  it.each([
    ['a number', { requestId: 5, reason: 'my-reason' }, [[5]]],
    ['a text', { requestId: 'five' }, [['five']]],
    ['nothing', {}, []],
    ['an object', { requestId: {} }, []]
  ])('hears which call is cancelled by %s', async (_name, params, cancelled) => {
    expect.assertions(3)

    const sent = { jsonrpc: '2.0', method: 'notifications/cancelled', params }
    const answer = await send({ body: JSON.stringify(sent) })

    expect({ status: answer.status, body: answer.body }).toStrictEqual({ status: 202, body: '' })
    expect(onCancel.mock.calls).toStrictEqual(cancelled)
    expect(lines).toStrictEqual([])
  })

  it('lists every tool in one line and one page', async () => {
    expect.assertions(3)

    const { body } = await send({ body: message('tools/list') })
    const answer: unknown = JSON.parse(body)
    const tools = MCP_TOOLS.map((name): unknown =>
      expect.objectContaining({
        name,
        title: expect.stringMatching(/./) as unknown,
        inputSchema: expect.objectContaining({ type: 'object' }) as unknown,
        annotations: expect.objectContaining({ openWorldHint: false }) as unknown
      })
    )
    process.stdout.write(`tools/list ${String(body.length)} characters\n`)

    expect(body).not.toContain('\n')
    expect(answer).toStrictEqual({ jsonrpc: '2.0', id: 7, result: { tools } })
    expect(tools).toHaveLength(11)
  })

  it.each(UNKNOWN)('answers %s with an error', async (_name, method, params, code) => {
    expect.assertions(2)

    await expect(ask(method, params)).resolves.toMatchObject({ id: 7, error: { code } })
    expect(onCall).not.toHaveBeenCalled()
  })
})

describe('protocol of the MCP server: calls', () => {
  beforeEach(startServer)

  afterEach(stopServer)

  it('answers a call with its value, as text and as an object', async () => {
    expect.assertions(2)

    onCall.mockResolvedValueOnce({ ok: true, value: { files: ['A.js'] } })

    await expect(ask('tools/call', { name: 'list_project_plugins' })).resolves.toStrictEqual({
      jsonrpc: '2.0',
      id: 7,
      result: {
        content: [{ type: 'text', text: '{"files":["A.js"]}' }],
        structuredContent: { files: ['A.js'] }
      }
    })
    expect(onCall.mock.calls).toStrictEqual([[{ tool: 'list_project_plugins', args: {} }, 7]])
  })

  it('refuses arguments the published schema does not allow, and tells no tool', async () => {
    expect.assertions(3)

    const args = { tabId: 'my-tab', operations: [{ op: 'setCustomCode', code: 7 }] }
    const refusal = {
      kind: 'invalid-arguments',
      message:
        '/operations/0/code must be a string. Nothing was done. Correct the arguments and call edit_plugin again.'
    }

    await expect(
      ask('tools/call', { name: 'edit_plugin', arguments: args })
    ).resolves.toMatchObject({ id: 7, result: { isError: true, structuredContent: refusal } })
    expect(onCall).not.toHaveBeenCalled()
    expect(lines).toStrictEqual(['[mcp] edit_plugin: invalid-arguments'])
  })

  it.each(MCP_TOOLS)(
    'says of a refused call to %s that nothing was done, and to send it corrected',
    async (name) => {
      expect.assertions(3)

      const next = `Nothing was done. Correct the arguments and call ${name} again.`
      const problem = new RegExp(String.raw`^/\w+ is (?:required|not a field here)\. ${next}$`)

      await expect(ask('tools/call', { name, arguments: { nonsense: 1 } })).resolves.toMatchObject({
        result: { structuredContent: { message: expect.stringMatching(problem) as unknown } }
      })
      await expect(ask('tools/call', { name, arguments: [] })).resolves.toMatchObject({
        error: { message: `arguments must be an object. ${next}` }
      })
      expect(onCall).not.toHaveBeenCalled()
    }
  )

  it('talks to the official client', async () => {
    expect.assertions(4)

    const client = await officialClient()
    const { tools } = await client.listTools()
    const result = await client.callTool({ name: 'get_studio_state' })
    await client.close()

    expect(client.getServerVersion()).toStrictEqual({ name: 'mz-plugin-studio', version: '1.2.3' })
    expect(client.getInstructions()).toBe(MCP_INSTRUCTIONS)
    expect(tools.map(({ name }) => name)).toStrictEqual([...MCP_TOOLS])
    expect(result).toStrictEqual({
      content: [{ type: 'text', text: JSON.stringify(NOT_READY) }],
      structuredContent: NOT_READY,
      isError: true
    })
  })
})

describe('protocol of the MCP server: calls it cannot take', () => {
  beforeEach(startServer)

  afterEach(stopServer)

  it('answers a call too many as a refusal of its tool, and says to send it again', async () => {
    expect.assertions(4)

    const queue = createCallQueue({ send: vi.fn<(call: McpToolCall) => void>(), log })
    queue.attach()
    onCall.mockImplementation(async (request, id) => queue.submit(request, id))
    const body = message('tools/call', { name: 'get_studio_state' })
    const taken = Array.from({ length: MCP_QUEUE_CAP + 1 }, async () => send({ body }))
    await expect.poll(() => onCall.mock.calls.length).toBe(taken.length)
    const client = await officialClient()
    const answer = await client.callTool({ name: 'get_studio_state' })
    await client.close()
    queue.stop()
    const answers = await Promise.all(taken)

    expect(answer).toMatchObject({
      isError: true,
      structuredContent: {
        kind: 'busy',
        message: expect.stringMatching(/Send this one again/) as unknown
      }
    })
    expect(answers.map(({ status }) => status)).toStrictEqual(taken.map(() => 200))
    expect(lines.filter((line) => line.endsWith(': busy'))).toStrictEqual([
      '[mcp] get_studio_state: busy'
    ])
  })

  it.each([
    ['stops', async (server: McpServer) => server.close()],
    ['drops its connections', async (server: McpServer) => server.dropConnections()]
  ])('lets the answer of a running call out before it %s', async (_name, cut) => {
    expect.assertions(3)

    const running = Promise.withResolvers<{ ok: true; value: { text: string } }>()
    const started = Promise.withResolvers<undefined>()
    onCall.mockImplementationOnce(async () => {
      started.resolve(undefined)
      return running.promise
    })
    const answer = send({ body: message('tools/call', { name: 'get_studio_state' }) })
    await started.promise
    const cutOff = current.server === undefined ? undefined : cut(current.server)
    // Far more than one write to the connection takes
    const value = { text: 'x'.repeat(500_000) }
    running.resolve({ ok: true, value })
    const { status, headers, body } = await answer
    await cutOff

    expect({ status, connection: headers.connection }).toStrictEqual({
      status: 200,
      connection: 'close'
    })
    expect(JSON.parse(body)).toMatchObject({ result: { structuredContent: value } })
    expect(onCall).toHaveBeenCalledTimes(1)
  })

  it('does not wait for ever for a call that is not answered', async () => {
    expect.assertions(2)

    const started = Promise.withResolvers<undefined>()
    onCall.mockImplementationOnce(async () => {
      started.resolve(undefined)
      return Promise.withResolvers<never>().promise
    })
    const answer = send({ body: message('tools/call', { name: 'get_studio_state' }) })
    await started.promise
    const outcomes = await Promise.allSettled([answer, current.server?.close()])

    expect(outcomes).toMatchObject([
      { status: 'rejected', reason: { code: 'ECONNRESET' } },
      { status: 'fulfilled' }
    ])
    expect(onCall).toHaveBeenCalledTimes(1)
  })
})
