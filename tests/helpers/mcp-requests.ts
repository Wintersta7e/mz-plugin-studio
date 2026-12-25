// Requests to the MCP endpoint and what it answers them, for the tests of the server alone and
// those of the packaged app: each entry is right in every way but the one it is named after.
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { MCP_MAX_REQUEST_BYTES } from '../../src/shared/mcp-tools'

export const LATEST = '2025-11-25'

/**
Where the endpoint listens, and the key it takes
*/
export interface Door {
  port: number
  key: string
}

export interface Sent {
  method?: string
  path?: string
  /**
  The name in the Host header, which gets the port behind it
  */
  host?: string
  headers?: Record<string, string | undefined>
  body?: string | Buffer
  /**
  `false` for a connection of its own, as one that is kept may be cut off meanwhile
  */
  agent?: false
}

export interface Received {
  status: number | undefined
  headers: IncomingHttpHeaders
  body: string
}

/**
Sends a request that is right in every way but those named; a header set to undefined is left out.
Rejects when nothing listens
*/
export async function sendRequest(
  { port, key }: Door,
  { method = 'POST', path = '/mcp', host = '127.0.0.1', headers, body = '', agent }: Sent
): Promise<Received> {
  const all: Record<string, string | undefined> = {
    Host: `${host}:${String(port)}`,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    'MCP-Protocol-Version': LATEST,
    ...headers
  }
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      { host: '127.0.0.1', port, method, path, ...(agent === false && { agent }) },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk)
        })
        response.on('error', reject)
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          resolve({ status: response.statusCode, headers: response.headers, body: text })
        })
      }
    )
    outgoing.on('error', reject)
    for (const [name, value] of Object.entries(all)) {
      if (value !== undefined) outgoing.setHeader(name, value)
    }
    outgoing.end(body)
  })
}

export const message = (method: string, params?: object): string =>
  JSON.stringify({ jsonrpc: '2.0', id: 7, method, params })

export const PING = message('ping')
export const PONG = '{"jsonrpc":"2.0","id":7,"result":{}}'

/**
A key of the right length that is not the server's
*/
export const WRONG_KEY = 'b2'.repeat(32)

/**
Requests the front door of a server with `key` turns away: what is wrong, the status, and the
request. One that names no body is sent with PING.
*/
export const refusedRequests = (key: string): [string, number, Sent][] => [
  ['another host name', 403, { headers: { Host: 'evil.example' } }],
  ['another port in Host', 403, { headers: { Host: '127.0.0.1:1' } }],
  ['the origin of a web page', 403, { headers: { Origin: 'https://evil.example' } }],
  ['its own origin', 403, { headers: { Origin: 'http://127.0.0.1' } }],
  ['another path', 404, { path: '/x' }],
  ['GET', 405, { method: 'GET', body: '' }],
  ['no key', 401, { headers: { Authorization: undefined } }],
  ['a wrong key of the right length', 401, { headers: { Authorization: `Bearer ${WRONG_KEY}` } }],
  ['a longer key', 401, { headers: { Authorization: `Bearer ${key}0` } }],
  ['the key in another scheme', 401, { headers: { Authorization: `Basic ${key}` } }],
  ['another content type', 415, { headers: { 'Content-Type': 'text/plain' } }],
  ['a body over the limit', 413, { body: 'x'.repeat(MCP_MAX_REQUEST_BYTES + 1) }],
  [
    'a body over the limit that does not say so',
    413,
    { headers: { 'Transfer-Encoding': 'chunked' }, body: 'x'.repeat(MCP_MAX_REQUEST_BYTES + 1) }
  ],
  ['a body that is no JSON', 400, { body: '{' }],
  ['a body that is not UTF-8', 400, { body: Buffer.from([0x22, 0xff, 0x22]) }],
  ['a batch', 400, { body: `[${PING}]` }],
  ['an object that is no JSON-RPC', 400, { body: '{}' }],
  ['an id of null', 400, { body: '{"jsonrpc":"2.0","id":null,"method":"ping"}' }],
  ['no protocol version', 400, { headers: { 'MCP-Protocol-Version': undefined } }],
  ['an unsupported protocol version', 400, { headers: { 'MCP-Protocol-Version': '2025-03-26' } }]
]

/**
Requests the front door lets in although they look unlike most; sent with PING, answered with PONG
*/
export const ADMITTED: [string, Sent][] = [
  ['localhost in capitals', { host: 'LOCALHOST' }],
  [
    'a content type with a charset',
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
  ],
  ['the older protocol version', { headers: { 'MCP-Protocol-Version': '2025-06-18' } }],
  ['a body at the limit', { body: PING.padEnd(MCP_MAX_REQUEST_BYTES) }]
]

/**
The protocol version a client starts with, and the one it is answered in
*/
export const STARTED_WITH: [string, string][] = [
  ['2025-11-25', '2025-11-25'],
  ['2025-06-18', '2025-06-18'],
  ['2024-11-05', LATEST]
]

/**
Starts as a client does, which has no protocol version to name yet
*/
export const startWith = (protocolVersion: string): Sent => ({
  headers: { 'MCP-Protocol-Version': undefined },
  body: message('initialize', { protocolVersion })
})

/**
Messages taken with 202 and no body
*/
export const UNANSWERED: [string, object][] = [
  ['a notification', { jsonrpc: '2.0', method: 'notifications/initialized' }],
  ['a response', { jsonrpc: '2.0', id: 1, result: {} }]
]

/**
Requests for what there is not: the method, its parameters, and the code of the error
*/
export const UNKNOWN: [string, string, object | undefined, number][] = [
  ['a method it does not have', 'resources/list', undefined, -32_601],
  ['a tool it does not have', 'tools/call', { name: 'format_disk' }, -32_602],
  ['arguments that are no object', 'tools/call', { name: 'get_plugin', arguments: [] }, -32_602]
]
