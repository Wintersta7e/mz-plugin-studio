// The code preview's own buttons: Hide in its header, and Show where the preview was. Each takes the
// focus the other had, so the keyboard goes back and forth on one spot.
import type { Page } from '@playwright/test'
import { animationsSettled, expect, layOutAt, newPlugin, test } from '../fixtures/app'

const LAYOUT = { width: 1280, height: 800 }

const button = (page: Page, name: 'Show' | 'Hide') =>
  page.locator(`main button[aria-label="${name} code preview"]`)

/**
The right edge of the editor, and how far the shown button is from the window's right edge
*/
async function edges(page: Page): Promise<{ editor: number; button: number }> {
  await animationsSettled(page)
  return page.getByTestId('plugin-view').evaluate((view) => {
    const list = view.querySelector('[role=tablist]')
    const toggle = view.querySelector('button[aria-label$=" code preview"]')
    return {
      editor: list?.parentElement?.parentElement?.getBoundingClientRect().right ?? 0,
      button: innerWidth - (toggle?.getBoundingClientRect().right ?? 0)
    }
  })
}

test('hide and show the code preview with the buttons', async ({ twin }) => {
  const { page } = twin
  await newPlugin(page)
  const cdp = await layOutAt(page, LAYOUT)
  const preview = page.getByTestId('code-preview')
  await expect(button(page, 'Hide')).toHaveAttribute('aria-expanded', 'true')
  await expect(button(page, 'Show')).toHaveCount(0)
  const open = await edges(page)

  await button(page, 'Hide').click()
  await expect(preview).toHaveCount(0)
  await expect(button(page, 'Show')).toHaveAttribute('aria-expanded', 'false')
  await expect(button(page, 'Show')).toBeFocused()
  const hidden = await edges(page)
  expect(hidden.editor, 'the editor takes the room').toBeGreaterThan(open.editor)
  expect(hidden.button, 'the button at the right edge').toBeGreaterThanOrEqual(0)
  expect(hidden.button, 'the button at the right edge').toBeLessThanOrEqual(20)

  await page.keyboard.press('Enter')
  await expect(preview).toBeVisible()
  await expect(button(page, 'Hide')).toBeFocused()
  expect(await edges(page), 'as before').toEqual(open)

  await page.keyboard.press('Control+b')
  await expect(button(page, 'Show')).toBeFocused()
  await page.keyboard.press('Control+b')
  await expect(button(page, 'Hide')).toBeFocused()
  await cdp.detach()
})
