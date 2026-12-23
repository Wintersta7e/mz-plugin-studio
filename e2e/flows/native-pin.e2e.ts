// The carry-over of an earlier version's saved state reads it with a native module, which the app
// ships outside its archive and so checks against a pin before it loads it. A copy of the packaged
// app with that file changed must not load it: it asks, and starts empty only once the user says so.
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { BrowserType, Page } from '@playwright/test'
import { APP_PAGE_URL, HANDOVER_APP_URL, ORIGIN_HANDOVER_KEY } from '../../src/shared/app-origin'
import {
  expect,
  field,
  isList,
  launchRelease,
  only,
  readArtifacts,
  runRoot,
  test,
  type Cdp,
  type LaunchedRelease
} from '../fixtures/app'
import { appArchive } from '../fixtures/asar'
import { copyV190Profile, readExpected } from '../fixtures/profile-fixture'

// Runs in the main process before the app does. Each question waits until the test answers it, so
// the test sees what the app did, and did not do, while the user had not chosen yet.
const HOLD_DIALOGS = `(() => {
  const held = { asked: [], answer: undefined }
  globalThis.e2eHeld = held
  require('electron').dialog.showMessageBox = (options) => {
    held.asked.push(options)
    return new Promise((resolve) => {
      held.answer = (response) => resolve({ response, checkboxChecked: false })
    })
  }
})()`

async function evaluateInMain(main: Cdp, expression: string): Promise<unknown> {
  const { result, exceptionDetails } = await main.send('Runtime.evaluate', {
    expression,
    includeCommandLineAPI: true,
    returnByValue: true
  })
  if (exceptionDetails !== undefined) throw new Error(JSON.stringify(exceptionDetails))
  return field(result, 'value')
}

// The place of that button in the question: [Retry, Quit, Continue without]
const CONTINUE_WITHOUT = 2

interface HeldApp extends LaunchedRelease {
  /**
  The options of every question the app asked so far
  */
  asked(): Promise<unknown[]>
  answer(button: number): Promise<void>
}

/**
Starts the build at `executablePath` on a copy of the saved 1.9.0 profile, with its questions held
*/
async function launchHeld(
  browsers: BrowserType,
  executablePath: string,
  waitForUrl: string
): Promise<HeldApp> {
  const connections: Cdp[] = []
  const launched = await launchRelease(browsers, {
    executablePath,
    userDataDir: copyV190Profile(runRoot()),
    waitForUrl,
    prepareMain: async (main) => {
      connections.push(main)
      await evaluateInMain(main, HOLD_DIALOGS)
    }
  })
  const main = only(connections)
  return {
    ...launched,
    async asked() {
      const asked = await evaluateInMain(main, 'globalThis.e2eHeld.asked')
      return isList(asked) ? asked : []
    },
    async answer(button) {
      await evaluateInMain(main, `globalThis.e2eHeld.answer(${String(button)})`)
    }
  }
}

/**
A copy of the twin whose native module differs from the shipped one in a single bit
*/
function tamperedTwin(): string {
  const { twin } = readArtifacts()
  const folder = mkdtempSync(path.join(runRoot(), 'tampered-'))
  const copy = path.join(folder, 'app')
  cpSync(path.dirname(twin), copy, { recursive: true })
  const executable = path.join(copy, path.basename(twin))
  const outside = `${appArchive(executable)}.unpacked`
  const natives = readdirSync(outside, { encoding: 'utf8', recursive: true }).filter((file) =>
    file.endsWith('.node')
  )
  const native = path.join(outside, only(natives))
  const bytes = readFileSync(native)
  bytes.writeUInt8(bytes.readUInt8(bytes.length - 1) ^ 1, bytes.length - 1)
  writeFileSync(native, bytes)
  return executable
}

const savedEntries = async (page: Page): Promise<Record<string, string>> =>
  page.evaluate(() => Object.fromEntries(Object.entries(localStorage)))

const statusFile = (userDataDirectory: string): string =>
  path.join(userDataDirectory, 'storage-handover.json')

test('asks instead of loading a native module that is not the shipped one', async ({
  playwright
}) => {
  const app = await launchHeld(playwright.chromium, tamperedTwin(), HANDOVER_APP_URL)
  try {
    const { page, userDataDir } = app
    await expect.poll(async () => app.asked()).toHaveLength(1)
    const [question] = await app.asked()
    expect(readFileSync(path.join(userDataDir, 'logs', 'main.log'), 'utf8')).toContain(
      'failed at pin: Native module was changed since it shipped'
    )
    // Nothing is decided until the user answers
    expect(page.url()).toBe(HANDOVER_APP_URL)
    expect(await savedEntries(page)).toEqual({})
    expect(existsSync(statusFile(userDataDir))).toBe(false)

    expect(field(question, 'buttons')).toEqual(['Retry', 'Quit', 'Continue without'])
    await app.answer(CONTINUE_WITHOUT)
    await page.waitForURL(APP_PAGE_URL)
    const entries = await savedEntries(page)
    expect(entries[ORIGIN_HANDOVER_KEY]).toBe('{"status":"skipped"}')
    expect(readFileSync(statusFile(userDataDir), 'utf8')).toBe('{"handover":"skipped"}')
    expect(await app.asked()).toHaveLength(1)
  } finally {
    await app.close()
  }
})

test('carries the same profile over without asking when the native module is intact', async ({
  playwright
}) => {
  const app = await launchHeld(playwright.chromium, readArtifacts().twin, APP_PAGE_URL)
  try {
    const entries = await savedEntries(app.page)
    expect(JSON.parse(entries[ORIGIN_HANDOVER_KEY] ?? 'null')).toEqual({
      status: 'copied',
      keys: readExpected().size
    })
    expect(await app.asked()).toEqual([])
  } finally {
    await app.close()
  }
})
