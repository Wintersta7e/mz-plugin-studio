// Compiles the stdio relay of the MCP server, relay/mz-plugin-studio-mcp-relay.cs, to dist/, from
// the repository root and on Windows only: with the C# compiler of the .NET Framework that every
// Windows has, so the build downloads nothing for it. A warning fails it, as nothing else here
// checks C#. Prints the file and its size.
import { spawnSync } from 'node:child_process'
import { mkdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const COMPILER = String.raw`Microsoft.NET\Framework64\v4.0.30319\csc.exe`

export const RELAY_SOURCE = 'relay/mz-plugin-studio-mcp-relay.cs'
export const RELAY_OUTPUT = 'dist/mz-plugin-studio-mcp-relay.exe'
// The compiler takes a name after a forward slash for a file in the current folder
export const COMPILER_ARGUMENTS = [
  '/nologo',
  '/noconfig',
  '/warnaserror',
  '/optimize+',
  '/target:exe',
  '/reference:System.dll',
  '/reference:System.Web.Extensions.dll',
  `/out:${path.win32.normalize(RELAY_OUTPUT)}`,
  path.win32.normalize(RELAY_SOURCE)
]

export function compileRelay() {
  if (process.platform !== 'win32') throw new Error('the relay is compiled on Windows only')
  const compiler = path.join(process.env['SystemRoot'] ?? String.raw`C:\Windows`, COMPILER)
  mkdirSync(path.join(ROOT, path.dirname(RELAY_OUTPUT)), { recursive: true })
  const result = spawnSync(compiler, COMPILER_ARGUMENTS, { cwd: ROOT, stdio: 'inherit' })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) throw new Error(`${compiler} exited ${String(result.status)}`)
  const { size } = statSync(path.join(ROOT, RELAY_OUTPUT))
  process.stdout.write(`relay: compiled ${RELAY_OUTPUT}, ${String(size)} bytes\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  compileRelay()
}
