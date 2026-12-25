// The text Copy Connection puts on the clipboard. Only Windows has the relay, a program that a
// client starts when it cannot call an address; the text names it where it is, or says where to get
// it. The key is made up.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { connectionText, type McpHost } from '../../src/main/mcp-connection'
import { MCP_RELAY_DATA_FOLDER } from '../../src/shared/mcp-tools'

const URL_AND_KEY = { url: 'http://127.0.0.1:50000/mcp', key: 'a1'.repeat(32) }
const PLAIN = `URL: http://127.0.0.1:50000/mcp\nAuthorization: Bearer ${'a1'.repeat(32)}\n`
const RELAY = 'mz-plugin-studio-mcp-relay.exe'
const APP_DATA = String.raw`C:\Profile\Roaming`
const DEFAULT_FOLDER = String.raw`C:\Profile\Roaming\mz-plugin-studio`
const LABEL = 'Command, for a client that starts a program instead:'
const DOWNLOAD = `Download ${RELAY} from https://github.com/Wintersta7e/mz-plugin-studio/releases/latest and replace <folder> with the folder it is in.\n`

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
  const text = await textOn(host, userData)
  return text.startsWith(PLAIN) ? text.slice(PLAIN.length) : `not after the two lines: ${text}`
}

describe('copied connection of the MCP server', () => {
  beforeEach(() => {
    state.directory = mkdtempSync(path.join(tmpdir(), 'mcp connection-'))
  })

  afterEach(() => {
    rmSync(state.directory, { recursive: true, force: true })
  })

  it("takes the app's own name for the folder the relay looks in", () => {
    expect.assertions(1)

    // Electron names the data folder after the package
    const manifest: unknown = JSON.parse(readFileSync('package.json', 'utf8'))

    expect(manifest).toMatchObject({ name: MCP_RELAY_DATA_FOLDER })
  })

  it.each(['linux', 'darwin'] as const)(
    'is the address and the key alone on %s',
    async (platform) => {
      expect.assertions(1)

      writeFileSync(path.join(state.directory, RELAY), '')

      await expect(textOn({ platform }, '/srv/profile')).resolves.toBe(PLAIN)
    }
  )

  it('names the relay beside the portable app by its full path, in quotes', async () => {
    expect.assertions(1)

    const relay = path.join(state.directory, RELAY)
    writeFileSync(relay, '')

    await expect(relayPart({})).resolves.toBe(`${LABEL} "${relay}"\n`)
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

    await expect(relayPart({})).resolves.toBe(`${LABEL} "<folder>\\${RELAY}"\n${DOWNLOAD}`)
  })

  it('says where to get the relay when the app is not the portable one', async () => {
    expect.assertions(1)

    await expect(relayPart({ portableDirectory: undefined })).resolves.toBe(
      `${LABEL} "<folder>\\${RELAY}"\n${DOWNLOAD}`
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
      `${LABEL} "<folder>\\${RELAY}"${option}\n${DOWNLOAD}`
    )

    writeFileSync(relay, '')

    await expect(relayPart({}, folder)).resolves.toBe(`${LABEL} "${relay}"${option}\n`)
  })
})
