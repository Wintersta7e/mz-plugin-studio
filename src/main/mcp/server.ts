// The MCP endpoint's listener: loopback only, and a front door that refuses every request not
// from a client on this computer that holds the key, before it reads the request's body.
import { timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { MCP_MAX_REQUEST_BYTES, MCP_PATH } from '../../shared/mcp-tools'
import { answerMessage, refusalBody, type ProtocolDependencies } from './protocol'

const LOOPBACK = '127.0.0.1'

/**
How long a client has to take the answers still going out before its connection is dropped
*/
const LAST_ANSWERS_MS = 500

/**
How much, and for how long, a client may go on sending after its request was refused
*/
const DISCARDED_BYTES = 16 * MCP_MAX_REQUEST_BYTES
const DISCARDING_MS = 2000

export interface McpServerDependencies extends ProtocolDependencies {
  getKey(): string
}

export interface McpServer {
  /**
  Listens on `port`, or on a free one for 0, and answers the port; rejects with the bind's error
  */
  listen(port: number): Promise<number>
  /**
  Drops every open connection and goes on listening, for a key that is no longer good. A call that
  runs gets its answer out first, so whoever runs it has to answer it soon.
  */
  dropConnections(): Promise<void>
  /**
  Stops listening and drops every connection, in the same way
  */
  close(): Promise<void>
}

interface Refusal {
  status: number
  reason: string
  headers?: Record<string, string>
}

const TOO_LARGE: Refusal = { status: 413, reason: 'The body is too large' }

/**
Whether a request holds the key. A request that names none and a server that has none never match,
not even each other.
*/
function isKeyHeld(authorization: string | undefined, key: string): boolean {
  const bearer = /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1]
  if (bearer === undefined || key === '') return false
  const given = Buffer.from(bearer)
  const expected = Buffer.from(key)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/**
Why a request is refused on its headers alone, or undefined. The order is part of the contract: a
page in a browser is turned away by its `Host` or `Origin` before anything tells it more.
*/
function refusalOf(request: IncomingMessage, port: number, key: string): Refusal | undefined {
  const { host, origin, authorization } = request.headers
  const ownHosts = [`${LOOPBACK}:${String(port)}`, `localhost:${String(port)}`]
  if (host === undefined || !ownHosts.includes(host.toLowerCase())) {
    return { status: 403, reason: 'The Host header is not this server' }
  }
  if (origin !== undefined) return { status: 403, reason: 'Requests from a web page are refused' }
  if (request.url !== MCP_PATH) return { status: 404, reason: `The only path is ${MCP_PATH}` }
  if (request.method !== 'POST') {
    return { status: 405, reason: 'The only method is POST', headers: { Allow: 'POST' } }
  }
  if (!isKeyHeld(authorization, key)) {
    return {
      status: 401,
      reason: 'The access key is missing or wrong',
      headers: { 'WWW-Authenticate': 'Bearer' }
    }
  }
  const [mediaType = ''] = (request.headers['content-type'] ?? '').split(';', 1)
  if (mediaType.trim().toLowerCase() !== 'application/json') {
    return { status: 415, reason: 'The Content-Type must be application/json' }
  }
  return Number(request.headers['content-length'] ?? 0) > MCP_MAX_REQUEST_BYTES
    ? TOO_LARGE
    : undefined
}

/**
The request's body, or undefined once it passes the limit; the rest is then not read yet
*/
async function readBody(request: IncomingMessage): Promise<Buffer | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  return new Promise((resolve, reject) => {
    const keep = (chunk: Buffer): void => {
      size += chunk.length
      if (size > MCP_MAX_REQUEST_BYTES) {
        request.off('data', keep).pause()
        chunks.length = 0
        resolve(undefined)
        return
      }
      chunks.push(chunk)
    }
    request.on('data', keep)
    request.on('end', () => {
      resolve(Buffer.concat(chunks))
    })
    request.on('error', reject)
  })
}

/**
Reads what is left of a refused request and throws it away, then calls `end`: at the body's end, or
once the client has sent too much or taken too long. A connection closed with bytes unread is
reset, and a client that still sends then fails before it reads its answer.
*/
function discardRest(request: IncomingMessage, end: () => void): void {
  let size = 0
  const discard = (chunk: Buffer): void => {
    size += chunk.length
    if (size > DISCARDED_BYTES) stop()
  }
  const timer = setTimeout(stop, DISCARDING_MS)
  function stop(): void {
    clearTimeout(timer)
    request.off('data', discard).pause()
    end()
  }
  request.once('end', stop)
  // The connection may be lost, or dropped, before any of that
  request.once('close', () => {
    clearTimeout(timer)
  })
  request.on('data', discard).resume()
}

interface Reply {
  status: number
  body?: object
  headers?: Record<string, string>
  /**
  The request, when its body was not read to the end
  */
  unread?: IncomingMessage
}

function refusalReply(request: IncomingMessage, { status, reason, headers }: Refusal): Reply {
  // The body may never end, so the connection is not kept for another request
  const all = { ...headers, Connection: 'close' }
  return { status, body: refusalBody(reason), headers: all, unread: request }
}

/**
Sends one line of JSON: a client that speaks over stdio gets the body as a line
*/
function send(response: ServerResponse, { status, body, headers, unread }: Reply): void {
  if (body === undefined) {
    response.writeHead(status, headers).end()
    return
  }
  const text = JSON.stringify(body)
  response.writeHead(status, {
    ...headers,
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(text)
  })
  if (unread === undefined) {
    response.end(text)
    return
  }
  // The client has the whole answer now; ending the response is what closes the connection
  response.write(text)
  discardRest(unread, () => {
    response.end()
  })
}

/**
The open connections of a server, and which of them wait for an answer
*/
interface Connections {
  add: (socket: Socket) => void
  /**
  The request of `response` was read whole, and is being answered
  */
  addAnswering(response: ServerResponse): void
  /**
  Drops every connection: one with an answer under way once that is out, the others now
  */
  drop(server: Server): Promise<void>
}

function createConnections(): Connections {
  const open = new Set<Socket>()
  const answering = new Set<ServerResponse>()
  return {
    add: (socket) => {
      open.add(socket)
      socket.once('close', () => {
        open.delete(socket)
      })
    },
    addAnswering: (response) => {
      answering.add(response)
      response.once('close', () => {
        answering.delete(response)
      })
    },
    drop: async (server) => {
      const last = [...answering]
      const kept = new Set(last.map(({ socket }) => socket))
      for (const socket of open) if (!kept.has(socket)) socket.destroy()
      // The answer then says that it is the connection's last, and nothing is read after it
      for (const response of last) response.shouldKeepAlive = false
      const signal = AbortSignal.timeout(LAST_ANSWERS_MS)
      await Promise.allSettled(last.map(async (response) => once(response, 'close', { signal })))
      server.closeAllConnections()
    }
  }
}

const codeOf = (error: unknown): string | undefined =>
  error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined

/**
What kind of error it is. Its message may quote what a client sent, so that is never part of it.
*/
function kindOf(error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error
  return [name, codeOf(error)].filter((part) => part !== undefined).join(' ')
}

export function createMcpServer(dependencies: McpServerDependencies): McpServer {
  const { log } = dependencies
  const current: { server?: Server } = {}
  const connections = createConnections()
  // The reasons are the fixed texts of this folder, and each is logged once, so a client cannot fill
  // the log. A start and a new key begin again: whom they turn away is what the log is read for.
  const loggedReasons = new Set<string>()
  const logOnce = (reason: string): void => {
    if (loggedReasons.has(reason)) return
    loggedReasons.add(reason)
    log.warn(`[mcp] Refused a request: ${reason}`)
  }

  const replyTo = async (
    request: IncomingMessage,
    response: ServerResponse,
    port: number
  ): Promise<Reply> => {
    const refuse = (refused: Refusal): Reply => {
      logOnce(refused.reason)
      return refusalReply(request, refused)
    }
    const refusal = refusalOf(request, port, dependencies.getKey())
    if (refusal !== undefined) return refuse(refusal)
    const body = await readBody(request)
    if (body === undefined) return refuse(TOO_LARGE)
    connections.addAnswering(response)
    const version = request.headers['mcp-protocol-version']
    const answer = await answerMessage(body, version?.toString(), dependencies)
    if (answer.refusal !== undefined) logOnce(answer.refusal)
    return answer
  }

  const answer = async (
    request: IncomingMessage,
    response: ServerResponse,
    port: number
  ): Promise<void> => {
    try {
      send(response, await replyTo(request, response, port))
    } catch (error) {
      // A client that goes away is no news; anything else is a defect, and each one may be another
      if (codeOf(error) === 'ECONNRESET') logOnce('It could not be answered')
      else log.warn(`[mcp] A request failed: ${kindOf(error)}`)
      response.destroy()
    }
  }

  return {
    listen: async (port) =>
      new Promise((resolve, reject) => {
        loggedReasons.clear()
        const server = createServer()
        server.once('error', reject)
        server.listen({ port, host: LOOPBACK, exclusive: true }, () => {
          const address = server.address()
          const bound = typeof address === 'object' && address !== null ? address.port : port
          server.off('error', reject)
          server.on('error', (error) => {
            log.warn(`[mcp] The listener failed: ${error.message}`)
          })
          server.on('connection', connections.add)
          server.on('request', (request, response) => {
            void answer(request, response, bound)
          })
          current.server = server
          resolve(bound)
        })
      }),
    dropConnections: async () => {
      // First, as clients with the old key are turned away from now on
      loggedReasons.clear()
      if (current.server !== undefined) await connections.drop(current.server)
    },
    close: async () => {
      const { server } = current
      if (server === undefined) return
      delete current.server
      const closed = Promise.withResolvers<undefined>()
      server.close(() => {
        closed.resolve(undefined)
      })
      await connections.drop(server)
      await closed.promise
    }
  }
}
