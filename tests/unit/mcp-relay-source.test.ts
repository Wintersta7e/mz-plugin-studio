// The stdio relay is one C# file that no JavaScript check reads. What it must agree on with the
// app is compared here with the app's own values: the settings file and its fields, the address,
// the time limit. So is what it may never do, such as listen, or ask a proxy.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { RELAY_OUTPUT, RELAY_SOURCE } from '../../scripts/compile-relay.mjs'
import { createMcpKey, writeMcpSettings } from '../../src/main/mcp-settings'
import {
  MCP_CALL_TIMEOUT_MS,
  MCP_MAX_REQUEST_BYTES,
  MCP_PATH,
  MCP_RELAY_DATA_FOLDER,
  MCP_RELAY_FILE,
  MCP_SETTINGS_FILE
} from '../../src/shared/mcp-tools'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const source = readFileSync(path.join(ROOT, RELAY_SOURCE), 'utf8')
// A comment may name what the code must not hold, and a text may hold the marks of a comment
const code = source.replaceAll(/(["'])(?:\\.|(?!\1).)*\1|\/\/.*/g, (found) =>
  found.startsWith('//') ? '' : found
)

const CONSTANT = /\bconst (?:int|string) (\w+) =\s*("(?:[^"\\\n]|\\.)*"|\d+);/g
const constants = new Map<string, unknown>()
for (const [, name = '', value = ''] of code.matchAll(CONSTANT)) {
  constants.set(name, JSON.parse(value))
}
/**
The text of a constant, or `name` itself when it is the name of none
*/
const textOf = (name: string): string => {
  const text = constants.get(name)
  return typeof text === 'string' ? text : name
}
const timesNamed = (name: string): number =>
  code.match(new RegExp(String.raw`\b${name}\b`, 'g'))?.length ?? 0

/**
A top-level text of the packager's configuration, which the app's own file properties come from
*/
function builderSetting(name: string): string {
  const config = readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8')
  const value = new RegExp(`^${name}: '?([^'\n]+)'?$`, 'm').exec(config)?.[1]
  if (value === undefined) throw new Error(`electron-builder.yml sets no ${name}`)
  return value
}

/**
The fields of a settings file that holds all of them, as the app writes it
*/
async function writtenFields(): Promise<string[]> {
  const directory = mkdtempSync(path.join(tmpdir(), 'mcp-relay-'))
  try {
    const settings = { enabled: true, port: 1, key: createMcpKey(), pid: 1, pidCreatedAt: 1 }
    await writeMcpSettings(directory, settings, false)
    const text = readFileSync(path.join(directory, MCP_SETTINGS_FILE), 'utf8')
    const written: unknown = JSON.parse(text)
    return typeof written === 'object' && written !== null ? Object.keys(written) : []
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

describe('source of the stdio relay', () => {
  it('holds the values of the app, and uses each', async () => {
    expect.hasAssertions()

    const [enabled, port, key, pid, pidCreatedAt] = await writtenFields()
    const expected = new Map<string, unknown>([
      ['SettingsFile', MCP_SETTINGS_FILE],
      ['DataFolder', MCP_RELAY_DATA_FOLDER],
      ['ServerPath', MCP_PATH],
      ['LargestMessage', MCP_MAX_REQUEST_BYTES],
      ['EnabledField', enabled],
      ['PortField', port],
      ['KeyField', key],
      ['PidField', pid],
      ['PidCreatedAtField', pidCreatedAt]
    ])
    process.stdout.write(`relay values compared ${String(expected.size)}\n`)

    expect(expected.size).toBeGreaterThan(0)
    expect(new Map(expected.keys().map((name) => [name, constants.get(name)]))).toStrictEqual(
      expected
    )
    expect(
      constants
        .keys()
        .filter((name) => timesNamed(name) < 2)
        .toArray()
    ).toStrictEqual([])
  })

  it('is compiled to the file the app looks for', () => {
    expect(path.basename(RELAY_OUTPUT)).toBe(MCP_RELAY_FILE)
    expect(path.parse(RELAY_SOURCE).name).toBe(path.parse(MCP_RELAY_FILE).name)
  })

  it('names the app, its owner and its licence in the file properties, and no version', () => {
    const attributes = code.matchAll(/^\[assembly: (\w+)\("([^"\n]*)"\)\]$/gm)

    // One the pattern cannot read would else go unseen
    expect(timesNamed('assembly')).toBe(3)
    expect(new Map(attributes.map(([, name, value]) => [name, value]))).toStrictEqual(
      new Map([
        ['AssemblyTitle', `${builderSetting('productName')} MCP relay`],
        ['AssemblyProduct', `${builderSetting('productName')} MCP relay`],
        ['AssemblyCopyright', `${builderSetting('copyright')}, MIT License`]
      ])
    )
  })

  it('waits longer than a call may wait and then run', () => {
    expect(constants.get('TimeLimitMs')).toBeGreaterThan(2 * MCP_CALL_TIMEOUT_MS)
  })

  it('is ASCII only, as the compiler reads any other text in the code page of its system', () => {
    expect(source.length).toBeGreaterThan(0)
    expect(source).toMatch(/^[\n\u{20}-\u{7E}]*$/u)
  })

  it('reads JSON to a depth it survives, and makes no object of a type the text names', () => {
    // Windows' reader ends the program at a depth between 2000 and 3000
    expect(constants.get('MostLevels')).toBeLessThanOrEqual(1000)
    expect(code).toContain('RecursionLimit = MostLevels')
    expect(code.match(/new JavaScriptSerializer\b(?!\s*\{)/g)).toBeNull()
    expect(code).not.toContain('TypeResolver')
    // A wrong escape throws the last of these, and one nobody catches ends the program
    expect(
      ['ArgumentException', 'InvalidOperationException', 'FormatException'].filter(
        (name) => !code.includes(`catch (${name})`)
      )
    ).toStrictEqual([])
  })

  it('sends what the server asks for, straight to it, and never on to another address', () => {
    expect(constants.get('BodyType')).toBe('application/json; charset=utf-8')
    expect(constants.get('AnswerTypes')).toBe('application/json, text/event-stream')
    expect(code).toContain('ServicePointManager.Expect100Continue = false;')
    expect(code).toContain('request.Proxy = null;')
    expect(code).toContain('request.AllowAutoRedirect = false;')
  })

  it('asks who has the port before each request that carries the key', () => {
    const check = code.indexOf('PortOwner.Check(')

    expect(code.match(/WebRequest\.Create\(/g)).toHaveLength(1)
    expect(check).toBeGreaterThan(0)
    expect(code.indexOf('WebRequest.Create(')).toBeGreaterThan(check)
  })

  it('listens on nothing', () => {
    const listeners = ['TcpListener', 'HttpListener', 'Socket', '.Bind(', '.Listen(']

    expect(listeners.filter((name) => source.includes(name))).toStrictEqual([])
  })
})

describe('messages the stdio relay takes', () => {
  it('keeps a cancel to itself, as the call it names was answered before the relay read on', () => {
    const check = code.indexOf('if (IsCancel(message)) return;')

    expect(constants.get('CancelMethod')).toBe('notifications/cancelled')
    expect(check).toBeGreaterThan(0)
    expect(code.indexOf('AnswerTo(line, message)')).toBeGreaterThan(check)
  })
})

describe('texts of the stdio relay', () => {
  it('tells someone who starts it by hand what it is, before it waits for a message', () => {
    const check = code.indexOf('if (!Console.IsInputRedirected)')

    expect(check).toBeGreaterThan(0)
    expect(code.indexOf('An MCP client starts this program')).toBeGreaterThan(check)
    expect(code.indexOf('Console.OpenStandardInput()')).toBeGreaterThan(check)
  })

  it('says in every refusal of its own what to do next', () => {
    const nextStep =
      /\bStart the app\b|\bTurn (?:it|its|the)\b|\bSend less\b|\blook before you ask\b/
    // What each refusal is made with, and the reason that is put together where it is needed
    const made = code
      .matchAll(/\bnew RelayException\(((?:"[^"\n]*"|[^";])*)\);|\breason = ("[^;]*);/g)
      .map(([, thrown, reason = '']) => thrown ?? reason)
      .toArray()
    const inPlace = made.filter((text) => text.includes('"'))
    // A constant by its name, or one of two after a condition
    const named = made
      .filter((text) => !text.includes('"'))
      .flatMap((text) => text.replace(/^.*\?/, '').split(':'))
      .map((name) => name.trim().replace(/^\w+\./, ''))
    const refusals = [...new Set([...named, ...inPlace])]
    const silent = refusals.filter((name) => !nextStep.test(textOf(name)))
    process.stdout.write(`relay refusals read ${String(refusals.length)}\n`)

    // Each place that makes one, as one the pattern cannot read would else go unseen
    expect(made).toHaveLength(timesNamed('new RelayException') + 1)
    expect(named.length).toBeGreaterThan(0)
    // The app's own reason ends this one, and says what to do
    expect(silent).toStrictEqual([
      expect.stringContaining('"MZ Plugin Studio refused the message (HTTP "')
    ])
  })
})
