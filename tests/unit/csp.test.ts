// The Content Security Policy module: its two policies, its purity, its single holder, and the
// filter that keeps the page's `file:` requests inside the renderer folder
import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as ts from 'typescript'
import { sourceFiles } from '../helpers/source-files'
import type { Session } from 'electron'
import {
  DEV_SERVER_CSP,
  PRODUCTION_CSP,
  buildCsp,
  installFileRequestFilter,
  isFileRequestAllowed
} from '../../src/main/csp'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SRC = path.join(ROOT, 'src')
const MODULE = path.join(SRC, 'main', 'csp.ts')
const INDEX = path.join(SRC, 'main', 'index.ts')

// A policy string starts with its default-src directive
const POLICY_MARK = 'default-src'

const PRODUCTION =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; worker-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types default defaultWorkerFactory diffEditorWidget diffReview domLineBreaksComputer dompurify editorGhostText editorViewLayer richScreenReaderContent standaloneColorizer stickyScrollViewLayer tokenizeToString"
const DEV_SERVER =
  "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' ws://localhost:*; worker-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'"

// url, renderer root, platform, allowed
const FILTER_CASES: [string, string, NodeJS.Platform, boolean][] = [
  ['file:///app/out/renderer/index.html', '/app/out/renderer', 'linux', true],
  ['file:///app/out/renderer/assets/editor.worker-x.js', '/app/out/renderer', 'linux', true],
  ['file:///app/out/renderer-other/x.js', '/app/out/renderer', 'linux', false],
  ['file:///app/out/main/index.js', '/app/out/renderer', 'linux', false],
  ['file:///app/out/renderer/../../etc/x', '/app/out/renderer', 'linux', false],
  ['file:///etc/passwd', '/app/out/renderer', 'linux', false],
  ['file:///C:/App/out/renderer/index.html', 'c:\\app\\OUT\\renderer', 'win32', true],
  ['file:///C:/Other/x.js', 'c:\\app\\OUT\\renderer', 'win32', false],
  ['file://server/share/x.js', 'c:\\app\\OUT\\renderer', 'win32', false],
  ['file://server/share/x.js', '/app/out/renderer', 'linux', false],
  ['not a url', '/app/out/renderer', 'linux', false]
]

// A policy string may sit in a source file of any type
const ANY_NAME = /./

function byCodeUnit(left: string, right: string): number {
  if (left === right) return 0
  return left < right ? -1 : 1
}

/**
True for a value carrying the request hook that `installFileRequestFilter` calls
*/
function hasRequestHook(value: unknown): value is Session {
  return typeof value === 'object' && value !== null && 'webRequest' in value
}

/**
What the filter reads of a request; one from a page or its workers names the page's window
*/
interface FileRequest {
  url: string
  resourceType: string
  webContentsId?: number
}

/**
A session whose request hook records its filter and listener
*/
function fakeSession() {
  type Listener = (details: FileRequest, callback: (response: { cancel: boolean }) => void) => void

  const recorded: { filter?: unknown; listener?: Listener } = {}
  const session: unknown = {
    webRequest: {
      onBeforeRequest(filter: unknown, listener: Listener) {
        recorded.filter = filter
        recorded.listener = listener
      }
    }
  }
  if (!hasRequestHook(session)) throw new Error('the fake session has no request hook')
  return { session, recorded }
}

/**
A filter on a fake session, a file it serves, and the addresses it reported as refused
*/
function installOnFake() {
  const rendererRoot = path.resolve('/app/out/renderer')
  const refused: string[] = []
  const { session, recorded } = fakeSession()
  installFileRequestFilter(session, rendererRoot, (url) => {
    refused.push(url)
  })
  const isCancelled = (details: FileRequest): boolean => {
    const answers: boolean[] = []
    recorded.listener?.(details, ({ cancel }) => {
      answers.push(cancel)
    })
    return answers.length === 1 && answers[0] === true
  }
  const inside = pathToFileURL(path.join(rendererRoot, 'index.html')).href
  return { inside, refused, isCancelled }
}

describe('the Content Security Policy module', () => {
  it('builds the production and dev-server policies exactly', () => {
    expect(PRODUCTION_CSP).toBe(PRODUCTION)
    expect(DEV_SERVER_CSP).toBe(DEV_SERVER)
    expect([buildCsp({ devServer: false }), buildCsp({ devServer: true })]).toStrictEqual([
      PRODUCTION_CSP,
      DEV_SERVER_CSP
    ])
    // Both deny by default and name no remote source of any kind
    expect(
      [PRODUCTION_CSP, DEV_SERVER_CSP].filter(
        (policy) =>
          !policy.includes("default-src 'none'") ||
          policy.includes('https:') ||
          policy.includes('http:')
      )
    ).toStrictEqual([])

    // Workers come from the page's own origin, never from text the page made up
    expect(
      [PRODUCTION_CSP, DEV_SERVER_CSP].map((policy) => ({
        worker: policy.split('; ').find((directive) => directive.startsWith('worker-src')),
        isLoose: /blob:|jsdelivr/.test(policy)
      }))
    ).toStrictEqual([
      { worker: "worker-src 'self'", isLoose: false },
      { worker: "worker-src 'self'", isLoose: false }
    ])

    process.stdout.write('csp: strings 2\n')
  })

  it('runs nothing at import and imports only types from electron', () => {
    const source = ts.createSourceFile(MODULE, readFileSync(MODULE, 'utf8'), ts.ScriptTarget.Latest)
    const statements = [...source.statements]
    process.stdout.write(`csp module: statements checked ${String(statements.length)}\n`)

    expect(statements.length).toBeGreaterThan(0)

    const runtimeElectronImports = statements
      .filter((statement): statement is ts.ImportDeclaration => ts.isImportDeclaration(statement))
      .filter(
        ({ moduleSpecifier }) =>
          ts.isStringLiteral(moduleSpecifier) && moduleSpecifier.text === 'electron'
      )
      .map((statement) => statement.getText(source))
      .filter((text) => !text.startsWith('import type '))

    expect(runtimeElectronImports).toStrictEqual([])

    // Declarations only: no statement that runs on import
    const running = statements
      .filter(
        (statement) =>
          !ts.isImportDeclaration(statement) &&
          !ts.isFunctionDeclaration(statement) &&
          !ts.isVariableStatement(statement) &&
          !ts.isInterfaceDeclaration(statement) &&
          !ts.isTypeAliasDeclaration(statement)
      )
      .map((statement) => statement.getText(source))

    expect(running).toStrictEqual([])
  })

  it('is the only source file holding a policy string', () => {
    const files = sourceFiles(SRC, ANY_NAME)
    const holders = files
      .filter((file) => readFileSync(file, 'utf8').includes(POLICY_MARK))
      .map((file) => path.relative(ROOT, file).replaceAll('\\', '/'))
    process.stdout.write(
      `csp: files scanned ${String(files.length)}, holders ${String(holders.length)}\n`
    )

    expect(files.length).toBeGreaterThan(0)
    expect(holders).toStrictEqual(['src/main/csp.ts'])

    const imports = readFileSync(INDEX, 'utf8')
      .matchAll(/import \{([^}]*)\} from '\.\/csp'/g)
      .toArray()
    const names = imports.flatMap(([, list = '']) => list.split(',').map((name) => name.trim()))

    expect(names.toSorted(byCodeUnit)).toStrictEqual([
      'DEV_SERVER_CSP',
      'PRODUCTION_CSP',
      'installFileRequestFilter'
    ])
  })
})

describe('file request filter', () => {
  it('allows only paths inside the renderer folder', () => {
    const wrong = FILTER_CASES.filter(
      ([url, root, platform, allowed]) => isFileRequestAllowed(url, root, platform) !== allowed
    ).map(([url, root, platform]) => `${platform} ${url} under ${root}`)

    expect(wrong).toStrictEqual([])

    process.stdout.write(`csp: filter cases ${String(FILTER_CASES.length)}\n`)
  })

  it('cancels every file request the predicate rejects', () => {
    // The installed filter reads this machine's paths: on Windows they start with a drive
    const rendererRoot = path.resolve('/app/out/renderer')
    const { session, recorded } = fakeSession()
    installFileRequestFilter(session, rendererRoot, vi.fn<(url: string) => void>())

    expect(recorded.filter).toStrictEqual({ urls: ['file://*/*'] })

    const answers: { cancel: boolean }[] = []
    const inside = pathToFileURL(path.join(rendererRoot, 'index.html')).href
    recorded.listener?.({ url: inside, resourceType: 'other' }, (response) => {
      answers.push(response)
    })
    const outside = pathToFileURL(path.resolve('/etc/passwd')).href
    recorded.listener?.({ url: outside, resourceType: 'other' }, (response) => {
      answers.push(response)
    })

    expect(answers).toStrictEqual([{ cancel: false }, { cancel: true }])
  })
  it("admits only main's own reads, never a page's or a worker's", () => {
    const { inside, refused, isCancelled } = installOnFake()

    expect(isCancelled({ url: inside, resourceType: 'other' })).toBe(false)
    expect(refused).toStrictEqual([])

    const fromPage: FileRequest[] = [
      { url: inside, resourceType: 'mainFrame', webContentsId: 1 },
      { url: inside, resourceType: 'mainFrame' },
      { url: inside, resourceType: 'script', webContentsId: 1 },
      { url: inside, resourceType: 'script' },
      { url: inside, resourceType: 'other', webContentsId: 1 }
    ]

    expect(fromPage.filter((details) => !isCancelled(details))).toStrictEqual([])
  })

  it('logs each refused address once, and at most 20', () => {
    const { inside, refused, isCancelled } = installOnFake()
    const many = Array.from({ length: 25 }, (_, index) => `${inside}/../../${String(index)}.js`)
    const asked = [...many.slice(0, 2), ...many]

    expect(asked.filter((url) => !isCancelled({ url, resourceType: 'other' }))).toStrictEqual([])
    expect(refused).toStrictEqual(many.slice(0, 20))
  })
})
