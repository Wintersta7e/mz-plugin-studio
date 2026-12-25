// The MCP server's settings file in the app's user data folder: whether the server is on, its
// port, its access key and the process that listens. Only main writes it; the relay reads it too.
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { MCP_SETTINGS_FILE } from '../shared/mcp-tools'
import { replaceFile } from './atomic-write'
import { isFileNotFound } from './file-access'
import { isRecord } from './ipc/arguments'

export interface McpSettings {
  enabled: boolean
  /**
  The port the server keeps across starts; none before its first
  */
  port?: number
  key: string
  /**
  The process that listened on the port last; none before the first did. The relay hands the key to
  no other. It stays when the server stops, as after a crash.
  */
  pid?: number
  /**
  When that process was created, in whole milliseconds since 1970: the system gives the number of
  one that ended to a later one, which this tells apart. The relay hands out no key without it.
  */
  pidCreatedAt?: number | undefined
}

/**
An absent file and one that cannot be read are kept apart: the second may hold a key in use, so
nothing may write over it
*/
type McpSettingsRead =
  | { kind: 'absent' }
  | { kind: 'unreadable'; reason: string }
  | { kind: 'invalid' }
  | { kind: 'ok'; settings: McpSettings }

const KEY = /^[0-9a-f]{64}$/
/**
Readable by the user alone, as the file holds the key
*/
const PRIVATE_MODE = 0o600

const isPort = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 65_535

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1

/**
The settings in `value`, or undefined when a known field is wrong. An unknown one is left out, not
refused: a later version may have added it, and a refusal would end in a new key for every client.
*/
function checkSettings(value: unknown): McpSettings | undefined {
  if (!isRecord(value)) return undefined
  const { enabled, port, key, pid, pidCreatedAt } = value
  if (typeof enabled !== 'boolean' || typeof key !== 'string' || !KEY.test(key)) return undefined
  if (port !== undefined && !isPort(port)) return undefined
  if (pid !== undefined && !isPositiveInteger(pid)) return undefined
  if (pidCreatedAt !== undefined && !isPositiveInteger(pidCreatedAt)) return undefined
  return {
    enabled,
    ...(port !== undefined && { port }),
    key,
    ...(pid !== undefined && { pid }),
    ...(pidCreatedAt !== undefined && { pidCreatedAt })
  }
}

export async function readMcpSettings(directory: string): Promise<McpSettingsRead> {
  let text: string
  try {
    text = await readFile(path.join(directory, MCP_SETTINGS_FILE), 'utf8')
  } catch (error) {
    if (isFileNotFound(error)) return { kind: 'absent' }
    return { kind: 'unreadable', reason: error instanceof Error ? error.message : String(error) }
  }
  try {
    const settings = checkSettings(JSON.parse(text))
    return settings === undefined ? { kind: 'invalid' } : { kind: 'ok', settings }
  } catch {
    // The parser's message quotes the text, which may hold a key
    return { kind: 'invalid' }
  }
}

export function createMcpKey(): string {
  return randomBytes(32).toString('hex')
}

/**
Writes the settings file, whole or not at all; `doesExist` says whether a read found one
*/
export async function writeMcpSettings(
  directory: string,
  settings: McpSettings,
  doesExist: boolean
): Promise<void> {
  const bytes = Buffer.from(`${JSON.stringify(settings, undefined, 2)}\n`)
  await replaceFile(path.join(directory, MCP_SETTINGS_FILE), bytes, doesExist, PRIVATE_MODE)
}
