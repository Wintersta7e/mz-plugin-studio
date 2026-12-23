// The page's own origin: its constants, the files it serves, and that a request for anything else
// is refused by its address alone, before any path is built
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import {
  bundledFiles,
  createAppHandler,
  registerAppScheme,
  resolveBundledFile
} from '../../src/main/app-protocol'
import {
  APP_HOST,
  APP_PAGE_URL,
  APP_SCHEME,
  HANDOVER_APP_URL,
  ORIGIN_HANDOVER_KEY
} from '../../src/shared/app-origin'
import { afterAllTests } from '../helpers/after-all-tests'

const ORIGIN = 'app://bundle'
const FILES = ['index.html', 'storage-handover.html', 'assets/index-A1_b.js', 'assets/fonts/x.ttf']

const temps: string[] = []

/**
A renderer folder holding `files`, removed after the test
*/
function rendererFolder(files: readonly string[]): string {
  const root = mkdtempSync(path.join(tmpdir(), 'app-protocol-'))
  temps.push(root)
  for (const file of files) {
    const target = path.join(root, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, `content of ${file}`)
  }
  return root
}

/**
Requests that name no shipped file: what each one tries, its method and its address
*/
const ATTACKS: [string, string, string][] = [
  ['a parent folder', 'GET', `${ORIGIN}/../x`],
  ['an encoded parent folder', 'GET', `${ORIGIN}/%2e%2e/x`],
  ['a parent folder with an encoded slash', 'GET', `${ORIGIN}/..%2fx`],
  ['a parent folder with an encoded backslash', 'GET', `${ORIGIN}/..%5cx`],
  ['a drive', 'GET', `${ORIGIN}/C:/x`],
  ['a drive with an encoded colon', 'GET', `${ORIGIN}/c%3a/x`],
  ['a Windows device path', 'GET', `${ORIGIN}/%5c%5c%3f%5cC:/x`],
  ['a named stream', 'GET', `${ORIGIN}/index.html:stream`],
  ['the unnamed stream', 'GET', `${ORIGIN}/index.html::$DATA`],
  ['a device name', 'GET', `${ORIGIN}/CON`],
  ['a device name with an extension', 'GET', `${ORIGIN}/nul.js`],
  ['a shipped name in upper case', 'GET', `${ORIGIN}/INDEX.HTML`],
  ['a shipped name with an encoded letter', 'GET', `${ORIGIN}/%69ndex.html`],
  ['a shipped name with an encoded slash', 'GET', `${ORIGIN}/assets%2findex-A1_b.js`],
  ['a shipped folder', 'GET', `${ORIGIN}/assets`],
  ['another host', 'GET', 'app://other/index.html'],
  ['another port', 'GET', 'app://bundle:1/index.html'],
  ['another scheme', 'GET', 'https://bundle/index.html'],
  ['the root, which has no index', 'GET', `${ORIGIN}/`],
  ['no address at all', 'GET', 'not a url'],
  ['another method', 'POST', APP_PAGE_URL]
]

const counted = { refused: 0, served: 0 }

function containmentProblems(): string[] {
  const { refused, served } = counted
  process.stdout.write(`containment: refused ${String(refused)}, served ${String(served)}\n`)
  return refused === ATTACKS.length && served === FILES.length
    ? []
    : [`expected ${String(ATTACKS.length)} refused and ${String(FILES.length)} served`]
}

function removeTemps(): void {
  for (const folder of temps.splice(0)) rmSync(folder, { recursive: true, force: true })
}

/**
The handler over a folder of `FILES`, with what it fetched and logged
*/
function handlerOver() {
  const root = rendererFolder(FILES)
  const fetchFile = vi
    .fn<(url: string) => Promise<Response>>()
    .mockResolvedValue(new Response('file bytes'))
  const logRefused = vi.fn<(path: string) => void>()
  const handler = createAppHandler(root, bundledFiles(root), { fetchFile, logRefused })
  return { root, handler, fetchFile, logRefused }
}

describe('app origin', () => {
  it('names the origin saved data belongs to, exactly', () => {
    expect({
      APP_SCHEME,
      APP_HOST,
      APP_PAGE_URL,
      HANDOVER_APP_URL,
      ORIGIN_HANDOVER_KEY
    }).toStrictEqual({
      APP_SCHEME: 'app',
      APP_HOST: 'bundle',
      APP_PAGE_URL: 'app://bundle/index.html',
      HANDOVER_APP_URL: 'app://bundle/storage-handover.html',
      ORIGIN_HANDOVER_KEY: 'mz-plugin-studio-origin-handover'
    })
  })

  it('imports nothing, so every process and the tests read one copy', () => {
    const source = readFileSync(path.resolve('src/shared/app-origin.ts'), 'utf8')

    expect(source).toContain('export const APP_SCHEME')
    expect(source).not.toMatch(/\bimport\b|\brequire\b/)
  })

  it('registers a standard, secure scheme and grants it nothing more', () => {
    const registerSchemesAsPrivileged = vi.fn<(schemes: Electron.CustomScheme[]) => void>()
    registerAppScheme({ registerSchemesAsPrivileged })

    expect(registerSchemesAsPrivileged.mock.calls).toStrictEqual([
      [[{ scheme: 'app', privileges: { standard: true, secure: true } }]]
    ])
  })
})

describe('bundled files', () => {
  afterEach(removeTemps)

  it('lists every file by its URL path', () => {
    expect(bundledFiles(rendererFolder(FILES))).toStrictEqual(
      new Set(FILES.map((file) => `/${file}`))
    )
  })

  it.each(['a b.js', 'é.js', 'assets é/x.js'])(
    'refuses to list a folder holding %s, a name a URL would encode',
    (name) => {
      const root = rendererFolder([...FILES, name])

      expect(() => bundledFiles(root)).toThrow(/^Bundled file name needs encoding: /)
    }
  )

  it('refuses to list an empty folder', () => {
    const root = rendererFolder([])
    mkdirSync(path.join(root, 'assets'))

    expect(() => bundledFiles(root)).toThrow('No bundled files found')
  })
})

describe('containment', () => {
  afterEach(removeTemps)

  afterAll(afterAllTests(containmentProblems))

  it.each(ATTACKS)('refuses %s: %s %s', (_what, method, url) => {
    const files = bundledFiles(rendererFolder(FILES))

    expect(resolveBundledFile({ url, method }, files)).toBeUndefined()

    counted.refused += 1
  })

  it.each(FILES)('resolves %s to itself, whatever its query', (file) => {
    const files = bundledFiles(rendererFolder(FILES))
    const url = `${ORIGIN}/${file}`

    expect(resolveBundledFile({ url, method: 'GET' }, files)).toBe(`/${file}`)
    expect(resolveBundledFile({ url: `${url}?q=1#part`, method: 'GET' }, files)).toBe(`/${file}`)

    counted.served += 1
  })
})

describe('app request handler', () => {
  afterEach(removeTemps)

  it('answers a shipped file with what its file URL fetches', async () => {
    expect.assertions(3)

    const { root, handler, fetchFile, logRefused } = handlerOver()
    const url = pathToFileURL(path.join(root, 'assets', 'index-A1_b.js')).href
    const answer = await handler(new Request(`${ORIGIN}/assets/index-A1_b.js?v=1`))

    await expect(answer.text()).resolves.toBe('file bytes')
    expect(fetchFile.mock.calls).toStrictEqual([[url]])
    expect(logRefused).not.toHaveBeenCalled()
  })

  it('answers anything else with an empty 404 and fetches nothing', async () => {
    expect.assertions(4)

    const { handler, fetchFile } = handlerOver()
    const missing = await handler(new Request(`${ORIGIN}/missing.js`))
    const posted = await handler(new Request(APP_PAGE_URL, { method: 'POST' }))

    expect([missing.status, posted.status]).toStrictEqual([404, 404])
    await expect(missing.text()).resolves.toBe('')
    await expect(posted.text()).resolves.toBe('')
    expect(fetchFile).not.toHaveBeenCalled()
  })

  it('logs each refused path once, without its query or fragment', async () => {
    expect.assertions(1)

    const { handler, logRefused } = handlerOver()
    for (const tail of ['/a.js?saved=text', '/a.js#saved', '/a.js', '/b%2fc.js?x']) {
      await handler(new Request(`${ORIGIN}${tail}`))
    }

    expect(logRefused.mock.calls).toStrictEqual([['/a.js'], ['/b%2fc.js']])
  })

  it('stops logging after twenty refused paths', async () => {
    expect.assertions(2)

    const { handler, logRefused } = handlerOver()
    for (let index = 0; index < 25; index += 1) {
      await handler(new Request(`${ORIGIN}/missing-${String(index)}.js`))
    }

    expect(logRefused).toHaveBeenCalledTimes(20)
    expect(logRefused).toHaveBeenLastCalledWith('/missing-19.js')
  })
})
