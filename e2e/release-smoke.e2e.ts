// The release executable itself, never the test twin: its fuses, the policy it serves, and a
// session through the main views with nothing that policy refuses. Each leg is its own test on
// its own launch, built from the helpers below so a later leg replaces one without the rest.
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { BrowserType, Page } from '@playwright/test'
import { ClassicLevel } from 'classic-level'
import { bundledFiles } from '../src/main/app-protocol'
import { PRODUCTION_CSP } from '../src/main/csp'
import { copyStorageDirectory, readFileOriginEntries } from '../src/main/storage-reader'
import { APP_HOST, APP_PAGE_URL, APP_SCHEME, ORIGIN_HANDOVER_KEY } from '../src/shared/app-origin'
import {
  MCP_RELAY_FILE,
  MCP_TOOLS,
  type McpToolName,
  type McpToolRequest
} from '../src/shared/mcp-tools'
import {
  ADMITTED,
  LATEST,
  message,
  PING,
  PONG,
  refusedRequests,
  sendRequest,
  startWith,
  STARTED_WITH,
  UNANSWERED,
  UNKNOWN,
  WRONG_KEY,
  type Sent
} from '../tests/helpers/mcp-requests'
import { readV160Payloads } from '../tests/helpers/persist-v160'
import { readPayloads } from '../tests/helpers/persisted-payloads'
import {
  expect,
  field,
  flushSavedState,
  isList,
  isRecord,
  languageWorkers,
  launchRelease,
  newPlugin,
  pluginsDirectory,
  previewShows,
  projectTitle,
  readArtifacts,
  runRoot,
  saveAndWaitForWrite,
  startReleaseAgain,
  tabNames,
  test,
  trustTestText,
  typeInCodeTab,
  type Cdp,
  type TestTrust
} from './fixtures/app'
import { appArchive, readPackedFile } from './fixtures/asar'
import {
  accessOf,
  callOnce,
  callTool,
  connectClient,
  connectRelay,
  relayPath,
  runRelay,
  settingsFile,
  statusFor,
  textAt,
  type McpAccess
} from './fixtures/mcp'
import {
  copyV190Profile,
  describeValue,
  readExpected,
  V190_DELETED_KEY,
  type ExpectedValue
} from './fixtures/profile-fixture'
import { listListeningSockets } from './fixtures/sockets'

const BYTE_ONE = '\u{1}'

// A second start hands over to the running app at once; the rest is a slow machine's share
const SECOND_START_MS = 20_000

// The browser writes a flushed entry to disk within a moment; the rest is a slow machine's share
const ON_DISK_MS = 20_000

interface TargetTree {
  page: string
  /**
  Runs `prepare` on the page's session now and on every worker session attached later
  */
  each(prepare: (session: string) => Promise<unknown>): Promise<void>
  has(session: string): boolean
  /**
  Sessions attached below the page
  */
  workers(): number
}

interface Violation {
  directive: string
  blocked: string
  policy: string
}

const VIOLATIONS = 'e2eViolations'

// Installed before any app script runs; records what the policy refused
const VIOLATION_RECORDER = `document.addEventListener('securitypolicyviolation', (event) => {
  const list = globalThis[${JSON.stringify(VIOLATIONS)}] ?? (globalThis[${JSON.stringify(VIOLATIONS)}] = [])
  list.push({ directive: event.effectiveDirective, blocked: event.blockedURI, policy: event.originalPolicy })
})`

const TRUSTED_SINKS = 'e2eTrustedSinks'

// Installed before any app script runs; counts each text a Trusted Types policy is asked about, on
// its way to a script or markup sink
const SINK_COUNTER = `{
  const create = trustedTypes.createPolicy.bind(trustedTypes)
  globalThis[${JSON.stringify(TRUSTED_SINKS)}] = 0
  const counted = ([kind, rule]) => [kind, (...values) => {
    globalThis[${JSON.stringify(TRUSTED_SINKS)}] += 1
    return rule(...values)
  }]
  trustedTypes.createPolicy = (name, rules) =>
    create(name, Object.fromEntries(Object.entries(rules).map(counted)))
}`

// What the page logs before the directive and the address its policy refused
const POLICY_REFUSAL = 'Content policy refused: '

// Request schemes that leave the computer; app: files and data: fonts stay inside the app
const REMOTE_SCHEMES = ['http:', 'https:', 'ws:', 'wss:']

// What the editor logs when it cannot start its workers and runs their code on the page instead
const WORKER_FALLBACK = 'Could not create web worker'

// A computer that cannot exist
const OUTSIDE_HOST = 'outside.invalid'

const OUTSIDE_SENTINEL = 'e2eOutsideScript'

// Addresses of the app's origin that name no shipped file: a missing one, then a parent folder, a
// drive, a stream and a device, in the forms the browser passes on
const REFUSED_URLS = [
  'missing.js',
  '..%2fx',
  '..%5cx',
  'c%3a/x',
  'index.html::$DATA',
  'CON',
  'nul.js'
].map((name) => `${APP_SCHEME}://${APP_HOST}/${name}`)

// What main logs before the path it refused
const REFUSED_PATH = 'no bundled file at '

interface ProbeTargets {
  text: string
  script: string
  sentinel: string
  trust: TestTrust
}

interface PolicyProbe {
  name: string
  /**
  The directive whose violation the probe raises, as the browser reports it: a fetch counts as
  `connect-src` although the policy leaves that to `default-src`. None when the browser refuses
  before it asks the policy, and only its console line tells
  */
  directive?: string
  /**
  Runs in the page: gives 'blocked' when the page sees the content refused, 'sent' when only
  the policy's violation can tell
  */
  run: (targets: ProbeTargets) => string | Promise<string>
}

// Each refused by the production policy, or, for a script on disk, by the browser itself. Text the
// test vouches for passes the page's Trusted Types and meets the directive behind them.
const POLICY_PROBES: PolicyProbe[] = [
  {
    name: 'eval in a task the page scheduled',
    directive: 'script-src',
    run: async ({ trust }) =>
      new Promise<string>((resolve) => {
        setTimeout(() => {
          try {
            const text = trust.script('1')
            resolve(`ran ${String(Reflect.apply(eval, globalThis, [text]))}`)
          } catch {
            resolve('blocked')
          }
        }, 0)
      })
  },
  {
    name: 'inline script',
    directive: 'script-src-elem',
    run: ({ trust }) => {
      const script = document.createElement('script')
      const text = trust.script('globalThis.e2eInlineProbe = 1')
      Reflect.set(script, 'textContent', text)
      document.body.append(script)
      script.remove()
      return Reflect.get(globalThis, 'e2eInlineProbe') === undefined ? 'blocked' : 'ran'
    }
  },
  {
    name: 'fetch of a remote address',
    directive: 'connect-src',
    run: async () => {
      try {
        await fetch('https://example.invalid/')
        return 'read'
      } catch {
        return 'blocked'
      }
    }
  },
  {
    name: 'fetch of a file outside the app',
    directive: 'connect-src',
    run: async ({ text }) => {
      let response: Response
      try {
        response = await fetch(text)
      } catch {
        return 'blocked'
      }
      return `read ${await response.text()}`
    }
  },
  {
    name: 'base address',
    directive: 'base-uri',
    run: () => {
      const before = document.baseURI
      const base = document.createElement('base')
      base.href = 'https://example.invalid/'
      document.head.append(base)
      const after = document.baseURI
      base.remove()
      return after === before ? 'blocked' : `rebased to ${after}`
    }
  },
  {
    name: 'object',
    directive: 'object-src',
    run: async ({ trust }) => {
      const object = document.createElement('object')
      const address = trust.address('https://example.invalid/x')
      Reflect.set(object, 'data', address)
      document.body.append(object)
      await new Promise((resolve) => setTimeout(resolve, 100))
      object.remove()
      return 'sent'
    }
  },
  {
    name: 'frame',
    directive: 'frame-src',
    run: async () => {
      const frame = document.createElement('iframe')
      frame.src = 'https://example.invalid/'
      document.body.append(frame)
      await new Promise((resolve) => setTimeout(resolve, 100))
      frame.remove()
      return 'sent'
    }
  },
  {
    name: 'form submission',
    directive: 'form-action',
    run: async () => {
      const form = document.createElement('form')
      form.action = 'https://example.invalid/'
      form.method = 'post'
      document.body.append(form)
      form.requestSubmit()
      await new Promise((resolve) => setTimeout(resolve, 100))
      form.remove()
      return 'sent'
    }
  },
  {
    name: 'remote image',
    directive: 'img-src',
    run: async () =>
      new Promise<string>((resolve) => {
        const image = new Image()
        image.addEventListener('load', () => {
          resolve('loaded')
        })
        image.addEventListener('error', () => {
          resolve('blocked')
        })
        image.src = 'https://example.invalid/x.png'
      })
  },
  {
    name: 'worker from a blob',
    directive: 'worker-src',
    run: ({ trust }) => {
      try {
        const blob = URL.createObjectURL(new Blob(['']))
        Reflect.construct(Worker, [trust.address(blob)])
      } catch {
        return 'blocked'
      }
      return 'sent'
    }
  },
  {
    name: 'worker from an address no policy vouches for',
    directive: 'require-trusted-types-for',
    run: () => {
      try {
        new Worker(new URL('index.html', location.href)).terminate()
      } catch {
        return 'blocked'
      }
      return 'ran'
    }
  },
  {
    name: 'markup no policy vouches for',
    directive: 'require-trusted-types-for',
    run: () => {
      const element = document.createElement('div')
      try {
        element.innerHTML = '<b>x</b>'
      } catch {
        return 'blocked'
      }
      return `holds ${String(element.childElementCount)}`
    }
  },
  {
    name: 'policy under a name the page does not list',
    directive: 'trusted-types',
    run: ({ trust }) => {
      try {
        trust.makePolicy('e2eUnlisted')
      } catch {
        return 'blocked'
      }
      return 'made'
    }
  },
  {
    name: 'script from a file outside the app',
    run: async ({ script, sentinel, trust }) =>
      new Promise<string>((resolve) => {
        const element = document.createElement('script')
        element.addEventListener('load', () => {
          resolve('loaded')
        })
        element.addEventListener('error', () => {
          resolve(Reflect.get(globalThis, sentinel) === undefined ? 'blocked' : 'ran')
        })
        Reflect.set(element, 'src', trust.address(script))
        document.head.append(element)
      })
  }
]

/**
Step 1: the release check's own reading of the fuse wire, run on the executable
*/
function readReleaseFuses(executable: string): {
  status: SpawnSyncReturns<string>['status']
  output: string
} {
  const result = spawnSync(process.execPath, ['scripts/ci-policy.mjs', 'fuses', executable], {
    encoding: 'utf8'
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

/**
The windows the app shows its DevTools connection
*/
async function pageTargets(cdp: Cdp): Promise<unknown[]> {
  const { targetInfos } = await cdp.send('Target.getTargets')
  const targets = isList(targetInfos) ? targetInfos : []
  return targets.filter((target) => field(target, 'type') === 'page')
}

/**
Attaches to the app window's target; workers below it attach on their own once watched
*/
async function attachPage(cdp: Cdp): Promise<TargetTree> {
  const pages = await pageTargets(cdp)
  expect(pages).toHaveLength(1)
  const { sessionId: page } = await cdp.send('Target.attachToTarget', {
    targetId: field(pages.at(0), 'targetId'),
    flatten: true
  })
  if (typeof page !== 'string') throw new TypeError('Target.attachToTarget answered no session')
  const sessions = new Set([page])
  const preparers: ((session: string) => Promise<unknown>)[] = []
  const autoAttach = { autoAttach: true, flatten: true, waitForDebuggerOnStart: false }
  cdp.on(({ method, params, sessionId }) => {
    const child = params['sessionId']
    if (
      typeof child !== 'string' ||
      method !== 'Target.attachedToTarget' ||
      sessionId === undefined ||
      !sessions.has(sessionId)
    ) {
      return
    }
    sessions.add(child)
    // A worker may end before it answers; what it sent until then is counted
    void Promise.allSettled([
      ...preparers.map(async (prepare) => prepare(child)),
      cdp.send('Target.setAutoAttach', autoAttach, child)
    ])
  })
  return {
    page,
    async each(prepare) {
      preparers.push(prepare)
      for (const session of sessions) await prepare(session)
      if (preparers.length === 1) await cdp.send('Target.setAutoAttach', autoAttach, page)
    },
    has: (session) => sessions.has(session),
    workers: () => sessions.size - 1
  }
}

/**
Step 3: every request the window and its workers send, counted by URL scheme
*/
async function attachNetworkRecorder(cdp: Cdp, targets: TargetTree) {
  // Counted from 0, so the print names it: the page loads nothing from disk
  const schemes = new Map<string, number>([['file:', 0]])
  const documents: { url: string; headers: Record<string, unknown> }[] = []
  cdp.on(({ method, params, sessionId }) => {
    if (sessionId === undefined || !targets.has(sessionId)) return
    if (method === 'Network.requestWillBeSent') {
      const url = field(params['request'], 'url')
      const scheme =
        typeof url === 'string' && URL.canParse(url) ? new URL(url).protocol : 'unparsed:'
      schemes.set(scheme, (schemes.get(scheme) ?? 0) + 1)
      return
    }
    if (method !== 'Network.responseReceived' || params['type'] !== 'Document') return
    const url = field(params['response'], 'url')
    const headers = field(params['response'], 'headers')
    if (typeof url === 'string' && isRecord(headers)) documents.push({ url, headers })
  })
  await targets.each(async (session) => cdp.send('Network.enable', {}, session))
  return {
    documents,
    count: (scheme: string): number => schemes.get(scheme) ?? 0,
    print(): void {
      const total = schemes.values().reduce((sum, n) => sum + n, 0)
      const list = [...schemes].map(([scheme, n]) => `${scheme} ${String(n)}`).join(', ')
      process.stdout.write(
        `release requests ${String(total)}: ${list}; worker targets ${String(targets.workers())}\n`
      )
    }
  }
}

/**
Checks that the page was loaded once under the recorder, with the production policy alone
*/
function expectProductionPolicy({
  documents
}: Awaited<ReturnType<typeof attachNetworkRecorder>>): void {
  const pages = documents.filter(({ url }) => url.startsWith('app:'))
  expect(pages).toHaveLength(1)
  const headers = Object.entries(pages[0]?.headers ?? {})
  const csp = headers.filter(([name]) => name.toLowerCase() === 'content-security-policy')
  expect(csp.map(([, value]) => value)).toEqual([PRODUCTION_CSP])
}

/**
One recorded violation, read key by key
*/
function toViolation(value: unknown): Violation {
  return {
    directive: String(field(value, 'directive')),
    blocked: String(field(value, 'blocked')),
    policy: String(field(value, 'policy'))
  }
}

/**
The text a console call prints for one argument
*/
function argumentText(argument: unknown): string {
  const shown: unknown = field(argument, 'value') ?? field(argument, 'description') ?? ''
  return String(shown)
}

/**
Policy refusals: the page's violation events, plus every console line the policy writes. The
engine of this Electron version words a refusal "... violates the following Content Security
Policy directive" as a security log entry; older ones began it `Refused to`. Both are counted,
from every target.
*/
async function recordViolations(cdp: Cdp, targets: TargetTree) {
  const refused: string[] = []
  // Every console line from every target, and the ones logged as errors
  const messages: string[] = []
  const errors: string[] = []
  const keep = (text: unknown, isSecurity = false): void => {
    if (typeof text === 'string' && (isSecurity || text.startsWith('Refused to'))) {
      refused.push(text)
    }
  }
  const logEntry = (entry: unknown): void => {
    const text = field(entry, 'text')
    keep(text, field(entry, 'source') === 'security')
    if (typeof text !== 'string') return
    messages.push(text)
    if (field(entry, 'level') === 'error') errors.push(text)
  }
  const consoleCall = (params: Record<string, unknown>): void => {
    const { args } = params
    const list = isList(args) ? args : []
    for (const argument of list) keep(field(argument, 'value'))
    const text = list.map((argument) => argumentText(argument)).join(' ')
    messages.push(text)
    if (params['type'] === 'error') errors.push(text)
  }
  cdp.on(({ method, params, sessionId }) => {
    if (sessionId === undefined || !targets.has(sessionId)) return
    if (method === 'Log.entryAdded') {
      logEntry(params['entry'])
    } else if (method === 'Runtime.consoleAPICalled') {
      consoleCall(params)
    }
  })
  await cdp.send('Page.enable', {}, targets.page)
  await cdp.send(
    'Page.addScriptToEvaluateOnNewDocument',
    { source: VIOLATION_RECORDER },
    targets.page
  )
  await targets.each(async (session) => {
    await cdp.send('Log.enable', {}, session)
    await cdp.send('Runtime.enable', {}, session)
  })
  return {
    refused,
    messages,
    errors,
    violations: async (page: Page): Promise<Violation[]> => {
      const recorded = await page.evaluate(
        (key): unknown => Reflect.get(globalThis, key),
        VIOLATIONS
      )
      return isList(recorded) ? recorded.map((value) => toViolation(value)) : []
    },
    print(): void {
      process.stdout.write(`release refused messages ${String(refused.length)}\n`)
      for (const line of refused) process.stdout.write(`  ${line}\n`)
    }
  }
}

/**
The lines of the profile's main.log that hold `part`
*/
function logLines(userDataDirectory: string, part: string): string[] {
  return readFileSync(path.join(userDataDirectory, 'logs', 'main.log'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.includes(part))
}

async function reloadWindow(page: Page): Promise<void> {
  await page.reload()
  await page.waitForLoadState('domcontentloaded')
}

/**
Opens a project from the recent ones, which asks nothing, after a load of the page that finds it
there, and with it the entries of `saved`
*/
async function openRecentProject(
  page: Page,
  projectPath: string,
  saved: Record<string, string> = {}
): Promise<void> {
  const captured = readV160Payloads()['mz-plugin-studio-project']
  if (captured === undefined) throw new Error('no captured project store')
  const parsed: unknown = JSON.parse(captured)
  const captive = isRecord(parsed) ? parsed : {}
  const state = field(captive, 'state')
  const store = {
    ...captive,
    state: { ...(isRecord(state) && state), recentProjects: [projectPath] }
  }
  // A change the app still holds would be written over the seed
  await flushSavedState(page)
  await page.evaluate(
    (entries) => {
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value)
    },
    { ...saved, 'mz-plugin-studio-project': JSON.stringify(store) }
  )
  await reloadWindow(page)

  await page.getByTestId('recent-project').click()
  await expect(page.getByTestId('status-project')).toContainText(projectTitle(projectPath))
}

/**
Step 4's path: a recent project, a new plugin, code, a template, the preview, settings, analysis
*/
async function runScriptedSession(page: Page, projectPath: string): Promise<void> {
  // A category whose first template inserts with its default values
  const ui = { state: { lastTemplateCategory: 'map-events' }, version: 0 }
  await openRecentProject(page, projectPath, { 'mz-plugin-studio-ui': JSON.stringify(ui) })
  await newPlugin(page)
  await page.getByTestId('editor-tab-code').click()
  await page.getByRole('tabpanel').locator('.monaco-editor').click()
  await page.keyboard.type('const answer = 42\n')
  await page.getByTestId('template-inserter-open').click()
  await page.getByTestId('template-card').first().click()
  await page.getByTestId('template-insert').click()
  await expect(page.getByTestId('template-insert')).toHaveCount(0)
  await expect(page.getByTestId('code-preview')).toBeVisible()
  await page.getByTestId('settings-open').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByTestId('main-view-analysis').click()
  await expect(page.getByTestId('analysis-view')).toBeVisible()
}

/**
Types broken code into the Code tab: the editor's two workers start, and the error is underlined.
Soft checks, so a failing run still prints what its recorders counted
*/
async function checkBrokenCode(page: Page): Promise<void> {
  const editor = await typeInCodeTab(page, 'const x = {;')
  await expect.soft(editor.locator('.squiggly-error').first()).toBeVisible({ timeout: 10_000 })
  await expect.soft.poll(() => page.workers().length).toBe(2)
}

type Release = Awaited<ReturnType<typeof launchRelease>>

/**
A copy of the fixture project, opened in an earlier session: reopening it from the recent projects
does not ask first
*/
async function projectOpenedBefore(release: Release): Promise<string> {
  const project = await release.fixtureProject()
  writeFileSync(
    path.join(release.userDataDir, 'project-roots.json'),
    JSON.stringify({ roots: [project] })
  )
  return project
}

/**
Waits until `directive` shows among the violations recorded after the first `before`; a probe
without one raises none to wait for
*/
async function expectNewViolation(
  read: () => Promise<Violation[]>,
  directive: string | undefined,
  before: number
): Promise<void> {
  if (directive === undefined) return
  await expect
    .poll(async () => {
      const seen = await read()
      return seen.slice(before).map((violation) => violation.directive)
    })
    .toContain(directive)
}

test('release build carries the production fuses', () => {
  const { status, output } = readReleaseFuses(readArtifacts().release)
  process.stdout.write(output)
  expect(status, output).toBe(0)
})

test('release build serves the production policy and blocks inline code', async ({ release }) => {
  const { page, cdp } = release
  const targets = await attachPage(cdp)
  const network = await attachNetworkRecorder(cdp, targets)
  const policy = await recordViolations(cdp, targets)
  await reloadWindow(page)
  network.print()

  expectProductionPolicy(network)

  await page.evaluate(
    (trust) => {
      const { document } = globalThis
      const script = document.createElement('script')
      Reflect.set(script, 'textContent', trust.script('globalThis.e2eInline = 1'))
      document.body.append(script)
      // Code from a string, in a task the page scheduled (the evaluated callback itself may eval):
      // the policy refuses it and the page's eval throws, which the page records
      setTimeout(() => {
        try {
          const text = trust.script('globalThis.e2eTimer = 1')
          Reflect.apply(eval, globalThis, [text])
        } catch (error) {
          Reflect.set(globalThis, 'e2eEvalRefusal', {
            evalError: error instanceof EvalError,
            message: error instanceof Error ? error.message : String(error)
          })
        }
      }, 0)
    },
    await trustTestText(page)
  )
  await expect
    .poll(async () => {
      const seen = await policy.violations(page)
      return seen.map(({ directive, blocked }) => ({ directive, blocked }))
    })
    .toEqual([
      { directive: 'script-src-elem', blocked: 'inline' },
      { directive: 'script-src', blocked: 'eval' }
    ])
  expect(
    await page.evaluate((): unknown[] => {
      const inline: unknown = Reflect.get(globalThis, 'e2eInline')
      const timer: unknown = Reflect.get(globalThis, 'e2eTimer')
      const refusal: unknown = Reflect.get(globalThis, 'e2eEvalRefusal')
      return [inline, timer, refusal]
    })
  ).toEqual([
    undefined,
    undefined,
    // This engine words the refusal "Evaluating a string as JavaScript violates ..."; older ones
    // began it "Refused to evaluate a string as JavaScript"
    {
      evalError: true,
      message: expect.stringMatching(
        /^(?:Refused to evaluate|Evaluating) a string as JavaScript .*'unsafe-eval'/v
      )
    }
  ])
  // Only the inline script logs a refusal: the refused eval throws instead, as checked above
  await expect.poll(() => policy.refused.length).toBe(1)
  policy.print()
})

test('release build runs a scripted session without policy violations', async ({ release }) => {
  const { page, cdp, pageErrors } = release
  const project = await projectOpenedBefore(release)
  const targets = await attachPage(cdp)
  const network = await attachNetworkRecorder(cdp, targets)
  const policy = await recordViolations(cdp, targets)
  await runScriptedSession(page, project)
  network.print()
  policy.print()
  expect(await policy.violations(page)).toEqual([])
  expect(policy.refused).toEqual([])
  expect(pageErrors).toEqual([])
})

test('release build checks code offline in the bundled editor', async ({ release }) => {
  const { page, cdp, pageErrors } = release
  const targets = await attachPage(cdp)
  const network = await attachNetworkRecorder(cdp, targets)
  const policy = await recordViolations(cdp, targets)
  await reloadWindow(page)
  await newPlugin(page)
  // The preview alone starts no language worker
  await previewShows(page, 'PLUGIN_NAME')
  const previewOnly = await languageWorkers(page, 'with the preview shown')
  expect.soft(previewOnly.names, previewOnly.message).toEqual([])
  await checkBrokenCode(page)
  network.print()
  policy.print()
  for (const scheme of REMOTE_SCHEMES) expect.soft(network.count(scheme), scheme).toBe(0)
  expect.soft(network.count('app:')).toBeGreaterThan(0)
  expect.soft(network.count('file:')).toBe(0)
  expect.soft(policy.messages.filter((text) => text.includes(WORKER_FALLBACK))).toEqual([])
  expect.soft(policy.errors).toEqual([])
  expect.soft(pageErrors).toEqual([])
  expect.soft(await policy.violations(page)).toEqual([])
})

/**
A proxy on this computer that every request to another one goes through: it notes the address and
passes nothing on, so what the app asks for shows with a network and without
*/
async function startRecordingProxy(): Promise<{
  asked: string[]
  args: string[]
  close: () => void
}> {
  const asked: string[] = []
  const proxy = createServer((request, response) => {
    asked.push(String(request.url))
    response.writeHead(502).end()
  })
  // A request over https names only the computer it is for
  proxy.on('connect', (request, socket) => {
    asked.push(String(request.url))
    socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  const address = proxy.address()
  if (address === null || typeof address === 'string') throw new Error('the proxy has no port')
  return {
    asked,
    args: [
      `--proxy-server=http://127.0.0.1:${String(address.port)}`,
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
    ],
    close() {
      proxy.close()
      proxy.closeAllConnections()
    }
  }
}

test('release build asks no other computer for anything, a spelling dictionary included', async ({
  playwright
}) => {
  const proxy = await startRecordingProxy()
  try {
    // A new profile holds no dictionary from an earlier start
    const release = await launchRelease(playwright.chromium, { args: proxy.args })
    try {
      const { page } = release
      await page.getByTestId('welcome-new-from-template').click()
      const search = page.getByRole('dialog').getByRole('textbox').first()
      await search.pressSequentially('mispeled wurds ')
      await expect(search).toHaveValue('mispeled wurds ')
      // The test's own request comes last, over the same way: what the app asked for is before it
      await expect(page.goto(`https://${OUTSIDE_HOST}/`)).rejects.toThrow('ERR_TUNNEL')
      process.stdout.write(`requests to other computers: ${proxy.asked.join(', ')}\n`)
      expect(new Set(proxy.asked)).toEqual(new Set([`${OUTSIDE_HOST}:443`]))
    } finally {
      await release.close()
    }
  } finally {
    proxy.close()
  }
})

test('release build blocks every probe of its content policy', async ({ release }) => {
  const { page, cdp } = release
  // Files outside the app: one the page reads, one it runs
  const outsideText = path.join(release.userDataDir, 'outside.txt')
  const outsideScript = path.join(release.userDataDir, 'outside.js')
  writeFileSync(outsideText, 'outside the app')
  writeFileSync(outsideScript, `globalThis.${OUTSIDE_SENTINEL} = 1`)
  const targets = await attachPage(cdp)
  const policy = await recordViolations(cdp, targets)
  await reloadWindow(page)
  const trust = await trustTestText(page)

  let blocked = 0
  for (const probe of POLICY_PROBES) {
    const earlier = await policy.violations(page)
    const outcome = await page.evaluate(probe.run, {
      text: pathToFileURL(outsideText).href,
      script: pathToFileURL(outsideScript).href,
      sentinel: OUTSIDE_SENTINEL,
      trust
    })
    expect(probe.directive === undefined ? ['blocked'] : ['blocked', 'sent'], probe.name).toContain(
      outcome
    )
    await expectNewViolation(async () => policy.violations(page), probe.directive, earlier.length)
    blocked++
  }
  // The script on disk stopped at the browser, short of main's own filter behind it
  await expect
    .poll(() => policy.messages)
    .toContain(`Not allowed to load local resource: ${pathToFileURL(outsideScript).href}`)
  expect(logLines(release.userDataDir, 'Refused a file request')).toEqual([])
  const violations = await policy.violations(page)
  // What the page refused reaches main's log too, each distinct refusal once, in the same order
  const refusals = [
    ...new Set(violations.map((violation) => `${violation.directive} ${violation.blocked}`))
  ]
  const logged = (): string[] =>
    logLines(release.userDataDir, POLICY_REFUSAL).map(
      (line) => line.split(POLICY_REFUSAL).at(-1) ?? ''
    )
  await expect.poll(logged).toEqual(refusals)
  process.stdout.write(
    `csp probes: run ${String(POLICY_PROBES.length)}, blocked ${String(blocked)}; violations ${String(violations.length)}, refusals logged ${String(logged().length)}\n`
  )
  expect(POLICY_PROBES.length).toBeGreaterThan(0)
  expect(blocked).toBe(POLICY_PROBES.length)
  expect(violations.length).toBeGreaterThan(0)
  for (const { policy: original } of violations) expect(original).toBe(PRODUCTION_CSP)
})

test('release build answers only for the files it ships', async ({ release }) => {
  const { page, cdp } = release
  const targets = await attachPage(cdp)
  const statuses = new Map<string, unknown>()
  cdp.on(({ method, params, sessionId }) => {
    if (method !== 'Network.responseReceived' || sessionId !== targets.page) return
    const url = field(params['response'], 'url')
    if (typeof url === 'string') statuses.set(url, field(params['response'], 'status'))
  })
  await targets.each(async (session) => cdp.send('Network.enable', {}, session))
  await page.evaluate((urls) => {
    const { document } = globalThis
    for (const url of urls) document.createElement('img').src = url
  }, REFUSED_URLS)
  await expect
    .poll(() => REFUSED_URLS.map((url) => [url, statuses.get(url)]))
    .toEqual(REFUSED_URLS.map((url) => [url, 404]))

  const refusedPaths = (): Set<string | undefined> => {
    const lines = logLines(release.userDataDir, REFUSED_PATH)
    return new Set(lines.map((line) => line.split(REFUSED_PATH)[1]))
  }
  const paths = REFUSED_URLS.map((url) => new URL(url).pathname)
  await expect.poll(refusedPaths).toEqual(new Set(paths))
  process.stdout.write(`distinct refused paths ${String(refusedPaths().size)}\n`)
})

test('release build serves every file it packs', () => {
  const archive = appArchive(readArtifacts().release)
  const { stdout, stderr } = spawnSync(
    process.execPath,
    ['scripts/ci-policy.mjs', 'package', archive],
    { encoding: 'utf8' }
  )
  const packed = /^renderer files (\d+)$/m.exec(stdout)?.[1]
  // The package leaves the source maps out
  const served = [...bundledFiles(path.resolve('out/renderer'))].filter(
    (file) => !file.endsWith('.map')
  )
  process.stdout.write(`served files ${String(served.length)}, renderer files ${String(packed)}\n`)
  expect(served, `${stdout}${stderr}`).toHaveLength(Number(packed))
})

test('release build shows its version and the license files out of its archive', async ({
  release
}) => {
  const { page, pageErrors } = release
  const archive = appArchive(readArtifacts().release)
  const packed = (file: string): string => readPackedFile(archive, file).toString('utf8')
  await page.getByTestId('settings-open').click()
  await page.getByTestId('settings-tab-about').click()
  const manifest: unknown = JSON.parse(packed('package.json'))
  const version = String(field(manifest, 'version'))
  await expect(page.getByRole('tabpanel')).toContainText(`Version ${version}`)

  await page.getByTestId('about-licenses').click()
  const texts = page.getByTestId('license-entries').locator('pre')
  await expect(texts.first()).toHaveText(packed('LICENSE').trim())
  // Every license text the file has between its fences, word for word
  const fenced = packed('THIRD_PARTY_LICENSES.md')
    .matchAll(/^`{4}text\n(.*?)\n`{4}$/gms)
    .map(([, text = '']) => text.trim())
    .toArray()
  const shown = await texts.allTextContents()
  process.stdout.write(
    `licenses: entries shown ${String(shown.length)}, texts packed ${String(fenced.length)}\n`
  )
  expect(fenced.length).toBeGreaterThan(50)
  expect(fenced.filter((text) => shown.every((entry) => !entry.includes(text)))).toEqual([])
  expect(pageErrors).toEqual([])
})

test('release build ships one native module, the one it was built with', () => {
  const archive = appArchive(readArtifacts().release)
  const outside = `${archive}.unpacked`
  const natives = readdirSync(outside, { encoding: 'utf8', recursive: true })
    .filter((file) => file.endsWith('.node'))
    .map((file) => file.replaceAll(path.sep, '/'))
  const pin: unknown = JSON.parse(
    readPackedFile(archive, 'out', 'main', 'native-pin.json').toString('utf8')
  )
  expect(natives).toEqual([`node_modules/classic-level/${String(field(pin, 'file'))}`])
  const [native = ''] = natives
  const sha256 = createHash('sha256')
    .update(readFileSync(path.join(outside, native)))
    .digest('hex')
  process.stdout.write(
    `native modules ${String(natives.length)}: ${native}\n` +
      `  shipped ${sha256}\n  pinned  ${String(field(pin, 'sha256'))}\n`
  )
  expect(sha256).toBe(field(pin, 'sha256'))
})

/**
The database folder of the profile, copied: an app may still have the original open
*/
function copiedDatabase(userDataDirectory: string): string {
  const folder = mkdtempSync(path.join(runRoot(), 'database-'))
  const copy = path.join(folder, 'leveldb')
  const source = path.join(userDataDirectory, 'Local Storage', 'leveldb')
  expect(copyStorageDirectory(source, copy)).toBe('copied')
  return copy
}

/**
The marker of a finished carry-over as the profile holds it on disk, not only in the browser
*/
async function markerOnDisk(userDataDirectory: string): Promise<string | undefined> {
  const database = new ClassicLevel(copiedDatabase(userDataDirectory), { createIfMissing: false })
  await database.open()
  try {
    // The browser stores plain text behind a byte 1, a key also behind its origin and a byte 0
    const stored: unknown = await database.get(
      `_${APP_SCHEME}://${APP_HOST}\0${BYTE_ONE}${ORIGIN_HANDOVER_KEY}`
    )
    return typeof stored === 'string' ? stored.slice(1) : undefined
  } finally {
    await database.close()
  }
}

/**
What the app's origin holds in the browser, by key
*/
async function originEntries(cdp: Cdp, targets: TargetTree): Promise<Map<string, string>> {
  const storageId = { securityOrigin: `${APP_SCHEME}://${APP_HOST}`, isLocalStorage: true }
  await cdp.send('DOMStorage.enable', {}, targets.page)
  const { entries } = await cdp.send('DOMStorage.getDOMStorageItems', { storageId }, targets.page)
  const pairs = isList(entries) ? entries : []
  return new Map(
    pairs.map((pair) => {
      const [key, value] = isList(pair) ? pair : []
      return [String(key), String(value)]
    })
  )
}

const describeEntries = (
  entries: readonly (readonly [string, string])[]
): Map<string, ExpectedValue> => new Map(entries.map(([key, value]) => [key, describeValue(value)]))

/**
The names of the plugins the 1.9.0 profile had open
*/
function savedPluginNames(): unknown[] {
  const saved: unknown = JSON.parse(readPayloads('v1.9.0')['mz-plugin-studio-plugin'] ?? 'null')
  const plugins = field(field(saved, 'state'), 'openPlugins')
  return isList(plugins) ? plugins.map((plugin) => field(field(plugin, 'meta'), 'name')) : []
}

test('release build carries the saved state of 1.9.0 over once', async ({ playwright }) => {
  const profile = copyV190Profile(runRoot())
  const expected = readExpected()
  const marker = JSON.stringify({ status: 'copied', keys: expected.size })
  const names = savedPluginNames()
  expect(expected.size).toBeGreaterThan(0)
  expect(names.length).toBeGreaterThan(0)
  const statusFile = path.join(profile, 'storage-handover.json')

  /**
  One start on the profile: the app's page shows the saved tabs, and its origin holds every saved
  entry and the marker, nothing else. The unsaved tabs hold a normal close back with a question,
  so the start ends by a kill, once `untilDone` passes for what is on disk.
  */
  const start = async (
    untilDone: () => void | Promise<void>,
    check?: (page: Page) => Promise<void>
  ): Promise<void> => {
    const release = await launchRelease(playwright.chromium, { userDataDir: profile })
    const { page, cdp, pageErrors } = release
    try {
      const targets = await attachPage(cdp)
      await expect(page.getByTestId('plugin-tab')).toHaveCount(names.length)
      const labels = await tabNames(page)
      expect(labels.map((label) => label?.replace(/ \(unsaved changes\)$/, ''))).toEqual(names)
      const entries = await originEntries(cdp, targets)
      expect(entries.get(ORIGIN_HANDOVER_KEY)).toBe(marker)
      expect(entries.has(V190_DELETED_KEY)).toBe(false)
      entries.delete(ORIGIN_HANDOVER_KEY)
      expect(describeEntries([...entries])).toEqual(expected)
      await check?.(page)
      expect(pageErrors).toEqual([])
      await expect(untilDone).toPass({ timeout: ON_DISK_MS })
    } finally {
      await release.close()
    }
  }

  await start(async () => {
    expect(await markerOnDisk(profile)).toBe(marker)
  })
  expect(existsSync(statusFile)).toBe(false)
  // The earlier version still finds its own work
  const left = await readFileOriginEntries(copiedDatabase(profile))
  expect(describeEntries(left)).toEqual(expected)

  await start(() => {
    expect(readFileSync(statusFile, 'utf8')).toBe('{"handover":"confirmed"}')
  })

  const handoverLines = (): string[] => logLines(profile, 'origin handover:')
  const earlier = handoverLines()
  expect(earlier.filter((line) => line.includes('origin handover: read'))).toHaveLength(2)
  await start(
    () => {
      expect(logLines(profile, 'Main window created')).toHaveLength(3)
    },
    async (page) => {
      // Read back from this load: the unsaved tabs would hold a reload back with a question
      const documents = await page.evaluate(() =>
        performance.getEntriesByType('navigation').map(({ name }) => name)
      )
      process.stdout.write(`upgrade: third start loaded ${documents.join(', ')}\n`)
      expect(documents).toEqual([APP_PAGE_URL])
    }
  )
  expect(handoverLines()).toEqual(earlier)
  process.stdout.write(
    `upgrade: keys ${String(expected.size)}, tabs ${String(names.length)}, starts 3; ` +
      'what survives a crash during the first start is not measured here\n'
  )
})

test('release build sends every script sink through its own policies', async ({ playwright }) => {
  // Each leg on its own launch; the first two load the page again under the recorders, and the
  // upgrade is read as it loaded: from the browser's log, which keeps earlier entries, and main.log
  const legs: { name: string; userDataDir?: string; play: (release: Release) => Promise<void> }[] =
    [
      {
        name: 'scripted session',
        async play(release) {
          const { page } = release
          await runScriptedSession(page, await projectOpenedBefore(release))
          // An open list brings a style of its own
          await page.getByTestId('plugin-browser-toggle').click()
          await page.getByTestId('plugin-browser-panel').getByRole('combobox').first().click()
          await expect(page.getByRole('listbox')).toBeVisible()
        }
      },
      {
        name: 'editor',
        async play({ page }) {
          await reloadWindow(page)
          await newPlugin(page)
          await checkBrokenCode(page)
        }
      },
      {
        name: 'upgrade',
        userDataDir: copyV190Profile(runRoot()),
        async play({ page }) {
          await expect(page.getByTestId('plugin-tab')).toHaveCount(savedPluginNames().length)
        }
      }
    ]
  const seen: { name: string; violations: Violation[]; refused: string[]; logged: string[] }[] = []
  let sinks = 0
  for (const { name, play, ...options } of legs) {
    const release = await launchRelease(playwright.chromium, options)
    try {
      const targets = await attachPage(release.cdp)
      const policy = await recordViolations(release.cdp, targets)
      await release.cdp.send(
        'Page.addScriptToEvaluateOnNewDocument',
        { source: SINK_COUNTER },
        targets.page
      )
      await play(release)
      const counted = await release.page.evaluate(
        (key): unknown => Reflect.get(globalThis, key),
        TRUSTED_SINKS
      )
      sinks += Number(counted ?? 0)
      seen.push({
        name,
        violations: await policy.violations(release.page),
        refused: [...policy.refused, ...policy.errors],
        logged: logLines(release.userDataDir, POLICY_REFUSAL)
      })
    } finally {
      await release.close()
    }
  }
  const violations = seen.reduce((sum, leg) => sum + leg.violations.length, 0)
  process.stdout.write(`trusted types violations ${String(violations)}, sinks ${String(sinks)}\n`)
  expect(seen).toEqual(legs.map(({ name }) => ({ name, violations: [], refused: [], logged: [] })))
  expect(sinks).toBeGreaterThan(0)
})

test('a second start on the same profile focuses the first', async ({ release, playwright }) => {
  const { code, stderr } = await startReleaseAgain(release.userDataDir, SECOND_START_MS)
  const hasExited = code !== undefined
  process.stdout.write(
    `second start: exited within ${String(SECOND_START_MS)} ms: ${String(hasExited)}\n` +
      `instances alive ${String(1 + Number(!hasExited))}\n`
  )
  expect(hasExited, `exited within ${String(SECOND_START_MS)} ms`).toBe(true)
  expect(code, stderr).toBe(0)

  // Both starts write this one log: the second got no further than the lock, and opened no window
  await expect.poll(() => logLines(release.userDataDir, 'focused the main window')).toHaveLength(1)
  expect(logLines(release.userDataDir, 'Main window created')).toHaveLength(1)
  expect(await pageTargets(release.cdp)).toHaveLength(1)

  // The lock belongs to the profile: a start on another one runs beside the first
  const other = await launchRelease(playwright.chromium)
  try {
    await expect(other.page.getByTestId('settings-open')).toBeVisible()
    await expect(release.page.getByTestId('settings-open')).toBeVisible()
  } finally {
    await other.close()
  }
})

/**
The addresses the app and every process below it listen on, but for the DevTools endpoint this test
asked for
*/
async function ownListeners({ pid, devToolsPort }: Release): Promise<string[]> {
  const { processes, unread, sockets } = await listListeningSockets(pid)
  const own = sockets.filter(({ port }) => port !== devToolsPort)
  const addresses = own.map(({ address, port }) => `${address}:${String(port)}`)
  process.stdout.write(
    `release sockets: processes scanned ${String(processes)}, not readable ${String(unread.length)}, ` +
      `found ${String(sockets.length)}, the app's own ${String(own.length)} (${addresses.join(', ')})\n`
  )
  // One that cannot be read could listen without a trace of it here
  expect(unread.map(({ name }) => name)).toEqual([])
  // The one that is known to be there, so the scan does see what the app listens on
  expect(sockets.length - own.length, 'DevTools sockets').toBe(1)
  return addresses
}

test('release build listens on nothing while its MCP server is off', async ({ release }) => {
  // Main answers this once it is through with the server's start
  const status = await release.page.evaluate(async () => globalThis.api.mcp.status())
  expect(status).toEqual({ state: 'off' })
  expect(await ownListeners(release)).toEqual([])
})

/**
Prints how many of its cases a check ran, and fails when that is none
*/
function countCases(what: string, count: number): void {
  process.stdout.write(`${what} cases ${String(count)}\n`)
  expect(count, `${what} cases`).toBeGreaterThan(0)
}

/**
What the endpoint answers a request: the status, the two headers that say what it takes, and the
JSON, if any
*/
async function ask(door: McpAccess, sent: Sent) {
  const { status, headers, body } = await sendRequest(door, sent)
  const json: unknown = body === '' ? 'nothing' : JSON.parse(body)
  return { status, allow: headers.allow, asksFor: headers['www-authenticate'], json }
}

/**
Sends every request the front door has to judge, and answers the reason it gave for each refusal.
Neither a request nor the door goes into a check, as a kept trace would then have the key.
*/
async function tryFrontDoor(door: McpAccess): Promise<unknown[]> {
  const refused = refusedRequests(door.key)
  const answers: unknown[] = []
  const reasons: unknown[] = []
  for (const [name, , sent] of refused) {
    const { json, ...answer } = await ask(door, { body: PING, ...sent })
    answers.push({ name, ...answer })
    reasons.push(field(field(json, 'error'), 'message'))
  }
  for (const [name, sent] of ADMITTED) {
    answers.push({ name, ...(await ask(door, { body: PING, ...sent })) })
  }
  expect(answers).toEqual([
    ...refused.map(([name, status]) => ({
      name,
      status,
      allow: status === 405 ? 'POST' : undefined,
      asksFor: status === 401 ? 'Bearer' : undefined
    })),
    ...ADMITTED.map(([name]) => ({ name, status: 200, json: JSON.parse(PONG) as unknown }))
  ])
  countCases('front door', answers.length)
  return reasons
}

/**
What the app's log says of a client that agreed on a protocol version with it
*/
const connected = (version: string): string => `[mcp] Connected, protocol ${version}`

/**
What the app's log says of the messages below: the reasons of its refusals, and its other lines
*/
const PROTOCOL_LOG = {
  reasons: ['Method not found', 'Unknown tool'],
  lines: [
    ...STARTED_WITH.map(([, answered]) => connected(answered)),
    '[mcp] get_plugin: invalid-arguments'
  ]
}

/**
Sends the messages an official client never would, and those it starts with
*/
async function tryProtocol(door: McpAccess): Promise<void> {
  const answers: unknown[] = []
  for (const [name] of STARTED_WITH) answers.push({ name, ...(await ask(door, startWith(name))) })
  for (const [name, sent] of UNANSWERED) {
    answers.push({ name, ...(await ask(door, { body: JSON.stringify(sent) })) })
  }
  for (const [name, method, params] of UNKNOWN) {
    answers.push({ name, ...(await ask(door, { body: message(method, params) })) })
  }
  expect(answers).toMatchObject([
    ...STARTED_WITH.map(([name, protocolVersion]) => ({
      name,
      status: 200,
      json: { id: 7, result: { protocolVersion } }
    })),
    ...UNANSWERED.map(([name]) => ({ name, status: 202, json: 'nothing' })),
    ...UNKNOWN.map((unknown) => ({
      name: unknown[0],
      status: 200,
      json: { id: 7, error: { code: unknown[3] } }
    }))
  ])
  countCases('conformance', answers.length)
}

const CLIENT_PLUGIN = 'Written_By_A_Client'

// A remark no log line may repeat, and more lines than one answer holds
const CLIENT_REMARK = '// Só o cliente sabe disto'
const CLIENT_CODE = Array.from({ length: 900 }, (_, line) => `${CLIENT_REMARK} ${String(line)}`)

/**
Has the official client make, edit, read and save a plugin, and checks that the file is what it
read, window by window. Answers that file and the tools it called, in order.
*/
async function runClientSession(
  client: Client,
  name: string
): Promise<{ file: string; called: McpToolName[] }> {
  const called: McpToolName[] = []
  const call = async (request: McpToolRequest): Promise<unknown> => {
    called.push(request.tool)
    const { isError, value } = await callTool(client, request)
    expect(isError ? value : 'none', request.tool).toBe('none')
    return value
  }

  const { tools } = await client.listTools()
  expect(tools.map(({ name }) => name)).toEqual([...MCP_TOOLS])
  const made = await call({ tool: 'create_plugin', args: { meta: { name } } })
  const tabId = textAt(made, 'tabId')
  const operations = [{ op: 'setCustomCode', code: CLIENT_CODE.join('\n') }] as const
  await call({ tool: 'edit_plugin', args: { tabId, operations: [...operations] } })

  const read: string[] = []
  const hashes = new Set<string>()
  let fromLine: unknown = 1
  while (typeof fromLine === 'number') {
    const window = { fromLine, lineCount: 400 }
    const answer = await call({ tool: 'generate_code', args: { tabId, window } })
    read.push(textAt(answer, 'window', 'text'))
    hashes.add(textAt(answer, 'sha256'))
    fromLine = field(field(answer, 'window'), 'nextLine')
  }
  const file = textAt(await call({ tool: 'save_plugin', args: { tabId } }), 'file')
  const bytes = readFileSync(file)
  process.stdout.write(
    `generated code: windows ${String(read.length)}, bytes ${String(bytes.length)}\n`
  )
  expect(read.length).toBeGreaterThan(1)
  expect(read.join('')).toContain(CLIENT_CODE.at(-1))
  const generated = Buffer.from(read.join(''))
  expect(bytes.equals(generated)).toBe(true)
  expect([...hashes]).toEqual([createHash('sha256').update(bytes).digest('hex')])
  return { file, called }
}

/**
Checks what the app's log says of its MCP server: each reason of a refusal once, `others` for the
rest, and nothing a client sent
*/
function expectSilentLog(
  { userDataDir }: Release,
  { port, key }: McpAccess,
  { reasons, others }: { reasons: unknown[]; others: string[] }
): void {
  const log = readFileSync(path.join(userDataDir, 'logs', 'main.log'), 'utf8')
  const secrets = {
    key,
    'wrong key': WRONG_KEY,
    host: 'evil.example',
    message: 'jsonrpc',
    code: CLIENT_REMARK
  }
  // First, and by name: a line that has the key would be in the kept trace of a check
  const leaked = Object.entries(secrets).filter(([, text]) => log.includes(text))
  expect(leaked.map(([name]) => name)).toEqual([])

  const lines = logLines(userDataDir, '[mcp]').map((line) => line.slice(line.indexOf('[mcp]')))
  const refusal = '[mcp] Refused a request: '
  const logged = lines.filter((line) => line.startsWith(refusal))
  process.stdout.write(`refusals ${String(reasons.length)}, logged ${String(logged.length)}\n`)
  expect(logged).toEqual([...new Set(reasons)].map((reason) => `${refusal}${String(reason)}`))
  // The wait for the page asks for the state as often as it has to
  const waiting = new Set(['not-ready', 'ok'].map((kind) => `[mcp] get_studio_state: ${kind}`))
  expect(lines.filter((line) => !line.startsWith(refusal) && !waiting.has(line))).toEqual([
    `[mcp] Listening on 127.0.0.1:${String(port)}`,
    ...others
  ])
}

/**
Launches the app as it starts for a user who turned the server on, but for the port, which it then
takes
*/
async function launchWithMcp(browsers: BrowserType): Promise<Release> {
  const profile = mkdtempSync(path.join(runRoot(), 'mcp-profile-'))
  const settings = { enabled: true, key: randomBytes(32).toString('hex') }
  writeFileSync(settingsFile(profile), JSON.stringify(settings), { mode: 0o600 })
  return launchRelease(browsers, { userDataDir: profile })
}

async function accessTo({ page, userDataDir }: Release): Promise<McpAccess> {
  return accessOf(await page.evaluate(async () => globalThis.api.mcp.status()), userDataDir)
}

/**
Opens a project, and waits until the page that has it takes tool calls
*/
async function openProjectForTools(release: Release, access: McpAccess): Promise<string> {
  const project = await projectOpenedBefore(release)
  await openRecentProject(release.page, project)
  const isRefused = async (): Promise<boolean> => {
    const { isError } = await callOnce(access, { tool: 'get_studio_state', args: {} })
    return isError
  }
  await expect.poll(isRefused).toBe(false)
  return project
}

test('release build lets only a client with the key in, on one loopback socket', async ({
  playwright
}) => {
  const release = await launchWithMcp(playwright.chromium)
  try {
    const { page, cdp, pageErrors } = release
    const targets = await attachPage(cdp)
    const network = await attachNetworkRecorder(cdp, targets)
    const policy = await recordViolations(cdp, targets)
    const access = await accessTo(release)
    const only = [`127.0.0.1:${String(access.port)}`]
    expect(await ownListeners(release)).toEqual(only)

    await openProjectForTools(release, access)
    const reasons = await tryFrontDoor(access)
    await tryProtocol(access)
    const client = await connectClient(access)
    const packed = readPackedFile(appArchive(readArtifacts().release), 'package.json')
    const version = field(JSON.parse(packed.toString('utf8')), 'version')
    expect(client.getServerVersion()).toEqual({ name: 'mz-plugin-studio', version })
    const { called } = await runClientSession(client, CLIENT_PLUGIN)
    await client.close()

    expect(await ownListeners(release)).toEqual(only)
    network.print()
    policy.print()
    expectProductionPolicy(network)
    for (const scheme of REMOTE_SCHEMES) expect(network.count(scheme), scheme).toBe(0)
    expect(network.count('app:')).toBeGreaterThan(0)
    // A request the policy stops is not sent, and so not counted above
    expect(await policy.violations(page)).toEqual([])
    expect(policy.refused).toEqual([])
    expect(pageErrors).toEqual([])
    expectSilentLog(release, access, {
      reasons: [...reasons, ...PROTOCOL_LOG.reasons],
      others: [
        ...PROTOCOL_LOG.lines,
        connected(LATEST),
        ...called.map((tool) => `[mcp] ${tool}: ok`)
      ]
    })
  } finally {
    await release.close()
  }
})

/**
Without Windows there is no relay to run: what is left to check is that no compiled one is among
the build's files. Answers how many files it looked at.
*/
function checkNoRelayBuilt(): number {
  const built = readdirSync(path.join(process.cwd(), 'dist'), { encoding: 'utf8', recursive: true })
  const relays = built.filter((file) => path.basename(file) === MCP_RELAY_FILE)
  process.stdout.write(`built files ${String(built.length)}, relays ${String(relays.length)}\n`)
  expect(built.length).toBeGreaterThan(0)
  expect(relays).toEqual([])
  return built.length
}

const RELAY_PLUGIN = 'テスト ä'

const nestedPing = (id: number, levels: number): string =>
  `{"jsonrpc":"2.0","id":${String(id)},"method":"ping","params":{"a":${'['.repeat(levels)}${']'.repeat(levels)}}}`

// The relay keeps it to itself: the call it names was answered before the relay read on
const CANCEL = '{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":10}}'

// What a program writes that knows only stdio, and the id its answer has: none for a message
// that asks for nothing. An `ID` beside the `id` is another member, whichever comes first.
const RELAY_LINES: [string, string | number | undefined][] = [
  [message('initialize', { protocolVersion: LATEST }), 7],
  ['{"jsonrpc":"2.0","method":"notifications/initialized"}', undefined],
  ['{"jsonrpc":"2.0","id":"right","ID":"wrong","method":"ping"}', 'right'],
  ['{"jsonrpc":"2.0","ID":8,"id":9,"method":"ping"}', 9],
  [String.raw`{"jsonrpc":"2.0","id":"a \"b\"","method":"ping"}`, 'a "b"'],
  ['{"jsonrpc":"2.0","id":-1,"method":"ping"}', -1],
  [nestedPing(10, 200), 10],
  [CANCEL, undefined]
]

// What the relay's reader gives up on: an escape that is none, and more levels than it follows
const UNREADABLE_LINES = [
  String.raw`{"jsonrpc":"2.0","id":11,"method":"\uZZZZ"}`,
  nestedPing(12, 100_000)
]

/**
Has a relay take `lines` and then the end of its input. Gives the messages it wrote, and how many
lines it could not send on: it reports each on its error output.
*/
async function relayAnswers(
  profile: string,
  key: string,
  lines: readonly string[]
): Promise<{ answers: unknown[]; unsent: number }> {
  const { code, stdout, stderr } = await runRelay(profile, lines)
  // First, and only as a yes or no: the texts would be in the kept trace of a check
  expect(`${stdout}${stderr}`.includes(key), 'the relay writes the key').toBe(false)
  expect(code, stderr).toBe(0)
  const written = stdout.split('\n')
  expect(written.at(-1), 'after the last line').toBe('')
  return {
    answers: written.slice(0, -1).map((line): unknown => JSON.parse(line)),
    unsent: stderr.split('\n').length - 1
  }
}

/**
Has a relay whose server is off take lines it cannot read, then one it can: each of the first gets
an error without an id, and none ends the relay
*/
async function tryUnreadableLines(profile: string, key: string): Promise<number> {
  const { answers } = await relayAnswers(profile, key, [...UNREADABLE_LINES, nestedPing(13, 1)])
  expect(answers.map((answer) => field(answer, 'id'))).toEqual([
    ...UNREADABLE_LINES.map(() => undefined),
    13
  ])
  const error = { code: -32_000, message: expect.stringContaining(SERVER_OFF) as unknown }
  expect(answers).toMatchObject(answers.map(() => ({ jsonrpc: '2.0', error })))
  return answers.length
}

/**
Has a relay take each of the lines it can read. Every request gets one line
back: what the server answered or, when there is a `reason` why it was not asked, an error with it.
A cancel is the only line the relay does not even try to send.
Answers how many there were.
*/
async function tryRelayLines(profile: string, key: string, reason?: string): Promise<number> {
  const { answers, unsent } = await relayAnswers(
    profile,
    key,
    RELAY_LINES.map(([line]) => line)
  )
  const outcome =
    reason === undefined
      ? { result: {} }
      : { error: { code: -32_000, message: expect.stringContaining(reason) as unknown } }
  const ids = RELAY_LINES.flatMap(([, id]) => id ?? [])
  expect(answers).toMatchObject(ids.map((id) => ({ jsonrpc: '2.0', id, ...outcome })))
  const sent = RELAY_LINES.filter(([line]) => line !== CANCEL)
  expect(unsent, 'lines the relay could not send on').toBe(reason === undefined ? 0 : sent.length)
  countCases(`relay lines, ${reason ?? 'the server answers'}:`, answers.length)
  return answers.length
}

const SERVER_OFF = 'The MCP server of MZ Plugin Studio is off'
const PORT_TAKEN = 'Another program has the port'

// A client that waits longer hangs: the relay itself has nobody to wait for
const IN_TIME = { timeout: 15_000 }

/**
The settings of an app that is gone, as they are when the system has given the number of its process
to this one: only the time the process was created tells the two apart
*/
function reuseProcess(profile: string): void {
  const left: unknown = JSON.parse(readFileSync(settingsFile(profile), 'utf8'))
  expect(typeof field(left, 'pidCreatedAt')).toBe('number')
  const reused = { ...(isRecord(left) && left), pid: process.pid }
  writeFileSync(settingsFile(profile), JSON.stringify(reused))
}

/**
Another program on the port the settings name, while they still name the process of an app that is
gone, and then also its own by the same number: the relay tells the client so, and does not even
connect. Answers how many requests it had.
*/
async function tryRelayOnTakenPort(
  client: Client,
  profile: string,
  access: McpAccess
): Promise<number> {
  let connections = 0
  const stranger = createServer((_, response) => response.end())
  stranger.on('connection', () => {
    connections += 1
  })
  stranger.listen(access.port, '127.0.0.1')
  await once(stranger, 'listening')
  try {
    await expect(client.ping(IN_TIME)).rejects.toThrow(PORT_TAKEN)
    let refused = await tryRelayLines(profile, access.key, PORT_TAKEN)
    reuseProcess(profile)
    refused += await tryRelayLines(profile, access.key, PORT_TAKEN)
    process.stdout.write(`connections from the relay ${String(connections)}\n`)
    expect(connections, 'connections from the relay').toBe(0)
    // The count does see one
    await statusFor(access.url, WRONG_KEY)
    expect(connections, 'connections with that of the test').toBe(1)
    return refused
  } finally {
    stranger.close()
  }
}

/**
Checks that a relay at work listens on nothing, nor does any process below it
*/
async function expectNoListener(relay: number): Promise<void> {
  const { processes, unread, sockets } = await listListeningSockets(relay)
  process.stdout.write(
    `relay sockets: processes scanned ${String(processes)}, not readable ${String(unread.length)}, ` +
      `found ${String(sockets.length)}\n`
  )
  expect(processes).toBeGreaterThan(0)
  expect(unread).toEqual([])
  expect(sockets).toEqual([])
}

/**
Has a client save a plugin, then the user the same tab, and checks that this changes no byte
*/
async function expectSameSave(client: Client, page: Page, project: string): Promise<void> {
  const { file } = await runClientSession(client, RELAY_PLUGIN)
  const saved = readFileSync(file)
  expect(readdirSync(pluginsDirectory(project))).toContain(`${RELAY_PLUGIN}.js`)
  expect(await tabNames(page)).toEqual([RELAY_PLUGIN])
  await page.getByTestId('plugin-tab').click()
  await saveAndWaitForWrite(page, file)
  const isSame = saved.equals(readFileSync(file))
  process.stdout.write(
    `relay save: bytes ${String(saved.length)}, the same from the app ${String(isSame)}\n`
  )
  expect(isSame).toBe(true)
}

/**
Gives the settings of an app that is closed another key. The app makes one only after a question to
the user, which nothing here can answer.
*/
function changeKey(profile: string): void {
  const left: unknown = JSON.parse(readFileSync(settingsFile(profile), 'utf8'))
  const changed = { ...(isRecord(left) && left), key: randomBytes(32).toString('hex') }
  writeFileSync(settingsFile(profile), JSON.stringify(changed))
}

/**
Takes one relay, and the client that started it, through all that can become of the app: it
serves, it is started again with a new key, its server is off, and it is gone with another program
on its port. Answers how many requests got their line meanwhile.
*/
async function tryRelay(
  browsers: BrowserType,
  release: Release,
  { client, pid }: Awaited<ReturnType<typeof connectRelay>>
): Promise<number> {
  const { page, userDataDir: profile } = release
  const old = await accessTo(release)
  await expectSameSave(client, page, await openProjectForTools(release, old))
  const served = await tryRelayLines(profile, old.key)
  await expectNoListener(pid)

  await release.close()
  changeKey(profile)
  const next = await launchRelease(browsers, { userDataDir: profile })
  try {
    return served + (await tryRelayAfterNewKey(next, client, old))
  } finally {
    await next.close()
  }
}

/**
The rest of it, from the start with a new key on, for the client whose relay runs since before
*/
async function tryRelayAfterNewKey(
  release: Release,
  client: Client,
  old: McpAccess
): Promise<number> {
  const { page, userDataDir: profile } = release
  const access = await accessTo(release)
  expect(access.port).toBe(old.port)
  expect(await statusFor(access.url, old.key), 'the old key').toBe(401)
  const { tools } = await client.listTools({}, IN_TIME)
  countCases('tools the relay lists with the new key:', tools.length)

  const listening = readFileSync(settingsFile(profile))
  const written: unknown = JSON.parse(listening.toString('utf8'))
  expect(field(written, 'pid')).toBe(release.pid)
  const off = await page.evaluate(async () => globalThis.api.mcp.configure({ enabled: false }))
  expect(off).toEqual({ state: 'off' })
  await expect(client.ping(IN_TIME)).rejects.toThrow(SERVER_OFF)
  const refused =
    (await tryRelayLines(profile, access.key, SERVER_OFF)) +
    (await tryUnreadableLines(profile, access.key))

  // As an app leaves its settings that ends while it listens
  await release.close()
  writeFileSync(settingsFile(profile), listening)
  return refused + (await tryRelayOnTakenPort(client, profile, access))
}

async function checkRelay(browsers: BrowserType): Promise<number> {
  if (relayPath() === undefined) return checkNoRelayBuilt()
  const release = await launchWithMcp(browsers)
  try {
    // The server listens once main has answered this
    await accessTo(release)
    const relay = await connectRelay(release.userDataDir)
    try {
      return await tryRelay(browsers, release, relay)
    } finally {
      await relay.client.close()
    }
  } finally {
    await release.close()
  }
}

test('release build serves a client that knows only stdio, through the relay', async ({
  playwright
}) => {
  // On Windows: the app twice, a scan of the system and a relay for each set of lines, on a slow machine
  test.setTimeout(90_000)
  expect(await checkRelay(playwright.chromium)).toBeGreaterThan(0)
})
