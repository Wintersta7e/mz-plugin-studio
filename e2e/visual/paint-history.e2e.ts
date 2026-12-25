// A picture shows the page as it is, with nothing left of what was painted before. Compared on the
// pixels right of the preview's line numbers, which only the colour fringe of a number reaches.
import type { Page } from '@playwright/test'
import {
  expect,
  type LaunchedApp,
  loadFixtureProject,
  newPlugin,
  previewShows,
  settle,
  test
} from '../fixtures/app'
import { differingPixels } from './pictures'

const PREVIEW = '[data-testid="code-preview"]'
const EDITOR = `${PREVIEW} .monaco-editor`
const NUMBERS = `${EDITOR} .line-numbers`
// Come after the text, and replace the rows they are in
const FOLD_ARROWS = `${EDITOR} .codicon-folding-expanded`
// The number whose fringe leaves the box, and one removed before it: Chromium paints a change into
// an earlier picture of the same tile, and has one only from the second small change on
const FRINGED = '4'
const EARLIER = '9'
// Pixels right of the numbers' box that are compared
const STRIP_WIDTH = 2

/**
Resolves after the page has painted every change made before the call
*/
async function painted(page: Page): Promise<void> {
  await page.evaluate(
    async () =>
      new Promise<void>((resolve) => {
        globalThis.requestAnimationFrame(() => {
          globalThis.requestAnimationFrame(() => {
            resolve()
          })
        })
      })
  )
}

/**
Paints the whole code preview again, by hiding and showing it
*/
async function repaint(page: Page): Promise<void> {
  for (const visibility of ['hidden', '']) {
    await page.locator(PREVIEW).evaluate((element, value) => {
      if (element instanceof HTMLElement) element.style.visibility = value
    }, visibility)
    await painted(page)
  }
}

/**
Takes the strip right of the line numbers' box, from the first number to the last. The numbers are
found and measured in one step: the editor may replace a row between two, and a replaced number
measures 0, which stretches the strip over the window's header and its moving background.
*/
async function stripOf({ page }: LaunchedApp): Promise<() => Promise<Buffer>> {
  const { boxes, editorTop } = await page.locator(EDITOR).evaluate((editor, numbers) => {
    const measured = [...editor.querySelectorAll(numbers)].map((element) => {
      const { right, top, bottom } = element.getBoundingClientRect()
      return { right, top, bottom }
    })
    return { boxes: measured, editorTop: editor.getBoundingClientRect().top }
  }, NUMBERS)
  expect(boxes.length).toBeGreaterThan(0)
  const top = Math.min(...boxes.map((box) => box.top))
  expect(top, 'the strip starts inside the editor').toBeGreaterThanOrEqual(editorTop)
  const clip = {
    x: Math.max(...boxes.map((box) => box.right)),
    y: top,
    width: STRIP_WIDTH,
    height: Math.max(...boxes.map((box) => box.bottom)) - top
  }
  return async () => page.screenshot({ clip })
}

test('a picture shows nothing of what was painted before', async ({ twin }) => {
  const { app, page } = twin
  await loadFixtureProject(app, page, 'Fixture Game')
  await newPlugin(page)
  await previewShows(page, 'PLUGIN_NAME')
  await page.locator(FOLD_ARROWS).first().waitFor({ state: 'attached' })
  await settle(page)
  const strip = await stripOf(twin)

  await repaint(page)
  const numbered = await strip()
  for (const number of [EARLIER, FRINGED]) {
    await page
      .locator(NUMBERS)
      .filter({ hasText: new RegExp(`^${number}$`) })
      .evaluate((element) => {
        element.remove()
      })
    await painted(page)
  }
  const cleared = await strip()
  await repaint(page)
  const fresh = await strip()

  const { count: fringe } = await differingPixels(app, numbered, fresh)
  const { count: stale } = await differingPixels(app, cleared, fresh)
  process.stdout.write(`visual: fringe pixels ${String(fringe)}, left behind ${String(stale)}\n`)
  // Without a fringe outside the box nothing could be left behind
  expect(fringe).toBeGreaterThan(0)
  expect(stale).toBe(0)
  expect(twin.pageErrors).toEqual([])
})
