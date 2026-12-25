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

/**
The id a client gave its call. Clients count for themselves, so calls of two of them may share one.
*/
const SAME_ID = 1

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

    await expect(queue.submit(callFor('a'), SAME_ID)).resolves.toStrictEqual(
      refusal('not-ready', /not ready.*again in a few seconds/)
    )
    expect(sent).toStrictEqual([])

    queue.attach()
    const answer = queue.submit(callFor('b'), SAME_ID)
    queue.result(lastId(), done('b'))

    await expect(answer).resolves.toStrictEqual(done('b'))
  })

  it('runs one at a time, in the order they came', async () => {
    expect.assertions(4)

    const queue = attachedQueue()
    const answers = Promise.all(
      ['a', 'b', 'c'].map(async (tab) => queue.submit(callFor(tab), SAME_ID))
    )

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
    const answers = tabs.map(async (tab) => queue.submit(callFor(tab), SAME_ID))

    await expect(queue.submit(callFor('over'), SAME_ID)).resolves.toStrictEqual(
      refusal('busy', /Send this one again once another has been answered/)
    )

    queue.result(lastId(), done('0'))
    const taken = queue.submit(callFor('fits'), SAME_ID)
    for (const tab of [...tabs.slice(1), 'fits']) queue.result(lastId(), done(tab))

    await expect(Promise.all(answers)).resolves.toStrictEqual(tabs.map((tab) => done(tab)))
    await expect(taken).resolves.toStrictEqual(done('fits'))
    expect(sentTabs()).toStrictEqual([...tabs, 'fits'])
  })

  it('drops a result nobody waits for, and says so once without repeating it', async () => {
    expect.assertions(3)

    const queue = attachedQueue()
    const answer = queue.submit(callFor('a'), SAME_ID)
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
    const slow = queue.submit(callFor('slow'), SAME_ID)
    vi.advanceTimersByTime(MCP_CALL_TIMEOUT_MS)

    await expect(slow).resolves.toStrictEqual(refusal('timeout', UNKNOWN))

    const next = queue.submit(callFor('next'), SAME_ID)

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
    const answers = [
      queue.submit(callFor('slow'), SAME_ID),
      queue.submit(callFor('waits'), SAME_ID)
    ]
    vi.advanceTimersByTime(MCP_CALL_TIMEOUT_MS)

    await expect(answers[1]).resolves.toStrictEqual(
      refusal(
        'timeout',
        /not run, so it changed nothing.*later.*ask the user to turn .* off and on.*restart the studio/
      )
    )
    await expect(answers[0]).resolves.toStrictEqual(refusal('timeout', UNKNOWN))

    queue.result(lastId(), done('late'))

    expect(sentTabs()).toStrictEqual(['slow'])
  })

  it('gives each call its whole time from when it starts to run', async () => {
    expect.assertions(1)

    const queue = attachedQueue()
    const first = queue.submit(callFor('first'), SAME_ID)
    const second = queue.submit(callFor('second'), SAME_ID)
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
    const answers = [
      queue.submit(callFor('runs'), SAME_ID),
      queue.submit(callFor('waits'), SAME_ID)
    ]
    queue.pageReset()

    await expect(answers[0]).resolves.toStrictEqual(refusal('not-ready', UNKNOWN))
    await expect(answers[1]).resolves.toStrictEqual(refusal('not-ready', NOT_RUN))
    await expect(queue.submit(callFor('early'), SAME_ID)).resolves.toMatchObject({
      kind: 'not-ready'
    })

    // The page that had the call is gone, so its result never comes
    queue.attach()
    const next = queue.submit(callFor('next'), SAME_ID)

    expect(sentTabs()).toStrictEqual(['runs', 'next'])

    queue.result(lastId(), done('next'))

    await expect(next).resolves.toStrictEqual(done('next'))
  })

  it('answers every call when the server stops, and waits no more for the one that runs', async () => {
    expect.assertions(5)

    const queue = attachedQueue()
    const answers = [
      queue.submit(callFor('runs'), SAME_ID),
      queue.submit(callFor('waits'), SAME_ID)
    ]
    queue.stop()

    await expect(Promise.all(answers)).resolves.toStrictEqual([
      refusal('server-off', UNKNOWN),
      refusal('server-off', NOT_RUN)
    ])

    // The server is on again, and the page may have lost the call from before
    const next = queue.submit(callFor('next'), SAME_ID)

    expect(sentTabs()).toStrictEqual(['runs', 'next'])

    queue.result(sent[0]?.callId ?? 'none', done('late'))
    const last = queue.submit(callFor('last'), SAME_ID)

    expect(sentTabs()).toStrictEqual(['runs', 'next'])

    queue.result(lastId(), done('next'))
    queue.result(lastId(), done('last'))

    await expect(last).resolves.toStrictEqual(done('last'))
    await expect(next).resolves.toStrictEqual(done('next'))
  })
})

describe('calls of the MCP server that their client cancels', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('are answered and never run while they wait', async () => {
    expect.assertions(3)

    const queue = attachedQueue()
    const first = queue.submit(callFor('first'), 1)
    const dropped = queue.submit(callFor('dropped'), 2)
    const last = queue.submit(callFor('last'), 3)
    queue.cancel(2)

    await expect(dropped).resolves.toStrictEqual(
      refusal('cancelled', /not run, so it changed nothing.*may have come from another program/)
    )

    queue.result(lastId(), done('first'))
    queue.result(lastId(), done('last'))

    await expect(Promise.all([first, last])).resolves.toStrictEqual([done('first'), done('last')])
    expect(sentTabs()).toStrictEqual(['first', 'last'])
  })

  it.each([
    ['the one that runs has the id', [2, 1, 3]],
    ['two that wait have the id', [1, 2, 2]],
    ['the one that runs and one that waits have the id', [2, 2, 3]],
    ['none has the id', [1, 3, 4]],
    ['one has the id as text', [1, '2', 3]]
  ])('all run when %s', async (_name, ids) => {
    expect.assertions(2)

    const queue = attachedQueue()
    const answers = ids.map(async (id, index) => queue.submit(callFor(String(index)), id))
    queue.cancel(2)
    for (const index of ids.keys()) queue.result(lastId(), done(String(index)))

    await expect(Promise.all(answers)).resolves.toStrictEqual([done('0'), done('1'), done('2')])
    expect(sentTabs()).toStrictEqual(['0', '1', '2'])
  })
})
