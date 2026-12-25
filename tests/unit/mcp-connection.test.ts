// The text Copy Connection puts on the clipboard. Only Windows has the relay, a program that a
// client starts when it cannot call an address; the text names it where it is, or says where to get
// it. Each way to connect is also there as JSON for a client's settings file. The key is made up.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { connectionText, type McpHost } from '../../src/main/mcp-connection'
import { MCP_RELAY_DATA_FOLDER } from '../../src/shared/mcp-tools'
import { connectionParts } from '../helpers/mcp-connection-text'

const URL_AND_KEY = { url: 'http://127.0.0.1:50000/mcp', key: 'a1'.repeat(32) }
const PLAIN = `URL: http://127.0.0.1:50000/mcp\nAuthorization: Bearer ${'a1'.repeat(32)}\n\nJSON, for a client that is set up with a file:\n{}\n`
const HTTP_SERVER = {
  type: 'http',
  url: 'http://127.0.0.1:50000/mcp',
  headers: { Authorization: `Bearer ${'a1'.repeat(32)}` }
}
const RELAY = 'mz-plugin-studio-mcp-relay.exe'
const APP_DATA = String.raw`C:\Profile\Roaming`
const DEFAULT_FOLDER = String.raw`C:\Profile\Roaming\mz-plugin-studio`
const LABEL = 'Command, for a client that starts a program instead:'
const DOWNLOAD = `Download ${RELAY} from https://github.com/Wintersta7e/mz-plugin-studio/releases/latest and replace <folder> with the folder it is in, in the JSON with each backslash written twice.\n`
const SAME_AS_JSON = 'The same command as JSON:\n{}\n'

const state = { directory: '' }

const textOn = async (host: Partial<McpHost>, userData = DEFAULT_FOLDER): Promise<string> =>
  connectionText(URL_AND_KEY, userData, {
    platform: 'win32',
    portableDirectory: state.directory,
    appData: APP_DATA,
    ...host
  })

/**
What the text says after the address and the key, which have to stay as they are
*/
async function relayPart(host: Partial<McpHost>, userData?: string): Promise<string> {
  const { lines } = connectionParts(await textOn(host, userData))
  const before = `${PLAIN}\n`
  return lines.startsWith(before) ? lines.slice(before.length) : `not after the address: ${lines}`
}

/**
The servers in the text's JSON, one for each way to connect
*/
async function servers(host: Partial<McpHost>, userData?: string): Promise<unknown[]> {
  return connectionParts(await textOn(host, userData)).blocks
}

const entry = (server: object): object => ({ mcpServers: { 'mz-plugin-studio': server } })

function prepare(): void {
  state.directory = mkdtempSync(path.join(tmpdir(), 'mcp connection-'))
}

function clear(): void {
  rmSync(state.directory, { recursive: true, force: true })
}

describe('copied connection of the MCP server', () => {
  beforeEach(prepare)

  afterEach(clear)

  it("takes the app's own name for the folder the relay looks in", () => {
    expect.assertions(1)

    // Electron names the data folder after the package
    const manifest: unknown = JSON.parse(readFileSync('package.json', 'utf8'))

    expect(manifest).toMatchObject({ name: MCP_RELAY_DATA_FOLDER })
  })

  it.each(['linux', 'darwin'] as const)(
    'is the address and the key alone, as lines and as JSON, on %s',
    async (platform) => {
      expect.assertions(1)

      writeFileSync(path.join(state.directory, RELAY), '')

      expect(connectionParts(await textOn({ platform }, '/srv/profile'))).toStrictEqual({
        lines: PLAIN,
        blocks: [entry(HTTP_SERVER)]
      })
    }
  )

  it('names the relay beside the portable app by its full path, in quotes', async () => {
    expect.assertions(1)

    const relay = path.join(state.directory, RELAY)
    writeFileSync(relay, '')

    await expect(relayPart({})).resolves.toBe(`${LABEL} "${relay}"\n${SAME_AS_JSON}`)
  })

  it.each([
    ['the relay is not beside the portable app', () => undefined],
    [
      'a folder has its name',
      () => {
        mkdirSync(path.join(state.directory, RELAY))
      }
    ]
  ])('says where to get the relay when %s', async (_name, arrange) => {
    expect.assertions(1)

    arrange()

    await expect(relayPart({})).resolves.toBe(
      `${LABEL} "<folder>\\${RELAY}"\n${SAME_AS_JSON}${DOWNLOAD}`
    )
  })

  it('says where to get the relay when the app is not the portable one', async () => {
    expect.assertions(1)

    await expect(relayPart({ portableDirectory: undefined })).resolves.toBe(
      `${LABEL} "<folder>\\${RELAY}"\n${SAME_AS_JSON}${DOWNLOAD}`
    )
  })

  it.each([
    [String.raw`D:\My Profile`, String.raw` --data-dir "D:\My Profile"`],
    // A backslash before the closing quote would make the quote part of the path
    ['D:\\', String.raw` --data-dir "D:\\"`],
    [`${DEFAULT_FOLDER}-2`, ` --data-dir "${DEFAULT_FOLDER}-2"`],
    [DEFAULT_FOLDER.toUpperCase(), '']
  ])('tells the relay about the data folder %s only when it needs that', async (folder, option) => {
    expect.assertions(2)

    const relay = path.join(state.directory, RELAY)

    await expect(relayPart({}, folder)).resolves.toBe(
      `${LABEL} "<folder>\\${RELAY}"${option}\n${SAME_AS_JSON}${DOWNLOAD}`
    )

    writeFileSync(relay, '')

    await expect(relayPart({}, folder)).resolves.toBe(
      `${LABEL} "${relay}"${option}\n${SAME_AS_JSON}`
    )
  })
})

describe('copied JSON of the MCP server', () => {
  beforeEach(prepare)

  afterEach(clear)

  it.each([
    [String.raw`D:\My Profile`, ['--data-dir', String.raw`D:\My Profile`]],
    // Quotes and doubled backslashes are for a command line; a client adds its own
    ['D:\\', ['--data-dir', 'D:\\']],
    [DEFAULT_FOLDER, []]
  ])('has JSON that starts the relay for the data folder %s', async (folder, args) => {
    expect.assertions(2)

    const missing = String.raw`<folder>\mz-plugin-studio-mcp-relay.exe`

    await expect(servers({}, folder)).resolves.toStrictEqual([
      entry(HTTP_SERVER),
      entry({ command: missing, args })
    ])

    // Its folder has a space in its name
    const relay = path.join(state.directory, RELAY)
    writeFileSync(relay, '')

    await expect(servers({}, folder)).resolves.toStrictEqual([
      entry(HTTP_SERVER),
      entry({ command: relay, args })
    ])
  })
})
