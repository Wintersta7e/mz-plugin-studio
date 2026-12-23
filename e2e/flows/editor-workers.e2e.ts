// The code preview and the compare view highlight code without a language worker; the JavaScript
// and TypeScript worker starts only once the Code tab opens, and then checks the code typed there.
// None of it leaves an error in the page.
import { existsSync } from 'node:fs'
import path from 'node:path'
import {
  assertDialogsDrained,
  expect,
  languageWorkers,
  loadFixtureProject,
  newPlugin,
  pluginsDirectory,
  previewShows,
  save,
  test,
  typeInCodeTab
} from '../fixtures/app'

test('TypeScript worker starts with the Code tab', async ({ twin }) => {
  const { app, page, pageErrors } = twin
  const project = await loadFixtureProject(app, page)
  await newPlugin(page)
  await previewShows(page, 'PLUGIN_NAME')
  const previewOnly = await languageWorkers(page, 'with the preview shown')
  expect(previewOnly.names, previewOnly.message).toEqual([])

  // The compare view needs a saved file to compare with
  await save(page)
  const saved = path.join(pluginsDirectory(project), 'NewPlugin.js')
  await expect.poll(() => existsSync(saved), 'the saved plugin file').toBe(true)
  const compare = page.locator('button[title="Compare generated output with saved file"]')
  await compare.click()
  const diff = page.getByTestId('code-preview').locator('.monaco-diff-editor')
  await expect(diff.locator('.view-line').first()).toBeVisible()
  const compared = await languageWorkers(page, 'with the compare view shown')
  expect(compared.names, compared.message).toEqual([])

  const editor = await typeInCodeTab(page, 'const x = {;')
  await expect(editor.locator('.squiggly-error').first()).toBeVisible()
  const coded = await languageWorkers(page, 'with the Code tab open')
  expect(coded.names, coded.message).toHaveLength(1)
  expect(pageErrors).toEqual([])
  await assertDialogsDrained(app)
})
