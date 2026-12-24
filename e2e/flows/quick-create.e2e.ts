// A new plugin made from a code template, from the welcome screen: the dialog opens without a
// plugin, and Insert leaves one unsaved plugin that holds the code, with its name ready to type.
import { expect, previewShows, tabNames, test } from '../fixtures/app'

test('a plugin made from a template from the welcome screen', async ({ twin }) => {
  const { page } = twin
  const card = page.getByTestId('welcome-new-from-template')
  await card.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(card).toBeFocused()

  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('input').first()).toBeFocused()
  await page.keyboard.type('Sound Effect Player')
  await dialog.getByTestId('template-card').first().click()
  await dialog.locator('input#filename').fill('Cursor9')
  await page.keyboard.press('Control+Enter')
  await expect(dialog).toBeHidden()

  await expect(page.getByTestId('meta-name')).toBeFocused()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('FromTemplate')
  await previewShows(page, 'FromTemplate', 'Cursor9')
  expect(await tabNames(page)).toStrictEqual(['FromTemplate (unsaved changes)'])
})
