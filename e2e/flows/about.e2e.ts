// The About tab of the settings: the licenses it opens can be searched, scrolled, copied and closed
// with the keyboard alone.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures/app'

const pane = (page: Page) => page.getByTestId('license-entries')

const tab = (page: Page, name: string): Locator =>
  page.getByRole('dialog').locator('[role=tab]').filter({ hasText: name })

test('the licenses are opened, searched, scrolled, copied and closed with the keyboard', async ({
  twin
}) => {
  const { page } = twin
  await page.getByTestId('settings-open').focus()
  await page.keyboard.press('Enter')
  await expect(tab(page, 'Editor')).toBeFocused()
  await page.keyboard.press('End')
  await expect(tab(page, 'About')).toBeFocused()
  const opener = page.getByTestId('about-licenses')
  // The tab's content takes a Tab stop of its own before its button
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(opener).toBeFocused()

  const start = Date.now()
  await page.keyboard.press('Enter')
  await expect(pane(page).locator('section').last()).toBeAttached()
  const search = page.getByRole('searchbox')
  await expect(search).toBeFocused()
  const all = await pane(page).locator('section').count()
  process.stdout.write(
    `licenses: entries ${String(all)}, open in ${String(Date.now() - start)} ms\n`
  )
  expect(all).toBeGreaterThan(50)

  await page.keyboard.type('zustand')
  await expect(pane(page).locator('h3').first()).toHaveText('zustand')
  await expect(page.getByRole('dialog').last().getByRole('status')).toContainText(
    `of ${String(all)}`
  )
  await search.fill('')
  await expect(pane(page).locator('section')).toHaveCount(all)

  await page.keyboard.press('Tab')
  await expect(pane(page)).toBeFocused()
  await page.keyboard.press('End')
  const remaining = async (): Promise<number> =>
    pane(page).evaluate((element) =>
      Math.round(element.scrollHeight - element.clientHeight - element.scrollTop)
    )
  await expect.poll(remaining).toBeLessThanOrEqual(1)

  await page.keyboard.press('Control+a')
  const selected = await page.evaluate(() => String(globalThis.getSelection()))
  expect(selected).toContain('Permission is hereby granted, free of charge')

  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await expect(opener).toBeFocused()
})
