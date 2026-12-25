// What Copy Connection puts on the clipboard: the server's address and key, and on Windows, the
// one system that has the relay, how a client starts that instead. Each is there as lines to read
// and as the JSON that many clients take in their settings file.
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { MCP_RELAY_DATA_FOLDER, MCP_RELAY_FILE } from '../shared/mcp-tools'

/**
Where the app runs
*/
export interface McpHost {
  platform: NodeJS.Platform
  /**
  The folder of the portable exe the app was started from, if it was
  */
  portableDirectory: string | undefined
  /**
  The folder that holds each app's data folder
  */
  appData: string
}

const RELAY_DOWNLOAD = 'https://github.com/Wintersta7e/mz-plugin-studio/releases/latest'

async function isFile(file: string): Promise<boolean> {
  try {
    const stats = await stat(file)
    return stats.isFile()
  } catch {
    return false
  }
}

/**
One argument of a Windows command line, where a backslash before a quote takes the quote's meaning
*/
const quoted = (argument: string): string => `"${argument}${argument.endsWith('\\') ? '\\' : ''}"`

/**
The JSON that names `server` to a client
*/
const serverEntry = (server: object): string =>
  JSON.stringify({ mcpServers: { 'mz-plugin-studio': server } }, undefined, 2)

async function relayLines(userData: string, host: McpHost): Promise<string[]> {
  const { portableDirectory, appData } = host
  const besideApp =
    portableDirectory === undefined ? undefined : path.join(portableDirectory, MCP_RELAY_FILE)
  const relay = besideApp !== undefined && (await isFile(besideApp)) ? besideApp : undefined
  // As Windows compares paths, without regard to case
  const isDefaultFolder =
    path.win32.relative(path.win32.join(appData, MCP_RELAY_DATA_FOLDER), userData) === ''
  const command = relay ?? `<folder>\\${MCP_RELAY_FILE}`
  const line = [quoted(command), ...(isDefaultFolder ? [] : ['--data-dir', quoted(userData)])]
  return [
    '',
    `Command, for a client that starts a program instead: ${line.join(' ')}`,
    'The same command as JSON:',
    serverEntry({ command, args: isDefaultFolder ? [] : ['--data-dir', userData] }),
    ...(relay === undefined
      ? [
          `Download ${MCP_RELAY_FILE} from ${RELAY_DOWNLOAD} and replace <folder> with the folder it is in, in the JSON with each backslash written twice.`
        ]
      : [])
  ]
}

export async function connectionText(
  { url, key }: { url: string; key: string },
  userData: string,
  host: McpHost
): Promise<string> {
  const Authorization = `Bearer ${key}`
  const lines = [
    `URL: ${url}`,
    `Authorization: ${Authorization}`,
    '',
    'JSON, for a client that is set up with a file:',
    serverEntry({ type: 'http', url, headers: { Authorization } })
  ]
  if (host.platform === 'win32') lines.push(...(await relayLines(userData, host)))
  return `${lines.join('\n')}\n`
}
