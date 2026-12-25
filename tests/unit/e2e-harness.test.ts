// Static rules of the end-to-end suite under e2e/: what it installs, where it launches the app,
// which locators and test modifiers it may use, and why a run cannot pass with nothing tested.
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FullConfig, FullResult, Suite, TestCase } from '@playwright/test/reporter'
import { listListeningSockets } from '../../e2e/fixtures/sockets'
import {
  isRunning,
  killTree,
  liveProcesses,
  lockHolders,
  type ProcessRecord,
  type RunFile
} from '../../e2e/fixtures/teardown'
import EndToEndReporter from '../../e2e/reporter'
import { REUSE_FLAG } from '../../scripts/e2e-prepare.mjs'
import {
  CONTAINER_OPTIONS,
  IMAGE,
  imageCommand,
  isCopyBack,
  REPORT,
  VISUAL_IMAGE_ENV,
  XVFB
} from '../../scripts/e2e-visual-update.mjs'
import { readJobs, type Job } from '../helpers/workflow-reader'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (file: string): string => readFileSync(path.join(ROOT, file), 'utf8')
const readJson = (file: string): unknown => JSON.parse(read(file))

/**
The value at `keys` inside parsed JSON, or undefined where a level is missing or not an object
*/
function valueAt(value: unknown, ...keys: string[]): unknown {
  let current = value
  for (const key of keys) {
    if (typeof current !== 'object' || current === null) return undefined
    current = Reflect.get(current, key)
  }
  return current
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/**
The entries of a parsed JSON object whose values are strings
*/
function stringEntries(value: unknown): [string, string][] {
  const entries =
    typeof value === 'object' && value !== null
      ? Object.keys(value).map((key): [string, unknown] => [key, Reflect.get(value, key)])
      : []
  return entries.filter((entry): entry is [string, string] => typeof entry[1] === 'string')
}

function byCodeUnit(left: string, right: string): number {
  if (left === right) return 0
  return left < right ? -1 : 1
}

const FIXTURE_MODULE = 'e2e/fixtures/app.ts'
// The release build and the MZ engine are spawned, not launched through the test library
const SPAWN_MODULES = new Set([FIXTURE_MODULE, 'e2e/fixtures/mz-project.ts'])
const CONFIG = 'e2e/playwright.config.ts'
const MZ_PROJECT_ENV = 'MZ_PROJECT_DIR'
const MZ_NWJS_ENV = 'MZ_NWJS_EXE'

// Each rule names what an e2e module must not contain
const BANNED: [string, RegExp][] = [
  ['a fixed wait', /\bwaitForTimeout\b/],
  ['a destroy call', /\.destroy\(/],
  ['a vm import', /(?:from\s+|require\(\s*|import\(\s*)['"](?:node:)?vm['"]/],
  ['a copy-text locator', /\bgetBy(?:Text|Label|Placeholder|Title|AltText)\(/],
  ['a role locator by name', /\bgetByRole\(\s*['"][^'"]*['"]\s*,\s*\{[^}]*\bname\s*:/],
  ['a skipped, focused or expected-to-fail test', /\.(?:skip|only|fixme)\(|\btest\.fail\b/]
]

const SPECIFIERS = [
  /\bfrom\s+['"]([^'"]+)['"]/g,
  /\bimport\s+['"]([^'"]+)['"]/g,
  /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g
]

const toPosix = (location: string): string => location.split(path.sep).join('/')

/**
e2e modules in the tree: tracked, plus new files git does not ignore
*/
function e2eModules(): string[] {
  return execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'e2e'],
    { cwd: ROOT, encoding: 'utf8' }
  )
    .split('\n')
    .filter((file) => file.endsWith('.ts') && existsSync(path.join(ROOT, file)))
}

const count = (source: string, pattern: RegExp): number =>
  source.match(new RegExp(pattern.source, 'g'))?.length ?? 0

/**
The repository paths of the relative imports under tests/ that are not test helpers
*/
function testImports(file: string, source: string): string[] {
  const directory = path.resolve(ROOT, path.dirname(file))
  return SPECIFIERS.flatMap((pattern) =>
    source
      .matchAll(pattern)
      .map(([, specifier = '']) => specifier)
      .toArray()
  )
    .filter((specifier) => specifier.startsWith('.'))
    .map((specifier) => toPosix(path.relative(ROOT, path.resolve(directory, specifier))))
    .filter((location) => location.startsWith('tests/') && !location.startsWith('tests/helpers/'))
}

/**
True for a value carrying the outcome and the results the reporter reads from a test
*/
function isTestCase(value: unknown): value is TestCase {
  return typeof value === 'object' && value !== null && 'outcome' in value && 'results' in value
}

/**
True for a value carrying the test list the reporter reads from its suite
*/
function isSuite(value: unknown): value is Suite {
  return typeof value === 'object' && value !== null && 'allTests' in value
}

/**
True for an object: the reporter reads no member of its config
*/
function isConfig(value: unknown): value is FullConfig {
  return typeof value === 'object' && value !== null
}

function testCase(outcome: ReturnType<TestCase['outcome']>, runs = 1): TestCase {
  const fake = {
    outcome: () => outcome,
    results: Array.from({ length: runs }, (_, retry) => ({ retry }))
  }
  if (!isTestCase(fake)) throw new Error('the fake test case has no outcome or results')
  return fake
}

const WORKFLOWS = path.join(ROOT, '.github/workflows')
const WORKFLOW_FILES = ['ci.yml', 'release.yml']
const SCREENSHOTS = path.join(ROOT, 'e2e/__screenshots__')

// Every workflow file on disk, so a rule every workflow must keep reaches one added later.
const workflowFiles = (): string[] => readdirSync(WORKFLOWS).filter((f) => f.endsWith('.yml'))

function jobIn(file: string, id: string): Job {
  const job = readJobs(path.join(WORKFLOWS, file)).find((each) => each.id === id)
  if (!job) throw new Error(`${file} has no job ${id}`)
  return job
}

/**
`file:line` of each line of a workflow file that holds `needle`
*/
function workflowLinesWith(file: string, needle: string): string[] {
  return read(`.github/workflows/${file}`)
    .split(/\r?\n/)
    .map((line, index) => ({ line, at: `${file}:${String(index + 1)}` }))
    .filter(({ line }) => line.includes(needle))
    .map(({ at }) => at)
}

// The Windows jobs package the release just before, so they reuse it
const PREPARE_REUSE = `npm run e2e:prepare -- ${REUSE_FLAG}`
const RELEASE_SMOKE =
  'node node_modules/@playwright/test/cli.js test -c e2e/playwright.config.ts --project=release-smoke'
// The report and the traces of a failed run, where Playwright writes them
const REPORT_PATHS = ['path: |', `${REPORT}/`, 'test-results/']
const UPLOAD = /^actions\/upload-artifact@[0-9a-f]{40} # v\d+\.\d+\.\d+$/
// The hosted runner's user, owner of the checkout; the image's non-root user has the same id
const CONTAINER_USER = '1001'

/**
Asserts `job` runs `commands` as single-line steps, in this order, and returns their indexes
*/
function stepsInOrder(job: Job, commands: string[]): number[] {
  const at = commands.map((command) =>
    job.steps.findIndex((step) => step.keys.get('run') === command)
  )
  const previous = [-1, ...at]
  const ordered = at.map((index, n) => index > (previous[n] ?? -1))

  expect(commands.map((command, n) => [`${job.id}: ${command}`, ordered[n]])).toStrictEqual(
    commands.map((command) => [`${job.id}: ${command}`, true])
  )

  return at
}

/**
Asserts `job`'s last step uploads the report and traces only when a step failed
*/
function expectReportUpload(job: Job, after: number | undefined): void {
  const uploads = job.steps.filter((step) => UPLOAD.test(step.keys.get('uses') ?? ''))
  const upload = uploads.at(0)

  expect({
    job: job.id,
    uploads: uploads.length,
    isAfterTests: upload !== undefined && after !== undefined && job.steps.indexOf(upload) > after,
    condition: upload?.keys.get('if'),
    paths: upload?.nested.slice(-REPORT_PATHS.length)
  }).toStrictEqual({
    job: job.id,
    uploads: 1,
    isAfterTests: true,
    condition: 'failure()',
    paths: REPORT_PATHS
  })
}

/**
The project names of the real config, loaded on `platform` with `argv` as the command line
*/
async function configProjects(platform: NodeJS.Platform, argv: string[] = []): Promise<string[]> {
  const projects = await loadedProjects(platform, argv)
  return projects.map((project) => project.name ?? '')
}

/**
The projects of the real config, loaded on `platform` with `argv` as the command line
*/
async function loadedProjects(
  platform: NodeJS.Platform,
  argv: string[]
): Promise<{ name?: string; testIgnore?: unknown }[]> {
  const saved = { platform: process.platform, argv: process.argv }
  Object.defineProperty(process, 'platform', { value: platform })
  process.argv = [...saved.argv.slice(0, 2), ...argv]
  try {
    vi.resetModules()
    const { default: config } = await import('../../e2e/playwright.config')
    return config.projects ?? []
  } finally {
    Object.defineProperty(process, 'platform', { value: saved.platform })
    process.argv = saved.argv
  }
}

/**
What the MZ runtime project of the real config leaves out, loaded on `platform`
*/
async function mzRuntimeIgnore(platform: NodeJS.Platform): Promise<unknown> {
  const projects = await loadedProjects(platform, [])
  return projects.find((project) => project.name === 'mz-runtime')?.testIgnore
}

/**
Unsets the variables that add the optional projects to the config
*/
function unsetProjectVariables(): void {
  vi.stubEnv(VISUAL_IMAGE_ENV, undefined)
  vi.stubEnv(MZ_PROJECT_ENV, undefined)
  vi.stubEnv(MZ_NWJS_ENV, undefined)
}

async function verdict(tests: TestCase[]): Promise<FullResult['status'] | undefined> {
  const reporter = new EndToEndReporter()
  const config = {}
  const suite = { allTests: () => tests }
  if (!isConfig(config) || !isSuite(suite)) throw new Error('the fake run has no test list')
  reporter.onBegin(config, suite)
  const result = await reporter.onEnd()
  return result?.status
}

/**
The e2e modules with their launch and spawn sites, and each rule a module breaks
*/
function scanModules(): {
  files: string[]
  launchSites: number
  spawnSites: number
  violations: string[]
} {
  const files = e2eModules()
  let launchSites = 0
  let spawnSites = 0
  const violations: string[] = []
  for (const file of files) {
    const source = read(file)
    const launches = count(source, /_electron\.launch\(/)
    const spawns = count(source, /\bspawn\(/)
    launchSites += launches
    spawnSites += spawns
    if (file !== FIXTURE_MODULE && launches > 0) violations.push(`${file}: launches`)
    if (!SPAWN_MODULES.has(file) && spawns > 0) violations.push(`${file}: spawns`)
    for (const [rule, pattern] of BANNED)
      if (pattern.test(source)) violations.push(`${file}: ${rule}`)
    for (const imported of testImports(file, source))
      violations.push(`${file}: imports ${imported}`)
  }
  process.stdout.write(
    `e2e scope: files ${String(files.length)}, launch sites ${String(launchSites)}, spawn sites ${String(spawnSites)}, violations ${String(violations.length)}\n`
  )
  return { files, launchSites, spawnSites, violations }
}

describe('e2e harness', () => {
  it('pins the harness packages exactly and installs no browser', () => {
    const manifest = readJson('package.json')
    const lock = readJson('package-lock.json')

    expect([
      valueAt(manifest, 'devDependencies', '@playwright/test'),
      valueAt(manifest, 'devDependencies', '@electron/fuses'),
      valueAt(lock, 'packages', 'node_modules/@playwright/test', 'version'),
      valueAt(lock, 'packages', 'node_modules/@electron/fuses', 'version')
    ]).toStrictEqual(['1.65.1', '2.1.3', '1.65.1', '2.1.3'])

    const workflows = workflowFiles()
    const installs = [
      ...workflows.flatMap((file) => workflowLinesWith(file, 'playwright install')),
      ...stringEntries(valueAt(manifest, 'scripts'))
        .filter(([, script]) => script.includes('playwright install'))
        .map(([name]) => `package.json script ${name}`)
    ]
    process.stdout.write(
      `e2e pins: workflows scanned ${String(workflows.length)}, browser installs ${String(installs.length)}\n`
    )

    expect(workflows.length).toBeGreaterThan(0)
    expect(installs).toStrictEqual([])
  })

  it('launches only from the fixture module', () => {
    const { files, launchSites, spawnSites, violations } = scanModules()

    expect(files.length).toBeGreaterThan(0)
    expect(files).toContain(FIXTURE_MODULE)
    expect(launchSites).toBe(1)
    // One spawn site in each module that may spawn
    expect(spawnSites).toBe(SPAWN_MODULES.size)
    expect(violations).toStrictEqual([])
  })

  it('cannot pass an empty run', async () => {
    expect.hasAssertions()

    const config = read(CONFIG)

    expect(
      [
        'retries: 0',
        'workers: 1',
        "CI: ci = ''",
        "forbidOnly: ci !== ''",
        "'./reporter.ts'"
      ].filter((setting) => !config.includes(setting))
    ).toStrictEqual([])

    const e2e = valueAt(readJson('package.json'), 'scripts', 'e2e')

    expect(e2e).toContain(`-c ${CONFIG}`)
    expect(e2e).not.toContain('--pass-with-no-tests')

    await expect(
      Promise.all(
        [
          [],
          [testCase('expected')],
          [testCase('expected'), testCase('skipped')],
          [testCase('expected'), testCase('flaky', 2)],
          [testCase('expected'), testCase('unexpected')]
        ].map(async (tests) => verdict(tests))
      )
    ).resolves.toStrictEqual(['failed', undefined, 'failed', 'failed', 'failed'])
  })

  it('copies back only Linux baselines from the image run', () => {
    expect(isCopyBack('e2e/__screenshots__/linux/a.png')).toBe(true)
    expect(
      [
        'e2e/__screenshots__/win32/a.png',
        'e2e/__screenshots__/linux/a.txt',
        'e2e/__screenshots__/linux/nested/a.png',
        'package-lock.json',
        'e2e/flows/x.e2e.ts'
      ].filter((location) => isCopyBack(location))
    ).toStrictEqual([])
  })
})

describe('e2e harness: reference pictures', () => {
  it('retakes every reference whose pixels changed, edge pixels included', () => {
    expect(imageCommand(false)).toMatch(/ --update-snapshots=all$/)
    expect(imageCommand(true)).not.toContain('--update-snapshots')
  })
})

describe('e2e harness: Linux image', () => {
  it('runs flows and the visual comparison in the pinned image on Linux', () => {
    const job = jobIn('ci.yml', 'e2e-linux')

    expect(job.keys.get('runs-on')).toBe('ubuntu-24.04')

    const at = stepsInOrder(job, [
      'npm ci --ignore-scripts',
      'node node_modules/electron/install.js',
      'npm run e2e:prepare',
      `${XVFB} npm run e2e`,
      `${XVFB} npm run e2e:visual`
    ])
    expectReportUpload(job, at.at(-1))

    const xvfbRuns = WORKFLOW_FILES.flatMap((file) =>
      readJobs(path.join(WORKFLOWS, file)).flatMap((each) =>
        each.steps.flatMap((step) => step.run).filter((line) => line.includes('xvfb-run'))
      )
    )
    process.stdout.write(`e2e xvfb runs in workflows: ${String(xvfbRuns.length)}\n`)

    expect(xvfbRuns.length).toBeGreaterThan(0)
    expect(xvfbRuns.filter((line) => !line.startsWith(`${XVFB} `))).toStrictEqual([])
  })

  describe('visual project', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('exists only inside the pinned image on Linux', async () => {
      expect.hasAssertions()

      unsetProjectVariables()

      await expect(configProjects('linux')).resolves.toStrictEqual(['flows', 'release-smoke'])

      vi.stubEnv(VISUAL_IMAGE_ENV, '1')

      await expect(configProjects('linux')).resolves.toStrictEqual([
        'flows',
        'release-smoke',
        'visual'
      ])
      await expect(configProjects('win32')).resolves.toStrictEqual(['flows', 'release-smoke'])
    })

    it('names the image run when selected outside the image', async () => {
      expect.hasAssertions()

      unsetProjectVariables()

      await expect(configProjects('linux', ['--project=visual'])).rejects.toThrow(
        'npm run e2e:visual:update -- --check'
      )
      await expect(configProjects('linux', ['--project', 'visual'])).rejects.toThrow(
        'npm run e2e:visual:update -- --check'
      )
      await expect(configProjects('linux', ['--project=flows'])).resolves.toStrictEqual([
        'flows',
        'release-smoke'
      ])
    })

    it('is enabled by the CI image job and the local image run', () => {
      expect(jobIn('ci.yml', 'e2e-linux').nested.get('env')).toStrictEqual([
        `${VISUAL_IMAGE_ENV}: '1'`
      ])
      expect(
        [true, false].filter(
          (isCheck) => !imageCommand(isCheck).includes(`${VISUAL_IMAGE_ENV}=1 ${XVFB} `)
        )
      ).toStrictEqual([])
    })
  })

  it('keeps one image reference', () => {
    const version = text(
      valueAt(readJson('package.json'), 'devDependencies', '@playwright/test')
    ).replaceAll('.', '\\.')

    expect(IMAGE).toMatch(
      new RegExp(String.raw`^mcr\.microsoft\.com/playwright:v${version}-noble@sha256:[0-9a-f]{64}$`)
    )
    expect(jobIn('ci.yml', 'e2e-linux').nested.get('container')).toStrictEqual([
      `image: ${IMAGE}`,
      `options: ${[...CONTAINER_OPTIONS, '--user', CONTAINER_USER].join(' ')}`
    ])

    const references = WORKFLOW_FILES.flatMap((file) =>
      workflowLinesWith(file, 'mcr.microsoft.com/')
    )

    expect(references).toHaveLength(1)
  })
})

describe('e2e harness: Windows', () => {
  it('runs flows and release smoke on Windows and compares no pixels there', () => {
    const packageWin = jobIn('ci.yml', 'package-win')
    const fuses = packageWin.steps.findIndex((step) => step.keys.get('name') === 'Fuse wire')
    const [prepare = -1, e2e = -1] = stepsInOrder(packageWin, [PREPARE_REUSE, 'npm run e2e'])
    expectReportUpload(packageWin, e2e)

    const build = jobIn('release.yml', 'build')
    const wire = build.steps.findIndex((step) => step.keys.get('name') === 'Fuse wire')
    const portable = build.steps.findIndex(
      (step) => step.keys.get('name') === 'Upload release assets'
    )
    const [smokePrepare = -1, smoke = -1] = stepsInOrder(build, [PREPARE_REUSE, RELEASE_SMOKE])

    expect({
      hasFuses: fuses !== -1,
      isE2eAfterFuses: prepare > fuses,
      hasWire: wire !== -1,
      isSmokeAfterWire: smokePrepare > wire,
      isPortableAfterSmoke: portable > smoke
    }).toStrictEqual({
      hasFuses: true,
      isE2eAfterFuses: true,
      hasWire: true,
      isSmokeAfterWire: true,
      isPortableAfterSmoke: true
    })

    const files = workflowFiles()
    const windowsJobs = files.flatMap((file) =>
      readJobs(path.join(WORKFLOWS, file)).filter(
        (each) => each.keys.get('runs-on') === 'windows-2025'
      )
    )
    const pixelLines = windowsJobs.flatMap((each) =>
      each.steps
        .flatMap((step) => [...step.keys.values(), ...step.nested])
        .filter((line) =>
          /e2e:visual|--project=visual|--update-snapshots|__screenshots__/.test(line)
        )
        .map((line) => `${each.id}: ${line}`)
    )
    // A baseline folder for any platform but linux would mean a pixel comparison on it.
    const platforms = readdirSync(SCREENSHOTS, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted(byCodeUnit)
    process.stdout.write(
      `e2e Windows jobs scanned ${String(windowsJobs.length)}, pixel steps ${String(pixelLines.length)}\n`
    )
    process.stdout.write(
      `e2e workflow files scanned ${String(files.length)}; baseline platforms: ${platforms.join(', ')}\n`
    )

    expect({
      jobs: windowsJobs.map((each) => each.id).toSorted(byCodeUnit),
      pixelLines,
      platforms
    }).toStrictEqual({
      jobs: ['build', 'package-win', 'unit-win'],
      pixelLines: [],
      platforms: ['linux']
    })

    const needs = jobIn('ci.yml', 'test').keys.get('needs') ?? ''

    expect(
      needs
        .replaceAll(/^\[|\]$/g, '')
        .split(',')
        .map((id) => id.trim())
    ).toContain('e2e-linux')
  })
})

async function exitedChild(): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
  await once(child, 'exit')
  return child
}

async function runningChild(): Promise<ChildProcess> {
  // Leads its own process group off Windows, as the launched app does
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    detached: process.platform !== 'win32',
    stdio: 'ignore'
  })
  await once(child, 'spawn')
  return child
}

/**
Kills `child` through `killTree` with a runner that records each program it is asked to run
and hands it to `run`, and returns how many `taskkill` runs it saw and whether the child ended
*/
async function killedWith(
  child: ChildProcess,
  platform: NodeJS.Platform,
  run: (child: ChildProcess, file: string, args: readonly string[], done: () => void) => void
): Promise<{ taskkills: number; isEnded: boolean }> {
  const files: string[] = []
  const recording: RunFile = (file, args, done) => {
    files.push(file)
    run(child, file, args, () => {
      done(undefined, '')
    })
  }
  await killTree(child, { platform, execFile: recording })
  if (isRunning(child)) await once(child, 'exit')
  return {
    taskkills: files.filter((file) => file === 'taskkill').length,
    isEnded: !isRunning(child)
  }
}

// Stands in for taskkill on a Linux runner: ends the child as taskkill would
function fakeTaskkill(
  child: ChildProcess,
  _file: string,
  _args: readonly string[],
  done: () => void
): void {
  child.kill('SIGKILL')
  done()
}

// This machine's own program: the real taskkill on Windows
function realRun(
  _child: ChildProcess,
  file: string,
  args: readonly string[],
  done: () => void
): void {
  execFile(file, [...args], () => {
    done()
  })
}

const HOST_TASKKILLS = process.platform === 'win32' ? 1 : 0

describe('e2e harness: teardown', () => {
  it('runs taskkill only while the child runs, and the process-group kill off Windows', async () => {
    expect.hasAssertions()

    const rows = [
      {
        row: 'win32, exited child',
        result: await killedWith(await exitedChild(), 'win32', fakeTaskkill)
      },
      {
        row: 'win32, running child',
        result: await killedWith(await runningChild(), 'win32', fakeTaskkill)
      },
      {
        row: `${process.platform}, running child`,
        result: await killedWith(await runningChild(), process.platform, realRun)
      }
    ]
    process.stdout.write(`taskkill rows: ${String(rows.length)}\n`)

    expect(rows).toStrictEqual([
      { row: 'win32, exited child', result: { taskkills: 0, isEnded: true } },
      { row: 'win32, running child', result: { taskkills: 1, isEnded: true } },
      {
        row: `${process.platform}, running child`,
        result: { taskkills: HOST_TASKKILLS, isEnded: true }
      }
    ])
  })

  it('queries the Windows process list in one place', () => {
    const queries = e2eModules().reduce(
      (sum, file) => sum + count(read(file), /Get-CimInstance Win32_Process\b/),
      0
    )
    process.stdout.write(`Win32_Process queries in e2e: ${String(queries)}\n`)

    expect(queries).toBe(1)
  })
})

// A restart manager query that cannot run
const failingQuery: RunFile = (_file, _args, done) => {
  done(new Error('the query failed'), '')
}

describe('e2e harness: file holders', () => {
  it('asks the restart manager for the holders of the files it is given, and only on Windows', async () => {
    expect.hasAssertions()

    const asked: { command: string; environment: Readonly<Record<string, string>> | undefined }[] =
      []
    const answering =
      (stdout: string): RunFile =>
      (file, args, done, environment) => {
        asked.push({ command: [file, ...args].join(' '), environment })
        done(undefined, stdout)
      }
    const files = ['C:\\run\\a b.log', 'C:\\run\\ü.ldb']
    const one = JSON.stringify({ pid: 7, name: 'Holder', type: 'RmConsole' })
    // The query gives null for a name it may not read
    const many = '[{"pid":4,"name":null,"type":"RmUnknownApp"},{"pid":"not a number"}]'
    const read = await Promise.all([
      lockHolders(files, { platform: 'win32', execFile: answering(one) }),
      lockHolders(files, { platform: 'win32', execFile: answering(many) }),
      lockHolders(files, { platform: 'win32', execFile: answering('[]') }),
      lockHolders([], { platform: 'win32', execFile: answering(one) }),
      lockHolders(files, { platform: 'linux', execFile: answering(one) })
    ])

    await expect(lockHolders(files, { platform: 'win32', execFile: failingQuery })).rejects.toThrow(
      'the query failed'
    )
    expect({
      read,
      queries: asked.map(({ command, environment }) => {
        const encoded = command.split(' ').at(-1) ?? ''
        const script = Buffer.from(encoded, 'base64').toString('utf16le')
        return {
          isEncoded: command.startsWith('powershell -NoProfile -NonInteractive -EncodedCommand '),
          isRestartManager: script.includes('rstrtmgr.dll'),
          namesNoFile: files.every((file) => !script.includes(file) && !command.includes(file)),
          isProcessQuery: script.includes('Win32_Process'),
          environment
        }
      })
    }).toStrictEqual({
      read: [
        [{ pid: 7, name: 'Holder', type: 'RmConsole' }],
        [{ pid: 4, name: '', type: 'RmUnknownApp' }],
        [],
        [],
        []
      ],
      queries: Array.from({ length: 3 }, () => ({
        isEncoded: true,
        isRestartManager: true,
        namesNoFile: true,
        isProcessQuery: false,
        environment: { MZ_LOCKED_FILES: JSON.stringify(files) }
      }))
    })
  })
})

describe('e2e harness: process list', () => {
  it('reads the Windows process query, one process or many', async () => {
    expect.hasAssertions()

    const asked: string[][] = []
    const answering =
      (stdout: string): RunFile =>
      (file, args, done) => {
        asked.push([file, ...args])
        done(undefined, stdout)
      }
    const one = JSON.stringify({
      ProcessId: 7,
      ParentProcessId: 1,
      Name: 'app.exe',
      ExecutablePath: 'C:\\app\\app.exe',
      CommandLine: 'app.exe --flag'
    })
    // The query gives null for a value it may not read
    const many =
      '[{"ProcessId":4,"ParentProcessId":0,"Name":"System","ExecutablePath":null,"CommandLine":null},' +
      '{"ProcessId":"not a number","ParentProcessId":0}]'
    const read = await Promise.all(
      [one, many].map(async (stdout) =>
        liveProcesses({ platform: 'win32', execFile: answering(stdout) })
      )
    )

    expect({
      read,
      queries: asked.map((command) =>
        command
          .join(' ')
          .startsWith('powershell -NoProfile -Command Get-CimInstance Win32_Process ')
      )
    }).toStrictEqual({
      read: [
        [
          {
            pid: 7,
            ppid: 1,
            name: 'app.exe',
            executablePath: 'C:\\app\\app.exe',
            commandLine: 'app.exe --flag'
          }
        ],
        [{ pid: 4, ppid: 0, name: 'System', executablePath: undefined, commandLine: undefined }]
      ],
      queries: [true, true]
    })
  })

  // On Windows this runs a cold PowerShell process query: 3–5 s on a CI runner, at the 5 s default
  it(
    "lists this process with its parent and executable on this machine's own process list",
    { timeout: 30_000 },
    async () => {
      expect.hasAssertions()

      const live = await liveProcesses()
      const self = live.find(({ pid }) => pid === process.pid)
      process.stdout.write(`e2e live processes: ${String(live.length)}\n`)

      expect({
        ppid: self?.ppid,
        executable: self?.executablePath?.toLowerCase()
      }).toStrictEqual({ ppid: process.ppid, executable: process.execPath.toLowerCase() })
    }
  )
})

const processRecord = (pid: number, ppid: number): ProcessRecord => ({
  pid,
  ppid,
  name: 'app',
  executablePath: undefined,
  commandLine: undefined
})

const processWalk = (records: ProcessRecord[]): (() => Promise<ProcessRecord[]>) =>
  vi.fn<() => Promise<ProcessRecord[]>>().mockResolvedValue(records)

describe('e2e harness: listening sockets', () => {
  it('fails when the process it is asked about is not there, rather than find no socket', async () => {
    expect.assertions(2)

    const others = [processRecord(8, 1)]

    await expect(
      listListeningSockets(7, { platform: 'linux', processes: processWalk([]) })
    ).rejects.toThrow('no process 7: no socket was looked for')
    await expect(
      listListeningSockets(7, { platform: 'linux', processes: processWalk(others) })
    ).rejects.toThrow('no process 7: no socket was looked for')
  })

  it('reads the Windows socket query, and names those of the process and all below it', async () => {
    expect.hasAssertions()

    const asked: string[] = []
    const answering: RunFile = (file, args, done) => {
      asked.push([file, ...args].join(' '))
      done(
        undefined,
        '[{"LocalAddress":"127.0.0.1","LocalPort":50001,"OwningProcess":7},' +
          '{"LocalAddress":"::1","LocalPort":50002,"OwningProcess":9},' +
          '{"LocalAddress":"0.0.0.0","LocalPort":135,"OwningProcess":4}]'
      )
    }
    // 9 is a grandchild of 7, listed before its parent; 4 is no relative
    const tree = [
      processRecord(9, 8),
      processRecord(8, 7),
      processRecord(7, 1),
      processRecord(4, 0)
    ]
    const scan = await listListeningSockets(7, {
      platform: 'win32',
      execFile: answering,
      processes: processWalk(tree)
    })

    expect(scan).toStrictEqual({
      processes: 3,
      unread: [],
      sockets: [
        { address: '127.0.0.1', port: 50_001, pid: 7 },
        { address: '::1', port: 50_002, pid: 9 }
      ]
    })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatch(/^powershell -NoProfile -Command Get-NetTCPConnection -State Listen /)
  })

  // On Windows this runs two cold PowerShell queries, as the process list above does one
  it(
    'finds the sockets this process opens on this machine, over IPv4 and IPv6',
    { timeout: 30_000 },
    async () => {
      expect.hasAssertions()

      const servers: Server[] = []
      const opened: { address: string; port: number; pid: number }[] = []
      try {
        for (const host of ['127.0.0.1', '::1']) {
          const server = createServer().listen(0, host)
          servers.push(server)
          await once(server, 'listening')
          const bound = server.address()
          if (typeof bound !== 'object' || bound === null) throw new Error(`no port on ${host}`)
          opened.push({ address: host, port: bound.port, pid: process.pid })
        }
        const { processes, unread, sockets } = await listListeningSockets(process.pid)
        process.stdout.write(
          `sockets: processes ${String(processes)}, found ${String(sockets.length)}\n`
        )

        expect(unread).toStrictEqual([])
        expect(sockets).toStrictEqual(expect.arrayContaining(opened))
      } finally {
        for (const server of servers) server.close()
      }
    }
  )
})

describe('e2e harness: MZ runtime project', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('exists only where MZ_PROJECT_DIR names a project', async () => {
    expect.hasAssertions()

    unsetProjectVariables()

    await expect(configProjects('linux')).resolves.toStrictEqual(['flows', 'release-smoke'])

    vi.stubEnv(MZ_PROJECT_ENV, '')

    await expect(configProjects('linux')).resolves.toStrictEqual(['flows', 'release-smoke'])

    vi.stubEnv(MZ_PROJECT_ENV, '/mz-project')

    await expect(configProjects('linux')).resolves.toStrictEqual([
      'flows',
      'release-smoke',
      'mz-runtime'
    ])
    await expect(configProjects('win32', ['--project=mz-runtime'])).resolves.toStrictEqual([
      'flows',
      'release-smoke',
      'mz-runtime'
    ])
  })

  it('names MZ_PROJECT_DIR when selected without it', async () => {
    expect.hasAssertions()

    unsetProjectVariables()

    await expect(configProjects('linux', ['--project=mz-runtime'])).rejects.toThrow(
      'the mz-runtime project needs MZ_PROJECT_DIR'
    )
    await expect(configProjects('win32', ['--project', 'mz-runtime'])).rejects.toThrow(
      'the mz-runtime project needs MZ_PROJECT_DIR'
    )
    await expect(configProjects('linux', ['--project=flows'])).resolves.toStrictEqual([
      'flows',
      'release-smoke'
    ])
  })

  it('leaves the NW.js level out unless MZ_NWJS_EXE names the engine', async () => {
    expect.hasAssertions()

    unsetProjectVariables()
    vi.stubEnv(MZ_PROJECT_ENV, '/mz-project')

    await expect(mzRuntimeIgnore('linux')).resolves.toBe('mz/nwjs.e2e.ts')

    vi.stubEnv(MZ_NWJS_ENV, '')

    await expect(mzRuntimeIgnore('win32')).resolves.toBe('mz/nwjs.e2e.ts')

    vi.stubEnv(MZ_NWJS_ENV, String.raw`C:\engine\nw.exe`)

    await expect(mzRuntimeIgnore('win32')).resolves.toBeUndefined()
  })

  it('runs the MZ runtime project from its own script, not the e2e one', () => {
    const scripts = valueAt(readJson('package.json'), 'scripts')

    expect([
      valueAt(scripts, 'e2e:mz'),
      text(valueAt(scripts, 'e2e')).includes('mz-runtime')
    ]).toStrictEqual([
      `node node_modules/@playwright/test/cli.js test -c ${CONFIG} --project=mz-runtime`,
      false
    ])
  })
})

describe('e2e harness: owned values', () => {
  it('derives the visual baseline count from the snapshot list, with no number of its own', () => {
    const literals = read('e2e/visual/inventory.e2e.ts').match(/(?<![\w.])\d+(?![\w.])/g) ?? []

    expect(literals).toStrictEqual([])
  })

  it('types the recorded dialog options by method', () => {
    const untyped = read(FIXTURE_MODULE)
      .split('\n')
      .filter((line) => /\boptions\??:\s*unknown\b/.test(line))

    expect(untyped).toStrictEqual([])
  })
})
