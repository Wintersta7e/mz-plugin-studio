// The title bar with its menu row in the smallest window, at every zoom level and with a game whose
// title does not fit: the menus and the window buttons stay in reach, and enough of the bar is left
// to drag the window by.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { ZOOM_FACTORS } from '../../src/renderer/src/lib/zoom'
import {
  animationsSettled,
  expect,
  fixtureProjectFor,
  isRecord,
  layOutAt,
  newPlugin,
  openProject,
  test,
  typeInCodeTab
} from '../fixtures/app'

// The smallest window the app allows
const SMALLEST = { width: 1000, height: 700 }
// Room for a hand on the mouse to find
const DRAG_MIN = 200
const MENUS = ['File', 'Edit', 'View', 'Navigation', 'Help'] as const
const WINDOW_BUTTONS = 3

const menuTrigger = (page: Page, name: string) =>
  page.locator('[role=menubar] [role=menuitem]').filter({ hasText: name })
const bar = (page: Page) => page.locator('.titlebar-drag-region')

/**
Opens the fixture project under a game title much longer than the title bar
*/
async function openLongTitled(
  app: Parameters<typeof fixtureProjectFor>[0],
  page: Page
): Promise<void> {
  const project = await fixtureProjectFor(app, 'Fixture Game')
  const file = path.join(project, 'data', 'System.json')
  const system: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (!isRecord(system)) throw new TypeError('the fixture project has no game data')
  writeFileSync(
    file,
    JSON.stringify({ ...system, gameTitle: 'A Very Long Game Title '.repeat(20) })
  )
  await openProject(app, page, project, { expectLoaded: false })
  await expect(page.getByTestId('project-data-toggle')).toBeVisible()
}

interface Bar {
  /**
  The controls a click reaches at their middle, left to right
  */
  reached: string[]
  /**
  How many pixels of the bar's width move the window
  */
  draggable: number
  isOneLine: boolean
}

/**
What the user can do with the title bar: which of its controls a click reaches, and how much of it
the window can be dragged by
*/
async function measureBar(page: Page): Promise<Bar> {
  return bar(page).evaluate((element) => {
    const box = element.getBoundingClientRect()
    const controls = [...element.querySelectorAll('button')]
    const reached = controls.filter((control) => {
      const { left, right, top, bottom } = control.getBoundingClientRect()
      return control.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
    })
    const [region, ...regions] = [element, ...element.querySelectorAll('.titlebar-no-drag')].map(
      (part) => ({ part, value: getComputedStyle(part).getPropertyValue('-webkit-app-region') })
    )
    const taken = regions
      .filter(({ value }) => value === 'no-drag')
      .reduce((sum, { part }) => sum + part.getBoundingClientRect().width, 0)
    return {
      reached: reached.map((control) => control.ariaLabel ?? control.textContent),
      draggable: region?.value === 'drag' ? Math.floor(box.width - taken) : 0,
      isOneLine: box.height === 40 && element.scrollWidth <= element.clientWidth
    }
  })
}

test('at every zoom level the title bar keeps its menus, its buttons and room to drag', async ({
  twin
}) => {
  const { app, page } = twin
  await openLongTitled(app, page)
  await newPlugin(page)

  const bars: (Bar & { width: number })[] = []
  for (const zoom of ZOOM_FACTORS) {
    // A zoomed window has that many fewer pixels to lay the page out in
    const width = Math.round(SMALLEST.width / zoom)
    const cdp = await layOutAt(page, { width, height: Math.round(SMALLEST.height / zoom) })
    bars.push({ width, ...(await measureBar(page)) })
    await cdp.detach()
  }
  for (const { width, reached, draggable } of bars) {
    process.stdout.write(
      `title bar ${String(width)}: controls ${String(reached.length)}, draggable ${String(draggable)}\n`
    )
  }

  expect(bars).toHaveLength(ZOOM_FACTORS.length)
  for (const { width, reached, draggable, isOneLine } of bars) {
    expect.soft(reached.slice(0, -WINDOW_BUTTONS), `menus at ${String(width)}`).toEqual([...MENUS])
    expect
      .soft(reached.slice(-WINDOW_BUTTONS), `buttons at ${String(width)}`)
      .toEqual([
        'Minimize window',
        expect.stringMatching(/^(?:Maximize|Restore) window$/),
        'Close window'
      ])
    expect.soft(draggable, `room to drag at ${String(width)}`).toBeGreaterThanOrEqual(DRAG_MIN)
    expect.soft(isOneLine, `one line at ${String(width)}`).toBe(true)
  }
})

test('every menu opens inside the smallest window zoomed in all the way', async ({ twin }) => {
  const { page } = twin
  const zoom = Math.max(...ZOOM_FACTORS)
  const size = {
    width: Math.round(SMALLEST.width / zoom),
    height: Math.round(SMALLEST.height / zoom)
  }
  const cdp = await layOutAt(page, size)

  for (const name of MENUS) {
    await menuTrigger(page, name).click()
    const menu = page.locator('[role=menu]')
    await expect(menu).toHaveAccessibleName(name)
    await animationsSettled(page)
    const { left, top, right, bottom, isCut } = await menu.evaluate((element) => {
      const box = element.getBoundingClientRect()
      return {
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        isCut: element.scrollHeight > element.clientHeight
      }
    })
    expect.soft(left, name).toBeGreaterThanOrEqual(0)
    expect.soft(right, name).toBeLessThanOrEqual(size.width)
    expect.soft(bottom, name).toBeLessThanOrEqual(size.height)
    expect.soft(isCut, name).toBe(false)
    // Below the bar, and the bar takes clicks meanwhile, so one beside the menu closes it
    expect.soft(top, name).toBeGreaterThanOrEqual(40)
    await expect.soft(bar(page)).toHaveCSS('-webkit-app-region', 'no-drag')
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect.soft(bar(page)).toHaveCSS('-webkit-app-region', 'drag')
  }
  await cdp.detach()
})

test('F10 leads from the code editor to a menu item that runs its command', async ({ twin }) => {
  const { page } = twin
  await newPlugin(page)
  const editor = await typeInCodeTab(page, '// typed')
  await expect(editor.locator(':focus')).toHaveCount(1)

  await page.keyboard.press('F10')
  await expect(menuTrigger(page, 'File')).toBeFocused()
  // The focus follows a moment after the key, so each step waits for it as a hand would
  for (const name of ['Edit', 'View', 'Navigation']) {
    await page.keyboard.press('ArrowRight')
    await expect(menuTrigger(page, name)).toBeFocused()
  }
  await page.keyboard.press('Enter')
  const first = page.locator('[role=menu] [role=menuitem]').first()
  await expect(first).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(page.getByTestId('editor-tab-meta')).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('[role=menu]')).toHaveCount(0)
  await expect(menuTrigger(page, 'Navigation')).toBeFocused()
})

test('a dialog gives the focus back to the menu or the button that opened it', async ({ twin }) => {
  const { page } = twin
  const dialog = page.getByRole('dialog')
  const settings = page.getByTestId('settings-open')

  await menuTrigger(page, 'Help').click()
  await page.locator('[role=menu] [role=menuitem]').first().click()
  await expect(dialog.locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(menuTrigger(page, 'Help')).toBeFocused()

  await settings.click()
  await expect(dialog.locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(settings).toBeFocused()
})
