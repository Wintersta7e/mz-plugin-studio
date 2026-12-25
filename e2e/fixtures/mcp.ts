// What a flow needs to be a client of the app's MCP server: turning it on, its settings file, the
// official client, a bare request, the stdio relay, and what a call changed on disk. The key stays
// in this process: what is handed to the page or to main ends up in a kept trace.
import { execFile, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  MCP_RELAY_FILE,
  MCP_SETTINGS_FILE,
  type McpStatus,
  type McpToolRequest
} from '../../src/shared/mcp-tools'
import { sendRequest, type Door, type Received } from '../../tests/helpers/mcp-requests'
import { field, isList, isRecord, queueDialog, type LaunchedApp } from './app'

export interface McpAccess extends Door {
  url: string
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
How a client reaches the server that has the state `status`: at the address the app gives out,
which has to be the port that the settings file keeps
*/
export function accessOf({ url, state }: McpStatus, userDataDirectory: string): McpAccess {
  if (url === undefined) throw new Error(`the MCP server does not listen: ${state}`)
  const port = Number(new URL(url).port)
  const { port: savedPort, key } = readSettingsFile(userDataDirectory)
  if (savedPort !== port) {
    throw new Error(
      `${MCP_SETTINGS_FILE} has port ${String(savedPort)}, the server ${String(port)}`
    )
  }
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
The relay `npm run e2e:prepare` compiled; undefined off Windows, where there is none to run.
Throws when Windows lacks it, as every check of it would then check nothing.
*/
export function relayPath(): string | undefined {
  if (process.platform !== 'win32') return undefined
  const relay = path.join(process.cwd(), 'dist', MCP_RELAY_FILE)
  if (!existsSync(relay)) throw new Error(`no ${relay}: run npm run e2e:prepare first`)
  return relay
}

/**
What starts a relay for the app that has this profile
*/
function relayCommand(userDataDirectory: string): { command: string; args: string[] } {
  const command = relayPath()
  if (command === undefined) throw new Error('the relay runs on Windows only')
  return { command, args: ['--data-dir', userDataDirectory] }
}

/**
Has the official client start a relay and talk to the app through it; closing the client ends it
*/
export async function connectRelay(
  userDataDirectory: string
): Promise<{ client: Client; pid: number }> {
  const transport = new StdioClientTransport({
    ...relayCommand(userDataDirectory),
    stderr: 'ignore'
  })
  const client = new Client({ name: 'e2e', version: '0.0.0' })
  await client.connect(transport)
  const { pid } = transport
  if (typeof pid !== 'number') throw new TypeError('the relay has no process')
  return { client, pid }
}

export interface RelayRun {
  /**
  The exit code; none when it still ran after a time it never needs, and was then stopped
  */
  code: ChildProcess['exitCode']
  stdout: string
  stderr: string
}

const RELAY_RUN_MS = 20_000

/**
Runs a relay that is given `lines` and then the end of its input
*/
export async function runRelay(
  userDataDirectory: string,
  lines: readonly string[]
): Promise<RelayRun> {
  const { command, args } = relayCommand(userDataDirectory)
  return new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      { encoding: 'utf8', timeout: RELAY_RUN_MS, windowsHide: true },
      (_, stdout, stderr) => {
        resolve({ code: child.exitCode, stdout, stderr })
      }
    )
    // One that ends early breaks the pipe; what it wrote and its code then say more
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(`${lines.join('\n')}\n`)
  })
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
Every template list_templates names, page after page
*/
export async function listedTemplates(
  call: (request: McpToolRequest) => Promise<unknown>
): Promise<unknown[]> {
  const listed: unknown[] = []
  let offset: unknown = 0
  while (typeof offset === 'number') {
    const value = await call({ tool: 'list_templates', args: { offset } })
    listed.push(...listAt(value, 'templates', 'items'))
    offset = field(field(value, 'templates'), 'nextOffset')
  }
  return listed
}

/**
Sends one message on a connection of its own, as one that is kept may be cut off meanwhile;
rejects when nothing listens
*/
const post = async (
  { url, key }: Pick<McpAccess, 'url' | 'key'>,
  sent: object
): Promise<Received> =>
  sendRequest(
    { port: Number(new URL(url).port), key },
    { agent: false, body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...sent }) }
  )

/**
The HTTP status a key gets
*/
export async function statusFor(url: string, key: string): Promise<number | undefined> {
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
