// Closing the packaged app while a plugin is unsaved: main asks once, with Cancel as the default,
// whichever way the window is closed, and the app quits cleanly only when the user discards or has
// every plugin saved first.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { compileCheck } from '../../src/main/services/syntax-check'
import type { PersistedKey } from '../../src/renderer/src/stores/persist'
import {
  assertDialogsDrained,
  dialogCalls,
  expect,
  field,
  flushSavedState,
  loadFixtureProject,
  newPlugin,
  openFromBrowser,
  pluginsDirectory,
  queueDialog,
  savedTabs,
  settle,
  tabNames,
  test
} from '../fixtures/app'

const PLUGIN_KEY: PersistedKey = 'mz-plugin-studio-plugin'

interface PersistedTabs {
  activePluginId: unknown
  // The ids of the tabs saved as unsaved
  dirty: string[]
}

/**
The open tabs as the app saved them for its next start: the tab list and active tab from the
plugin store's own key, each tab's unsaved mark from the key that tab is saved under
*/
async function persistedTabs(page: Page): Promise<PersistedTabs> {
  await flushSavedState(page)
  const { state, tabs } = await savedTabs(page, PLUGIN_KEY)
  const dirty = [...tabs].filter(([, tab]) => field(tab, 'dirty') === true).map(([id]) => id)
  return { activePluginId: field(state, 'activePluginId'), dirty }
}

/**
Opens a new plugin and leaves it with an unsaved description
*/
async function newUnsavedPlugin(page: Page): Promise<void> {
  await newPlugin(page)
  await page.getByTestId('editor-tab-meta').click()
  await page.getByTestId('meta-description').fill('Not saved yet')
}

/**
The options of the close prompts main showed so far, as it was asked
*/
async function closePrompts(app: ElectronApplication): Promise<unknown[]> {
  const calls = await dialogCalls(app)
  return calls.filter(({ method }) => method === 'showMessageBoxSync').map(({ options }) => options)
}

/**
How many close prompts main showed so far
*/
async function promptCount(app: ElectronApplication): Promise<number> {
  const prompts = await closePrompts(app)
  return prompts.length
}

async function closeFromMain(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.close()
  })
}

test('asks once from the title-bar close with only a background tab unsaved', async ({ twin }) => {
  const { app, page } = twin
  await loadFixtureProject(app, page)
  await newUnsavedPlugin(page)
  await openFromBrowser(page, 'Fixture_Bom.js')

  await expect
    .poll(async () => {
      const { activePluginId, dirty } = await persistedTabs(page)
      return dirty.length === 1 && dirty[0] !== activePluginId
    })
    .toBe(true)
  const tabs = await tabNames(page)

  await queueDialog(app, 'showMessageBoxSync', 'cancel')
  await page.getByTestId('title-bar-close').click()
  await expect.poll(async () => promptCount(app)).toBe(1)
  const [prompt] = await closePrompts(app)
  expect(field(prompt, 'defaultId')).toBe(field(prompt, 'cancelId'))
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  expect(await tabNames(page)).toEqual(tabs)
  // The project's folder, then the one prompt
  const calls = await dialogCalls(app)
  expect(calls.map(({ method }) => method)).toEqual(['showOpenDialog', 'showMessageBoxSync'])
  await assertDialogsDrained(app)
})

test('asks once when the window is closed from main and exits on discard', async ({ twin }) => {
  const { app, page } = twin
  await newUnsavedPlugin(page)

  await queueDialog(app, 'showMessageBoxSync', 'cancel')
  await closeFromMain(app)
  await expect.poll(async () => promptCount(app)).toBe(1)
  const [prompt] = await closePrompts(app)
  expect(field(prompt, 'defaultId')).toBe(field(prompt, 'cancelId'))
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  await assertDialogsDrained(app)

  // Close without saving: the last of the three buttons
  await queueDialog(app, 'showMessageBoxSync', 2)
  const child = app.process()
  const closed = app.waitForEvent('close')
  await closeFromMain(app)
  await closed
  await expect.poll(() => child.exitCode).toBe(0)
})

test('save all and close writes the file and closes the window', async ({ twin }) => {
  const { app, page } = twin
  const project = await loadFixtureProject(app, page)
  await newUnsavedPlugin(page)
  await page.getByTestId('meta-name').fill('Synthetic_SavedAtClose')
  await settle(page)
  const file = path.join(pluginsDirectory(project), 'Synthetic_SavedAtClose.js')
  expect(existsSync(file)).toBe(false)

  await queueDialog(app, 'showMessageBoxSync', 1)
  const child = app.process()
  const closed = app.waitForEvent('close')
  await closeFromMain(app)
  await closed
  await expect.poll(() => child.exitCode).toBe(0)

  const code = readFileSync(file, 'utf8')
  expect(code).toContain('@plugindesc Not saved yet')
  expect(compileCheck(code, file)).toBeNull()
})
