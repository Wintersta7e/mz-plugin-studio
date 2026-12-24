// A window too narrow for the editor, the code preview and both side panels: the editor keeps a
// width it can be used at, the preview shrinks first and then makes way, and it comes back at the
// width the user chose. The focus never stays in a preview that is gone.
import type { Page } from '@playwright/test'
import { ZOOM_FACTORS } from '../../src/renderer/src/lib/zoom'
import {
  animationsSettled,
  expect,
  layOutAt,
  loadFixtureProject,
  newPlugin,
  test
} from '../fixtures/app'

// The smallest window the app allows
const SMALLEST = { width: 1000, height: 700 }
const EDITOR_MIN = 320
const PREVIEW_MIN = 300
// The preview's width on a fresh install
const PREVIEW_DEFAULT = 500
const PREVIEW_MAX = 1200
const DIVIDER = 6
// The divider moves this far per arrow key
const DIVIDER_STEP = 20

const EDITOR_TABS = ['Metadata', 'Parameters', 'Commands', 'Structs', 'Code'] as const

const divider = (page: Page) => page.locator('main [role=slider]')
const chosenTab = (page: Page) => page.locator('main [role=tab][aria-selected=true]').first()

/**
Opens a new plugin in the fixture project, with the page laid out as the smallest window has it
*/
async function openNarrow(app: Parameters<typeof loadFixtureProject>[0], page: Page) {
  await loadFixtureProject(app, page, 'Fixture Game')
  await newPlugin(page)
  return layOutAt(page, SMALLEST)
}

interface Widths {
  row: number
  editor: number
  /**
  0 where the preview is not shown
  */
  preview: number
}

/**
The width the editor and the preview share, and what each has of it
*/
async function widths(page: Page): Promise<Widths> {
  await animationsSettled(page)
  return page.getByTestId('plugin-view').evaluate((view) => {
    const widthOf = (selector: string): number =>
      view.querySelector(selector)?.getBoundingClientRect().width ?? 0
    const list = view.querySelector('[role=tablist]')
    return {
      row: view.getBoundingClientRect().width,
      // Around the tabs' own box: the editor's frame with its border
      editor: list?.parentElement?.parentElement?.getBoundingClientRect().width ?? 0,
      preview: widthOf('[data-testid=code-preview]')
    }
  })
}

/**
Clicks each editor tab where the user sees it, after scrolling the list of tabs as the mouse wheel
does, and names those that did not show their content inside the editor
*/
async function unreachableTabs(page: Page): Promise<string[]> {
  const list = page.locator('main [role=tablist]').first()
  const failed: string[] = []
  for (const name of EDITOR_TABS) {
    const tab = list.locator('[role=tab]').filter({ hasText: name })
    const box = await list.boundingBox()
    if (box === null) return [...EDITOR_TABS]
    await page.mouse.move(box.x + Math.min(box.width, 40) / 2, box.y + 12)
    await page.mouse.wheel(name === 'Metadata' ? -2000 : 2000, 0)
    await animationsSettled(page)
    // Playwright's own click would scroll even a list the user cannot scroll
    const target = await tab.evaluate((element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect()
      const parent = element.parentElement?.getBoundingClientRect()
      const x = (Math.max(left, parent?.left ?? 0) + Math.min(right, parent?.right ?? 0)) / 2
      const y = (top + bottom) / 2
      return element.contains(document.elementFromPoint(x, y)) ? { x, y } : undefined
    })
    if (target === undefined) {
      failed.push(name)
      continue
    }
    await page.mouse.click(target.x, target.y)
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    await animationsSettled(page)
    const isContentShown = await page
      .locator('main [role=tabpanel]')
      .first()
      .evaluate((panel) => {
        const { left, right, top, bottom } = panel.getBoundingClientRect()
        return (
          right <= innerWidth &&
          panel.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
        )
      })
    if (!isContentShown) failed.push(`${name}: its content`)
  }
  return failed
}

/**
Opens or closes the side panel `name` with its button in the sidebar
*/
async function toggle(page: Page, name: 'plugin-browser' | 'project-data'): Promise<void> {
  const panel = page.getByTestId(`${name}-panel`)
  const count = await panel.count()
  await page.getByTestId(`${name}-toggle`).click()
  await expect(panel).toHaveCount(1 - count)
}

test('in the smallest window the editor stays usable and the preview comes back', async ({
  twin
}) => {
  const { app, page } = twin
  const cdp = await openNarrow(app, page)
  // A step under the default, so that its return shows the user's choice
  await divider(page).focus()
  await page.keyboard.press('ArrowRight')
  const alone = await widths(page)
  expect.soft(alone.preview, 'no side panel').toBe(PREVIEW_DEFAULT - DIVIDER_STEP)
  expect.soft(await unreachableTabs(page), 'no side panel').toEqual([])

  await toggle(page, 'plugin-browser')
  const one = await widths(page)
  expect.soft(one.editor, 'the editor beside one panel').toBeGreaterThanOrEqual(EDITOR_MIN)
  expect.soft(one.preview, 'the preview beside one panel').toBeGreaterThanOrEqual(PREVIEW_MIN)
  expect.soft(await unreachableTabs(page), 'one side panel').toEqual([])

  await toggle(page, 'project-data')
  const both = await widths(page)
  expect.soft(both.editor, 'the editor beside both panels').toBeGreaterThanOrEqual(EDITOR_MIN)
  expect.soft(both.preview, 'the preview beside both panels').toBe(0)
  expect.soft(await unreachableTabs(page), 'both side panels').toEqual([])

  await toggle(page, 'project-data')
  expect.soft(await widths(page), 'one panel closed').toEqual(one)
  await toggle(page, 'plugin-browser')
  expect.soft(await widths(page), 'both panels closed').toEqual(alone)
  await cdp.detach()
})

/**
Drags the divider by `distance` pixels to the right
*/
async function drag(page: Page, distance: number): Promise<void> {
  const { x, y } = await divider(page).evaluate((element) => {
    const box = element.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + distance, y)
  await page.mouse.up()
}

/**
Waits until the divider says the preview is `width` pixels wide, and checks that it is
*/
async function previewIs(page: Page, width: number): Promise<void> {
  await expect(divider(page)).toHaveAttribute(
    'aria-valuetext',
    `Code preview ${String(width)} pixels wide`
  )
  await expect(divider(page)).toHaveAttribute('aria-valuenow', String(PREVIEW_MAX - width))
  const { preview } = await widths(page)
  expect(preview).toBe(width)
}

test('the divider starts from the width a squeezed preview has', async ({ twin }) => {
  const { app, page } = twin
  const cdp = await openNarrow(app, page)
  await toggle(page, 'plugin-browser')
  const { preview: squeezed } = await widths(page)
  expect(squeezed).toBeLessThan(PREVIEW_DEFAULT)
  await previewIs(page, squeezed)

  // No room to grow into: asking for more keeps the chosen width, which the closed panel shows
  await divider(page).focus()
  await page.keyboard.press('ArrowLeft')
  await previewIs(page, squeezed)
  await drag(page, -60)
  await previewIs(page, squeezed)
  await toggle(page, 'plugin-browser')
  await previewIs(page, PREVIEW_DEFAULT)
  await toggle(page, 'plugin-browser')
  await previewIs(page, squeezed)

  // Room to shrink into: the first key and the first pixel of a drag already count
  await divider(page).focus()
  await page.keyboard.press('ArrowRight')
  await previewIs(page, squeezed - DIVIDER_STEP)
  await drag(page, -10)
  await previewIs(page, squeezed - DIVIDER_STEP + 10)
  await cdp.detach()
})

test('a preview that makes way hands the focus to the editor', async ({ twin }) => {
  const { app, page } = twin
  const cdp = await openNarrow(app, page)
  await toggle(page, 'project-data')

  for (const inside of [page.getByTestId('export-plugin'), divider(page)]) {
    await inside.focus()
    await expect(inside).toBeFocused()
    await page.keyboard.press('Control+Shift+e')
    await expect(inside).toBeHidden()
    await expect(chosenTab(page)).toBeFocused()
    await page.keyboard.press('Control+Shift+e')
    // Coming back, it leaves the focus where it is
    await expect(inside).toBeVisible()
    await expect(chosenTab(page)).toBeFocused()
  }
  await cdp.detach()
})

test('without room nothing offers the preview, and Ctrl+B says so and changes nothing', async ({
  twin
}) => {
  const { app, page } = twin
  const cdp = await openNarrow(app, page)
  const preview = page.getByTestId('code-preview')
  const show = page.locator('main button[aria-label="Show code preview"]')
  const toasts = page.getByTestId('toast-viewport').locator(':scope > *')
  await animationsSettled(page)
  const before = await toasts.count()

  await toggle(page, 'plugin-browser')
  await toggle(page, 'project-data')
  await expect(preview).toBeHidden()
  await page.keyboard.press('Control+b')
  await expect(toasts).toHaveCount(before + 1)
  await expect(toasts.last()).toContainText('no room for the code preview')
  await toggle(page, 'project-data')
  await expect(preview, 'still the choice to show it').toBeVisible()

  await page.keyboard.press('Control+b')
  await expect(show).toBeVisible()
  await show.focus()
  await page.keyboard.press('Control+Shift+e')
  await page.getByTestId('plugin-browser-panel').waitFor({ state: 'detached' })
  await toggle(page, 'project-data')
  await expect(show, 'room beside one panel').toBeVisible()
  await show.focus()
  await page.keyboard.press('Control+Shift+e')
  await expect(show).toBeHidden()
  await expect(chosenTab(page)).toBeFocused()
  await page.keyboard.press('Control+b')
  await toggle(page, 'project-data')
  await expect(show, 'still the choice to hide it').toBeVisible()
  await expect(preview).toHaveCount(0)
  await cdp.detach()
})

interface Layout {
  line: string
  isWrong: boolean
}

/**
Lays the page out `width` pixels wide and judges how the editor and the preview share their row
*/
async function layoutAt(page: Page, width: number, height: number): Promise<Layout> {
  const cdp = await layOutAt(page, { width, height })
  const { row, editor, preview } = await widths(page)
  await cdp.detach()
  const hasEditorRoom = editor >= Math.min(row, EDITOR_MIN)
  // Shown wherever its least width fits, and nowhere else
  const isPreviewRight =
    row >= EDITOR_MIN + DIVIDER + PREVIEW_MIN ? preview >= PREVIEW_MIN : preview === 0
  return {
    line: `window ${String(width)}: editor ${String(editor)}, preview ${String(preview)} of ${String(row)}`,
    isWrong: !hasEditorRoom || !isPreviewRight || editor + preview > row
  }
}

test('at every zoom level the editor gets its width before the preview does', async ({ twin }) => {
  const { app, page } = twin
  const cdp = await openNarrow(app, page)
  const { row } = await widths(page)
  await cdp.detach()
  // A zoomed window has that many fewer pixels to lay the page out in; the last two widths are the
  // least that has room for the preview, and one pixel less
  const least = SMALLEST.width - row + EDITOR_MIN + DIVIDER + PREVIEW_MIN
  const pageWidths = [
    ...ZOOM_FACTORS.map((zoom) => Math.round(SMALLEST.width / zoom)),
    least,
    least - 1
  ]
  const layouts: Layout[] = []
  const measure = async (): Promise<void> => {
    for (const width of pageWidths) layouts.push(await layoutAt(page, width, SMALLEST.height))
  }
  await measure()
  await toggle(page, 'plugin-browser')
  await measure()
  await toggle(page, 'project-data')
  await measure()

  process.stdout.write(`${layouts.map(({ line }) => line).join('\n')}\n`)
  expect(layouts).toHaveLength(3 * pageWidths.length)
  expect(layouts.filter(({ isWrong }) => isWrong)).toEqual([])
})
