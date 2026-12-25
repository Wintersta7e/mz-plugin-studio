// What a flow needs to be a client of the app's MCP server: turning it on, its settings file, the
// official client, a bare request, and what a call changed on disk. The key stays in this process:
// what is handed to the page or to main ends up in a kept trace.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { request } from 'node:http'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  MCP_PROTOCOL_VERSIONS,
  MCP_SETTINGS_FILE,
  type McpStatus,
  type McpToolRequest
} from '../../src/shared/mcp-tools'
import { field, isList, isRecord, queueDialog, type LaunchedApp } from './app'

export interface McpAccess {
  url: string
  port: number
  key: string
}

interface McpSettingsFile {
  enabled: boolean
  port: number
  key: string
}

/**
The file in the profile that keeps the server's port and key
*/
export const settingsFile = (userDataDirectory: string): string =>
  path.join(userDataDirectory, MCP_SETTINGS_FILE)

/**
Reads the settings file of a server that has listened; its text is in no error, as it has the key
*/
export function readSettingsFile(userDataDirectory: string): McpSettingsFile {
  const parsed: unknown = JSON.parse(readFileSync(settingsFile(userDataDirectory), 'utf8'))
  const { enabled, port, key } = isRecord(parsed) ? parsed : {}
  if (typeof enabled !== 'boolean' || typeof port !== 'number' || typeof key !== 'string') {
    throw new TypeError(`${MCP_SETTINGS_FILE} is not the settings of a server that has listened`)
  }
  return { enabled, port, key }
}

/**
How a client reaches the server that has the state `status`
*/
export function accessOf({ url, state }: McpStatus, userDataDirectory: string): McpAccess {
  if (url === undefined) throw new Error(`the MCP server does not listen: ${state}`)
  const { port, key } = readSettingsFile(userDataDirectory)
  return { url, port, key }
}

/**
Turns the server on as the user does who answers main's question with yes
*/
export async function enableMcp({ app, page, userDataDir }: LaunchedApp): Promise<McpAccess> {
  await queueDialog(app, 'showMessageBox', 'confirm')
  const status = await page.evaluate(async () => globalThis.api.mcp.configure({ enabled: true }))
  return accessOf(status, userDataDir)
}

export async function connectClient({ url, key }: McpAccess): Promise<Client> {
  const client = new Client({ name: 'e2e', version: '0.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${key}` } }
    })
  )
  return client
}

/**
What a tool answered: its value, or its refusal as `{ kind, message }`
*/
export interface ToolAnswer {
  isError: boolean
  value: unknown
}

/**
The answer in `result`, all that the client got for a call
*/
export const toolAnswer = (result: unknown): ToolAnswer => {
  if (!isRecord(result)) throw new TypeError('a tool call was answered without a result')
  return { isError: result['isError'] === true, value: result['structuredContent'] }
}

export async function callTool(
  client: Client,
  { tool, args }: McpToolRequest
): Promise<ToolAnswer> {
  return toolAnswer(await client.callTool({ name: tool, arguments: { ...args } }))
}

export function textAt(value: unknown, ...keys: string[]): string {
  let found = value
  for (const key of keys) found = field(found, key)
  if (typeof found !== 'string') throw new TypeError(`no text at ${keys.join('.')}`)
  return found
}

export function listAt(value: unknown, ...keys: string[]): unknown[] {
  let found = value
  for (const key of keys) found = field(found, key)
  if (!isList(found)) throw new TypeError(`no list at ${keys.join('.')}`)
  return found
}

/**
Sends one message on a connection of its own, as one that is kept may be cut off meanwhile;
rejects when nothing listens
*/
async function post(
  { url, key }: Pick<McpAccess, 'url' | 'key'>,
  message: object
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const sent = request(
      url,
      {
        method: 'POST',
        agent: false,
        headers: {
          Authorization: `Bearer ${key}`,
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': MCP_PROTOCOL_VERSIONS[0]
        }
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk)
        })
        response.on('error', reject)
        response.on('end', () => {
          resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString() })
        })
      }
    )
    sent.on('error', reject)
    sent.end(JSON.stringify({ jsonrpc: '2.0', id: 1, ...message }))
  })
}

/**
The HTTP status a key gets
*/
export async function statusFor(url: string, key: string): Promise<number> {
  const { status } = await post({ url, key }, { method: 'ping' })
  return status
}

/**
Calls a tool without a session, which works from the moment the server listens
*/
export async function callOnce(
  access: Pick<McpAccess, 'url' | 'key'>,
  { tool, args }: McpToolRequest
): Promise<ToolAnswer> {
  const { status, body } = await post(access, {
    method: 'tools/call',
    params: { name: tool, arguments: args }
  })
  const parsed: unknown = JSON.parse(body)
  if (status !== 200 || !isRecord(parsed)) throw new Error(`HTTP ${String(status)}: ${body}`)
  return toolAnswer(parsed['result'])
}

export const sha256 = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex')

type Manifest = Map<string, { size: number; mtimeNs: bigint }>

/**
Every file below `root`, by its path from there, with what a write to it changes
*/
export function projectManifest(root: string): Manifest {
  const manifest: Manifest = new Map()
  const entries = readdirSync(root, { encoding: 'utf8', recursive: true })
  for (const entry of entries) {
    const stats = statSync(path.join(root, entry), { bigint: true })
    if (!stats.isFile()) continue
    const { size, mtimeNs } = stats
    manifest.set(entry.split(path.sep).join('/'), { size: Number(size), mtimeNs })
  }
  return manifest
}

/**
The files that were added, written or taken away between two manifests
*/
export function changedFiles(before: Manifest, after: Manifest): string[] {
  const files = new Set([...before.keys(), ...after.keys()])
  return [...files].filter((file) => {
    const [old, now] = [before.get(file), after.get(file)]
    return old?.size !== now?.size || old?.mtimeNs !== now?.mtimeNs
  })
}
