// Settings and the licenses its About tab opens: every tab stays in reach in the smallest window,
// zoomed in too, and the licenses can be opened, searched, scrolled, copied and closed with the
// keyboard alone.
import type { Locator, Page } from '@playwright/test'
import { ZOOM_FACTORS } from '../../src/renderer/src/lib/zoom'
import { animationsSettled, expect, layOutAt, test } from '../fixtures/app'

// The smallest window the app allows
const SMALLEST = { width: 1000, height: 700 }
const TABS = ['Editor', 'Defaults', 'Data', 'MCP', 'About'] as const

const pane = (page: Page) => page.getByTestId('license-entries')

/**
How far the open dialog on top reaches past the window on any side, and which of its controls a click
at their middle does not reach once they are scrolled to
*/
async function outOfReach(page: Page): Promise<{ past: number; missed: string[] }> {
  await animationsSettled(page)
  return page
    .getByRole('dialog')
    .last()
    .evaluate((dialog) => {
      const { left, top, right, bottom } = dialog.getBoundingClientRect()
      const past = Math.max(0, -left, -top, right - innerWidth, bottom - innerHeight)
      const controls = [...dialog.querySelectorAll('button:enabled, input:enabled')]
      const missed = controls.filter((control) => {
        // Scrolls the panes inside the dialog, as the user can; the dialog itself does not move
        control.scrollIntoView({ block: 'nearest' })
        const box = control.getBoundingClientRect()
        return !control.contains(
          document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2)
        )
      })
      return { past, missed: missed.map((control) => control.ariaLabel ?? control.textContent) }
    })
}

const tab = (page: Page, name: string): Locator =>
  page.getByRole('dialog').locator('[role=tab]').filter({ hasText: name })

test('zoomed in, the settings and the licenses still fit the smallest window', async ({ twin }) => {
  const { page } = twin
  const inReach = { past: 0, missed: [] }
  let measured = 0
  // At a smaller level the page has more room, not less
  const levels = ZOOM_FACTORS.filter((zoom) => zoom >= 1)
  for (const zoom of levels) {
    // A zoomed window has that many fewer pixels to lay the page out in
    const width = Math.round(SMALLEST.width / zoom)
    const cdp = await layOutAt(page, { width, height: Math.round(SMALLEST.height / zoom) })
    await page.getByTestId('settings-open').click()
    for (const name of TABS) {
      // Not a click: Playwright's own would report a tab outside the window as a timeout
      await tab(page, name).focus()
      await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true')
      expect.soft(await outOfReach(page), `${name} at ${String(width)}`).toEqual(inReach)
      measured += 1
    }
    await page.getByTestId('about-licenses').click()
    await expect(pane(page).locator('section').first()).toBeVisible()
    expect.soft(await outOfReach(page), `licenses at ${String(width)}`).toEqual(inReach)
    measured += 1
    await page.keyboard.press('Escape')
    // Back with the settings, once the licenses have faded out
    await expect(page.getByTestId('about-licenses')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await cdp.detach()
  }
  process.stdout.write(`settings views measured ${String(measured)}\n`)
  expect(measured).toBe(levels.length * (TABS.length + 1))
})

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
