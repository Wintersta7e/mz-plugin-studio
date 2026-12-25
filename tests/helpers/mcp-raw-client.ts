// A client of the MCP endpoint that writes and reads when a test says so, where Node's own reads
// an answer while it sends; and the server's side of a request, to see what became of it.
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { once } from 'node:events'
import { IncomingMessage } from 'node:http'
import { connect, type Socket } from 'node:net'
import type { Readable } from 'node:stream'

export const MIB = 1_048_576

interface RawAnswer {
  head: string
  body: string
}

export interface RawClient {
  /**
  Resolves once the system took all of `text`; rejects when the connection is gone before that
  */
  write(text: string): Promise<void>
  /**
  What came until the head and the body it announces are there; the connection may stay open
  */
  readAnswer(): Promise<RawAnswer>
  /**
  All that came until the connection ended, in whichever way
  */
  readAll(): Promise<RawAnswer>
  destroy(): void
}

function answerIn(text: string): RawAnswer {
  const [head = '', body = ''] = text.split('\r\n\r\n', 2)
  return { head, body }
}

function isWhole({ head, body }: RawAnswer): boolean {
  const length = /^content-length: (\d+)$/im.exec(head)?.[1]
  return length !== undefined && Buffer.byteLength(body) >= Number(length)
}

/**
A connection to `port` that reads nothing until it is asked to
*/
export async function openRaw(port: number): Promise<RawClient> {
  const socket = connect({ host: '127.0.0.1', port })
  socket.pause()
  await once(socket, 'connect')
  let text = ''
  socket.setEncoding('utf8')
  // A write that fails says so itself
  socket.on('error', () => undefined)
  const read = async (isDone: () => boolean): Promise<RawAnswer> =>
    new Promise((resolve) => {
      const settle = (): void => {
        resolve(answerIn(text))
      }
      socket.on('data', (chunk: string) => {
        text += chunk
        if (isDone()) settle()
      })
      socket.once('close', settle)
      if (socket.destroyed) settle()
      socket.resume()
    })
  return {
    write: async (piece) =>
      new Promise((resolve, reject) => {
        socket.write(piece, (error) => {
          if (error) reject(error)
          else resolve()
        })
      }),
    readAnswer: async () => read(() => isWhole(answerIn(text))),
    readAll: async () => read(() => false),
    destroy: () => {
      socket.destroy()
    }
  }
}

/**
Resolves at the next `event` of `stream`; an error does not reject it, as it closes the stream too
*/
export async function nextOf(stream: Readable, event: 'data' | 'close'): Promise<void> {
  return new Promise((resolve) => {
    stream.once(event, () => {
      resolve()
    })
  })
}

interface SeenRequest {
  request: IncomingMessage
  /**
  The server's end of the connection
  */
  socket: Socket
}

/**
The next request a server of this process gets
*/
export async function nextRequest(): Promise<SeenRequest> {
  const channel = 'http.server.request.start'
  return new Promise((resolve, reject) => {
    const take = (message: unknown): void => {
      unsubscribe(channel, take)
      const request: unknown =
        typeof message === 'object' && message !== null && 'request' in message
          ? message.request
          : undefined
      if (request instanceof IncomingMessage) resolve({ request, socket: request.socket })
      else reject(new TypeError('Node reported a request without its message'))
    }
    subscribe(channel, take)
  })
}
