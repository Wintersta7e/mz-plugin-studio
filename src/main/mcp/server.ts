// The MCP endpoint's listener: loopback only, and a front door that refuses every request not
// from a client on this computer that holds the key, before it reads the request's body.
import { timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { MCP_MAX_REQUEST_BYTES, MCP_PATH } from '../../shared/mcp-tools'
import { answerMessage, refusalBody, type ProtocolDependencies } from './protocol'

const LOOPBACK = '127.0.0.1'

export interface McpServerDependencies extends ProtocolDependencies {
  getKey(): string
}

export interface McpServer {
  /**
  Listens on `port`, or on a free one for 0, and answers the port; rejects with the bind's error
  */
  listen(port: number): Promise<number>
  /**
  Drops every open connection and goes on listening, for a key that is no longer good
  */
  dropConnections(): void
  /**
  Stops listening and drops every connection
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
The request's body, or undefined once it passes the limit; the rest is then left unread
*/
async function readBody(request: IncomingMessage): Promise<Buffer | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  return new Promise((resolve, reject) => {
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MCP_MAX_REQUEST_BYTES) {
        request.pause()
        resolve(undefined)
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      resolve(Buffer.concat(chunks))
    })
    request.on('error', reject)
  })
}

interface Reply {
  status: number
  body?: object
  headers?: Record<string, string>
}

/**
Sends one line of JSON: a client that speaks over stdio gets the body as a line
*/
function send(response: ServerResponse, { status, body, headers }: Reply): void {
  if (body === undefined) {
    response.writeHead(status, headers).end()
    return
  }
  response
    .writeHead(status, { ...headers, 'Content-Type': 'application/json' })
    .end(JSON.stringify(body))
}

export function createMcpServer(dependencies: McpServerDependencies): McpServer {
  const { log } = dependencies
  const current: { server?: Server } = {}
  // The reasons are the fixed texts of this folder, so a client cannot fill the log
  const loggedReasons = new Set<string>()
  const logOnce = (reason: string): void => {
    if (loggedReasons.has(reason)) return
    loggedReasons.add(reason)
    log.warn(`[mcp] Refused a request: ${reason}`)
  }

  const replyTo = async (request: IncomingMessage, port: number): Promise<Reply> => {
    const refuse = ({ status, reason, headers }: Refusal): Reply => {
      logOnce(reason)
      // The body may be unread, so what follows on this connection cannot be told apart from it
      return { status, body: refusalBody(reason), headers: { ...headers, Connection: 'close' } }
    }
    const refusal = refusalOf(request, port, dependencies.getKey())
    if (refusal !== undefined) return refuse(refusal)
    const body = await readBody(request)
    if (body === undefined) return refuse(TOO_LARGE)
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
      send(response, await replyTo(request, port))
    } catch {
      // The client went away mid-request, or a call failed; the error may quote what was sent
      logOnce('It could not be answered')
      response.destroy()
    }
  }

  return {
    listen: async (port) =>
      new Promise((resolve, reject) => {
        const server = createServer()
        server.once('error', reject)
        server.listen({ port, host: LOOPBACK, exclusive: true }, () => {
          const address = server.address()
          const bound = typeof address === 'object' && address !== null ? address.port : port
          server.off('error', reject)
          server.on('error', (error) => {
            log.warn(`[mcp] The listener failed: ${error.message}`)
          })
          server.on('request', (request, response) => {
            void answer(request, response, bound)
          })
          current.server = server
          resolve(bound)
        })
      }),
    dropConnections: () => {
      current.server?.closeAllConnections()
    },
    close: async () => {
      const { server } = current
      if (server === undefined) return
      delete current.server
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve()
        })
        server.closeAllConnections()
      })
    }
  }
}
