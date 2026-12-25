// Every text the app shows about the MCP server, apart from the questions main asks before it turns
// the server on and before it makes a new key.
import type { McpStatus } from '../../../shared/ipc-types'

export const MCP_COPY = {
  tab: 'MCP',
  statusBar: 'MCP server on',
  statusBarFailed: 'MCP server not running',
  about:
    'Lets a program on this computer, such as an AI assistant, work on the plugins you have open here. It uses MCP, the Model Context Protocol. The server is off until you turn it on, and other computers cannot reach it.',
  access:
    'A program that has the access key can read and change your open plugins and save them into the open project. A saved plugin is code that your game runs.',
  provider: 'An AI assistant may send what it reads from your plugins to the company that runs it.',
  switchLabel: 'MCP server',
  copyConnection: 'Copy Connection',
  newKey: 'New Key',
  newPort: 'New Port',
  buttonsHelp:
    'Copy Connection puts the address and the access key on the clipboard, to paste into the program. Treat the key like a password. New Key makes the old key useless, so every program that connects to the address needs the new connection.',
  copied: 'Connection copied. It holds the access key, so paste it only where you need it.',
  keyMade:
    'New access key made. Copy the connection again for each program that connects to the address.',
  portMade:
    'The server has a new port and a new access key. Copy the connection again for each program that connects to the address.',
  failed: 'The MCP server did not do that:'
} as const

/**
What the server is doing and, on a line of its own, what went wrong with the last change, if
anything did
*/
export function mcpStatusText({ state, url = '', error = '' }: McpStatus): string {
  if (state === 'error') return `Not running: ${error}`
  const texts = {
    off: 'Off.',
    listening: `On, at ${url}`,
    'port-in-use':
      'Not running: its port is not available. Another program uses it, or the system keeps it for itself. Choose New Port to get a new port and a new access key, then copy the connection again for each program that connects to the address.'
  }
  if (error === '') return texts[state]
  // A server that is off may be so by that very change, or never have started; main then says which
  const outcome = state === 'off' ? error : `Your last change was not made: ${error}`
  return `${texts[state]}\n${outcome}`
}
