// The code preview's header at its narrowest, its default and its widest: the title and each error
// and warning count stay on one line, and every button stays inside the header.
import type { Locator, Page } from '@playwright/test'
import { animationsSettled, expect, layOutAt, newPlugin, test } from '../fixtures/app'

const PREVIEW_WIDTHS = [300, 500, 1200] as const

// Wide enough for the widest preview beside the editor, whatever screen the runner has
const LAYOUT = { width: 1920, height: 1080 }

// The divider moves this far per arrow key
const DIVIDER_STEP = 20

// Two parameters of one name are an error; a name that starts with a digit is two warnings for each
const SHARED_NAME = '2nd'

interface HeaderLayout {
  width: number
  wrapped: string[]
  outside: string[]
  overflow: number
  controls: string[]
}

async function addParameter(page: Page, position: number): Promise<void> {
  await page.getByTestId('param-add').click()
  const rows = page.locator('[role=list][aria-label="Parameters"] > [role=listitem]')
  await expect(rows).toHaveCount(position)
  // A new parameter's card opens expanded
  await rows.last().locator('input[id$="-name"]').fill(SHARED_NAME)
}

/**
Moves the divider with the arrow keys until it says the preview is `width` pixels wide
*/
async function resizePreview(page: Page, width: number): Promise<void> {
  const divider = page.locator('[role=slider][aria-valuetext^="Code preview "]')
  const text = (await divider.getAttribute('aria-valuetext')) ?? ''
  const steps = (width - Number(/\d+/.exec(text)?.[0])) / DIVIDER_STEP
  await divider.focus()
  // The preview sits right of the divider: moving left widens it
  for (let step = 0; step < Math.abs(steps); step++) {
    await page.keyboard.press(steps > 0 ? 'ArrowLeft' : 'ArrowRight')
  }
  await expect(divider).toHaveAttribute(
    'aria-valuetext',
    `Code preview ${String(width)} pixels wide`
  )
}

/**
Names the labels of the title block that take more than one line, whatever reaches past the
header's box, and the buttons that show
*/
async function readHeader(preview: Locator): Promise<HeaderLayout> {
  return preview.evaluate((root) => {
    const title = root.querySelector('h2')
    const header = [...root.children].find((child) => child.contains(title))
    if (!header || !title?.parentElement) throw new Error('the preview has no header')
    const labels = [title, ...title.parentElement.querySelectorAll('span')]
    const wrapped = labels
      .map((label) => ({
        text: label.textContent,
        lines:
          label.getBoundingClientRect().height /
          Number(getComputedStyle(label).lineHeight.replace('px', ''))
      }))
      .filter(({ lines }) => !(lines > 0 && lines <= 1.5))
      .map(({ text, lines }) => `${text}: ${lines.toFixed(2)} lines`)

    const frame = header.getBoundingClientRect()
    const outside = [...header.querySelectorAll('*')]
      .filter((element) => {
        const box = element.getBoundingClientRect()
        return (
          box.left < frame.left - 1 ||
          box.right > frame.right + 1 ||
          box.top < frame.top - 1 ||
          box.bottom > frame.bottom + 1
        )
      })
      .map((element) => `${element.tagName}: ${element.textContent}`)

    const controls = [...header.querySelectorAll('button')]
      .filter((button) => button.getBoundingClientRect().width > 0)
      .map((button) => button.textContent.trim() || button.title)
    return {
      width: root.getBoundingClientRect().width,
      wrapped,
      outside,
      overflow: header.scrollWidth - header.clientWidth,
      controls
    }
  })
}

test('the preview header keeps each label on one line at every width', async ({ twin }) => {
  const { page } = twin
  await newPlugin(page)
  await page.getByTestId('editor-tab-parameters').click()
  await addParameter(page, 1)
  await addParameter(page, 2)
  const preview = page.getByTestId('code-preview')
  await expect(preview.locator('h2 + button > span'), 'the counts the header shows').toHaveText([
    /^[1-9]\d* errors?$/,
    /^(?:[3-9]|[1-9]\d+) warnings$/,
    '▼'
  ])

  // The window itself may be smaller, so only the keyboard drives the page from here
  const cdp = await layOutAt(page, LAYOUT)

  const layouts: HeaderLayout[] = []
  for (const width of PREVIEW_WIDTHS) {
    await resizePreview(page, width)
    // A count that changed bounces: its box is larger meanwhile
    await animationsSettled(page)
    const layout = await readHeader(preview)
    expect(
      Math.abs(layout.width - width),
      `the preview at ${String(width)} px`
    ).toBeLessThanOrEqual(1)
    layouts.push(layout)
  }

  // The widest preview has room for every button
  const controls = layouts.at(-1)?.controls ?? []
  expect(controls.length, 'buttons in the header').toBeGreaterThan(1)
  expect(controls, 'a name for each button').not.toContain('')
  expect(controls, 'the button that hides the preview').toContain('Hide code preview')
  expect(layouts.map((layout, index) => ({ ...layout, width: PREVIEW_WIDTHS[index] }))).toEqual(
    PREVIEW_WIDTHS.map((width) => ({ width, wrapped: [], outside: [], overflow: 0, controls }))
  )
  process.stdout.write(`preview header: widths ${PREVIEW_WIDTHS.join(', ')}\n`)
  await cdp.detach()
})
