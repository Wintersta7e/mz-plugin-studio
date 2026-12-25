// The calls on their way to the window. One runs there at a time, in the order they came in, and
// each is answered once: by its result, or by the reason there is none. The client is a program
// that reads the reason and decides what to do, so each says whether the call may have run, and
// what to do next.
import {
  MCP_CALL_TIMEOUT_MS,
  MCP_QUEUE_CAP,
  type McpToolCall,
  type McpToolRequest,
  type McpToolResult,
  type TransportRefusalKind
} from '../../shared/mcp-tools'
import type { McpCallAnswer, McpLog, RequestId } from './protocol'

interface CallQueueDependencies {
  /**
  Hands a call to the window's page, which answers it through `result`
  */
  send: (call: McpToolCall) => void
  log: McpLog
}

export interface CallQueue {
  /**
  Takes calls from now on: the page is ready to run them
  */
  attach(): void
  /**
  Runs a call once every earlier one is through, or refuses it when too many wait already; `id` is
  the one its client gave it
  */
  submit(request: McpToolRequest, id: RequestId): Promise<McpCallAnswer>
  /**
  Drops the call its client named `id`, if it still waits. Clients count for themselves and nothing
  tells them apart, so it stays when another call has the same id.
  */
  cancel(id: RequestId): void
  /**
  Takes the page's answer to the call it was sent as `callId`
  */
  result(callId: string, result: McpToolResult): void
  /**
  Answers every call, as the page that would have run them is gone, and takes none until `attach`
  */
  pageReset(): void
  /**
  Answers every call, as their clients are about to be cut off, and waits for none of them
  */
  stop(): void
}

interface Call {
  readonly id: RequestId
  readonly sent: McpToolCall
  readonly answer: (answer: McpCallAnswer) => void
  readonly timer: NodeJS.Timeout
  isAnswered: boolean
}

interface QueueState {
  isAttached: boolean
  running?: Call
  waiting: Call[]
  count: number
}

const UNKNOWN =
  'outcome unknown. Call get_studio_state and get_plugin to see what was done before you repeat it.'
const NOT_RUN = 'not run, so it changed nothing.'

/**
Why a call ends without its result: when it runs already, and when it still waits
*/
const CUT_SHORT: Record<
  Exclude<TransportRefusalKind, 'invalid-arguments' | 'busy' | 'cancelled'>,
  { running: string; waiting: string }
> = {
  timeout: {
    running: `The call took too long: ${UNKNOWN}`,
    waiting: `The studio was busy with an earlier call for too long: ${NOT_RUN} Send it again later. If that does not help, ask the user to turn the MCP server off and on in the studio's Settings and, if that changes nothing, to restart the studio.`
  },
  'not-ready': {
    running: `The studio window was reloaded or stopped while the call ran: ${UNKNOWN}`,
    waiting: `The studio window was reloaded or stopped before the call ran: ${NOT_RUN} Send it again.`
  },
  'server-off': {
    running: `The MCP server was stopped, or its key was changed, while the call ran. Once you are connected again: ${UNKNOWN}`,
    waiting: `The MCP server was stopped, or its key was changed, before the call ran: ${NOT_RUN} Send it again once you are connected again.`
  }
}

const NOT_READY: McpCallAnswer = {
  ok: false,
  kind: 'not-ready',
  message:
    'The studio window is not ready to run tools. Try again in a few seconds; if that does not help, ask the user to look at the studio.'
}

const BUSY: McpCallAnswer = {
  ok: false,
  kind: 'busy',
  message: 'Too many calls are waiting. Send this one again once another has been answered.'
}

const CANCELLED: McpCallAnswer = {
  ok: false,
  kind: 'cancelled',
  message: `The call was cancelled before it ran: ${NOT_RUN} Send it again only if it is still wanted: the cancel may have come from another program, whose call had the same id.`
}

function settle(call: Call, answer: McpCallAnswer): void {
  clearTimeout(call.timer)
  call.isAnswered = true
  call.answer(answer)
}

/**
The waiting call its client named `id`, or undefined when that may be another client's call
*/
function onlyWaiting(id: RequestId, { running, waiting }: QueueState): Call | undefined {
  const named = [running, ...waiting].filter((call) => call?.id === id)
  return named.length === 1 && named[0] !== running ? named[0] : undefined
}

export function createCallQueue({ send, log }: CallQueueDependencies): CallQueue {
  const state: QueueState = { isAttached: false, waiting: [], count: 0 }
  const unknownResult = { isLogged: false }

  const cutShort = (call: Call, kind: keyof typeof CUT_SHORT): void => {
    const { running, waiting } = CUT_SHORT[kind]
    settle(call, { ok: false, kind, message: call === state.running ? running : waiting })
  }

  const runNext = (): void => {
    if (state.running !== undefined) return
    const next = state.waiting.shift()
    if (next === undefined) return
    state.running = next
    // The time it waited does not count against it
    next.timer.refresh()
    send(next.sent)
  }

  // A call that ran out of time stays the running one: the page may still work on it, and a next
  // one would then run beside it
  const expire = (callId: string): void => {
    const late = [state.running, ...state.waiting].find((call) => call?.sent.callId === callId)
    if (late === undefined) return
    cutShort(late, 'timeout')
    state.waiting = state.waiting.filter((call) => call !== late)
  }

  const cutAllShort = (kind: keyof typeof CUT_SHORT): void => {
    const { running } = state
    if (running?.isAnswered === false) cutShort(running, kind)
    for (const call of state.waiting.splice(0)) cutShort(call, kind)
  }

  return {
    attach: () => {
      state.isAttached = true
    },
    submit: async (request, id) => {
      if (!state.isAttached) return NOT_READY
      if (state.waiting.length >= MCP_QUEUE_CAP) return BUSY
      state.count += 1
      const callId = String(state.count)
      const { promise, resolve } = Promise.withResolvers<McpCallAnswer>()
      state.waiting.push({
        id,
        sent: { callId, ...request },
        answer: resolve,
        timer: setTimeout(expire, MCP_CALL_TIMEOUT_MS, callId),
        isAnswered: false
      })
      runNext()
      return promise
    },
    cancel: (id) => {
      const call = onlyWaiting(id, state)
      if (call === undefined) return
      state.waiting = state.waiting.filter((other) => other !== call)
      settle(call, CANCELLED)
    },
    result: (callId, result) => {
      const { running } = state
      if (running?.sent.callId !== callId) {
        // The id is the page's own text, so it is not repeated
        if (!unknownResult.isLogged) log.warn('[mcp] Dropped a result that answers no running call')
        unknownResult.isLogged = true
        return
      }
      if (running.isAnswered) {
        log.warn(`[mcp] ${running.sent.tool}: its result came too late and was dropped`)
      } else {
        settle(running, result)
      }
      delete state.running
      runNext()
    },
    pageReset: () => {
      state.isAttached = false
      cutAllShort('not-ready')
      delete state.running
    },
    stop: () => {
      cutAllShort('server-off')
      // The page may have lost the one that runs: waiting on for it would hold up every later call,
      // and nothing the user can do would end that. If it still works on it, its own queue keeps the
      // next one behind it, and the late result is dropped by its id.
      delete state.running
    }
  }
}
