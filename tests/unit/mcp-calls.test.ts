// The queue of the MCP server's calls: one runs in the window at a time, in the order they came,
// and each is answered once, whatever becomes of the window, the server or the time.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCallQueue, type CallQueue } from '../../src/main/mcp/calls'
import {
  MCP_CALL_TIMEOUT_MS,
  MCP_QUEUE_CAP,
  type McpToolCall,
  type McpToolRequest
} from '../../src/shared/mcp-tools'

const log = { info: vi.fn<(line: string) => void>(), warn: vi.fn<(line: string) => void>() }
const sent: McpToolCall[] = []
const send = (call: McpToolCall): void => {
  sent.push(call)
}

/**
A call that can be told from the others by its tab
*/
const callFor = (tabId: string): McpToolRequest => ({ tool: 'validate_plugin', args: { tabId } })

const sentTabs = (): string[] =>
  sent.map((call) => (call.tool === 'validate_plugin' ? call.args.tabId : call.tool))

const lastId = (): string => sent.at(-1)?.callId ?? 'none'

const done = (name: string) => ({ ok: true, value: { name } }) as const

const refusal = (kind: string, message: RegExp): unknown => ({
  ok: false,
  kind,
  message: expect.stringMatching(message) as unknown
})

/**
What every answer about a call that may have run says, and what one about a call that did not
*/
const UNKNOWN = /outcome unknown.*get_plugin.*before you repeat/
const NOT_RUN = /not run, so it changed nothing/

function attachedQueue(): CallQueue {
  const queue = createCallQueue({ send, log })
  queue.attach()
  return queue
}

function prepare(): void {
  vi.useFakeTimers()
  vi.clearAllMocks()
  sent.length = 0
}

function finish(): void {
  const left = vi.getTimerCount()
  vi.useRealTimers()

  expect(left, 'timers left running').toBe(0)
}

describe('calls of the MCP server', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('turns a call away until the page takes calls', async () => {
    expect.assertions(3)

    const queue = createCallQueue({ send, log })

    await expect(queue.submit(callFor('a'))).resolves.toStrictEqual(
      refusal('not-ready', /not ready.*again in a few seconds/)
    )
    expect(sent).toStrictEqual([])

    queue.attach()
    const answer = queue.submit(callFor('b'))
    queue.result(lastId(), done('b'))

    await expect(answer).resolves.toStrictEqual(done('b'))
  })

  it('runs one at a time, in the order they came', async () => {
    expect.assertions(4)

    const queue = attachedQueue()
    const answers = Promise.all(['a', 'b', 'c'].map(async (tab) => queue.submit(callFor(tab))))

    expect(sentTabs()).toStrictEqual(['a'])

    queue.result(lastId(), done('a'))

    expect(sentTabs()).toStrictEqual(['a', 'b'])

    queue.result(lastId(), done('b'))
    queue.result(lastId(), done('c'))

    await expect(answers).resolves.toStrictEqual([done('a'), done('b'), done('c')])
    expect(new Set(sent.map(({ callId }) => callId)).size).toBe(3)
  })

  it('takes no more calls than its limit, and takes one again when there is room', async () => {
    expect.assertions(4)

    const queue = attachedQueue()
    const tabs = Array.from({ length: MCP_QUEUE_CAP + 1 }, (_, index) => String(index))
    const answers = tabs.map(async (tab) => queue.submit(callFor(tab)))

    await expect(queue.submit(callFor('over'))).resolves.toStrictEqual(
      refusal('busy', /Send this one again once another has been answered/)
    )

    queue.result(lastId(), done('0'))
    const taken = queue.submit(callFor('fits'))
    for (const tab of [...tabs.slice(1), 'fits']) queue.result(lastId(), done(tab))

    await expect(Promise.all(answers)).resolves.toStrictEqual(tabs.map((tab) => done(tab)))
    await expect(taken).resolves.toStrictEqual(done('fits'))
    expect(sentTabs()).toStrictEqual([...tabs, 'fits'])
  })

  it('drops a result nobody waits for, and says so once without repeating it', async () => {
    expect.assertions(3)

    const queue = attachedQueue()
    const answer = queue.submit(callFor('a'))
    queue.result('made-up', done('x'))
    queue.result('made-up-too', done('x'))
    queue.result(lastId(), done('a'))
    queue.result(lastId(), done('again'))

    await expect(answer).resolves.toStrictEqual(done('a'))
    expect(log.warn).toHaveBeenCalledTimes(1)
    expect(log.warn.mock.lastCall?.[0]).not.toContain('made-up')
  })
})

describe('calls of the MCP server that take too long', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('answers the one that runs, and runs the next only once the late result is in', async () => {
    expect.assertions(5)

    const queue = attachedQueue()
    const slow = queue.submit(callFor('slow'))
    vi.advanceTimersByTime(MCP_CALL_TIMEOUT_MS)

    await expect(slow).resolves.toStrictEqual(refusal('timeout', UNKNOWN))

    const next = queue.submit(callFor('next'))

    expect(sentTabs()).toStrictEqual(['slow'])

    queue.result(lastId(), done('late'))

    expect(sentTabs()).toStrictEqual(['slow', 'next'])
    expect(log.warn.mock.calls).toStrictEqual([
      ['[mcp] validate_plugin: its result came too late and was dropped']
    ])

    queue.result(lastId(), done('next'))

    await expect(next).resolves.toStrictEqual(done('next'))
  })

  it('answers one that waited too long, and never runs it', async () => {
    expect.assertions(3)

    const queue = attachedQueue()
    const answers = [queue.submit(callFor('slow')), queue.submit(callFor('waits'))]
    vi.advanceTimersByTime(MCP_CALL_TIMEOUT_MS)

    await expect(answers[1]).resolves.toStrictEqual(refusal('timeout', NOT_RUN))
    await expect(answers[0]).resolves.toStrictEqual(refusal('timeout', UNKNOWN))

    queue.result(lastId(), done('late'))

    expect(sentTabs()).toStrictEqual(['slow'])
  })

  it('gives each call its whole time from when it starts to run', async () => {
    expect.assertions(1)

    const queue = attachedQueue()
    const first = queue.submit(callFor('first'))
    const second = queue.submit(callFor('second'))
    vi.advanceTimersByTime(MCP_CALL_TIMEOUT_MS - 1)
    queue.result(lastId(), done('first'))
    vi.advanceTimersByTime(MCP_CALL_TIMEOUT_MS - 1)
    queue.result(lastId(), done('second'))

    await expect(Promise.all([first, second])).resolves.toStrictEqual([
      done('first'),
      done('second')
    ])
  })
})

describe('calls of the MCP server that are cut short', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('answers every call when the page goes away, and starts afresh with the next page', async () => {
    expect.assertions(5)

    const queue = attachedQueue()
    const answers = [queue.submit(callFor('runs')), queue.submit(callFor('waits'))]
    queue.pageReset()

    await expect(answers[0]).resolves.toStrictEqual(refusal('not-ready', UNKNOWN))
    await expect(answers[1]).resolves.toStrictEqual(refusal('not-ready', NOT_RUN))
    await expect(queue.submit(callFor('early'))).resolves.toMatchObject({ kind: 'not-ready' })

    // The page that had the call is gone, so its result never comes
    queue.attach()
    const next = queue.submit(callFor('next'))

    expect(sentTabs()).toStrictEqual(['runs', 'next'])

    queue.result(lastId(), done('next'))

    await expect(next).resolves.toStrictEqual(done('next'))
  })

  it('answers every call when the server stops, and waits no more for the one that runs', async () => {
    expect.assertions(5)

    const queue = attachedQueue()
    const answers = [queue.submit(callFor('runs')), queue.submit(callFor('waits'))]
    queue.stop()

    await expect(Promise.all(answers)).resolves.toStrictEqual([
      refusal('server-off', UNKNOWN),
      refusal('server-off', NOT_RUN)
    ])

    // The server is on again, and the page may have lost the call from before
    const next = queue.submit(callFor('next'))

    expect(sentTabs()).toStrictEqual(['runs', 'next'])

    queue.result(sent[0]?.callId ?? 'none', done('late'))
    const last = queue.submit(callFor('last'))

    expect(sentTabs()).toStrictEqual(['runs', 'next'])

    queue.result(lastId(), done('next'))
    queue.result(lastId(), done('last'))

    await expect(last).resolves.toStrictEqual(done('last'))
    await expect(next).resolves.toStrictEqual(done('next'))
  })
})
