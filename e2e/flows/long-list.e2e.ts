// A plugin with a thousand parameters: the list mounts only the rows in its view and a few around
// them, yet still reads as one list of a thousand, scrolls to its end, moves and drops rows, and
// keeps the row being edited when it scrolls out of view.
import { mkdtempSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { LIST_OVERSCAN, PINNED_ROWS_MAX } from '../../src/renderer/src/lib/list-window'
import {
  assertDialogsDrained,
  expect,
  newPlugin,
  queueDialog,
  runRoot,
  test
} from '../fixtures/app'

const TOTAL = 1000
// The import menu shows once the plugin has a parameter, so the flow adds one before the import;
// its header shows its display name
const ADDED = 'New Parameter'

// The parameter at position n (from 2) is named `param<n>`
const nameAt = (position: number): string => `param${String(position)}`

// The position a row's label names: the added parameter is the first
const positionOf = (label: string): number =>
  label === ADDED ? 1 : Number(label.replace('param', ''))

function writeParamFile(): string {
  const parameters = Array.from({ length: TOTAL - 1 }, (_, index) => ({
    name: nameAt(index + 2),
    text: '',
    desc: '',
    type: 'string',
    default: ''
  }))
  const directory = mkdtempSync(path.join(runRoot(), 'long-list-'))
  const file = path.join(directory, 'long.mzparams')
  writeFileSync(
    file,
    JSON.stringify({ version: 1, source: 'Synthetic', exportedAt: '', parameters }, undefined, 2)
  )
  return file
}

const parameterList = (page: Page): Locator => page.locator('[role=list][aria-label="Parameters"]')

// A row's header button, which carries the parameter's label
const headerOf = (page: Page, label: string): Locator =>
  page.locator(`button[aria-expanded][aria-label="${label}"]`)

const rows = (page: Page): Locator => parameterList(page).locator(':scope > [role=listitem]')

const rowAt = (page: Page, position: number): Locator =>
  parameterList(page).locator(`:scope > [aria-posinset="${String(position)}"]`)

// The mounted rows' header labels, in list order
async function mountedLabels(page: Page): Promise<string[]> {
  return parameterList(page).evaluate((list) =>
    [...list.querySelectorAll(':scope > [role=listitem]')].map(
      (row) => row.querySelector('button[aria-expanded]')?.getAttribute('aria-label') ?? ''
    )
  )
}

// The list's scrolling viewport: its height, its scroll position and its rows' smallest height
async function viewportOf(
  page: Page
): Promise<{ height: number; scrollTop: number; smallestRow: number }> {
  return parameterList(page).evaluate((list) => {
    const viewport = list.closest('[data-radix-scroll-area-viewport]')
    if (viewport === null) throw new Error('the parameter list scrolls in no viewport')
    const heights = [...list.querySelectorAll(':scope > [role=listitem]')].map(
      (row) => row.getBoundingClientRect().height
    )
    return {
      height: viewport.clientHeight,
      scrollTop: viewport.scrollTop,
      smallestRow: Math.min(...heights)
    }
  })
}

async function scrollListTo(page: Page, where: 'top' | 'bottom'): Promise<void> {
  await parameterList(page).evaluate((list, edge) => {
    const viewport = list.closest('[data-radix-scroll-area-viewport]')
    if (viewport === null) throw new Error('the parameter list scrolls in no viewport')
    viewport.scrollTop = edge === 'top' ? 0 : viewport.scrollHeight
  }, where)
}

async function importLongList(page: Page): Promise<void> {
  await page.getByTestId('editor-tab-parameters').click()
  await page.getByTestId('param-add').click()
  await page.getByTestId('param-menu').click()
  await page.getByTestId('param-import-file').click()
  // The first imported row shows whether the list mounts all its rows or only some
  await expect(headerOf(page, nameAt(2))).toBeVisible()
}

test('virtualized parameter list', async ({ twin }) => {
  const { app, page } = twin
  const file = writeParamFile()
  await newPlugin(page)
  await queueDialog(app, 'showOpenDialog', { canceled: false, filePaths: [file] })
  await importLongList(page)

  // Only the rows in view, the overscan on each side and the pinned rows are mounted
  const mounted = await rows(page).count()
  const view = await viewportOf(page)
  const bound = Math.ceil(view.height / view.smallestRow) + 2 * LIST_OVERSCAN + PINNED_ROWS_MAX + 1
  expect(mounted, `rows mounted of ${String(TOTAL)}`).toBeLessThan(TOTAL)
  expect(
    mounted,
    `rows mounted for a ${String(view.height)} px view of rows from ${String(view.smallestRow)} px`
  ).toBeLessThanOrEqual(bound)
  // Every mounted row tells its place in the whole list
  const labels = await mountedLabels(page)
  for (const [index, label] of labels.entries()) {
    const row = rows(page).nth(index)
    await expect(row).toHaveAttribute('aria-setsize', String(TOTAL))
    const position = positionOf(label)
    await expect(row, `row labelled ${label}`).toHaveAttribute('aria-posinset', String(position))
  }

  // Alt+ArrowDown on the window's last row moves it out of the window and keeps its focus
  const last = labels.at(-1) ?? ''
  const lastPosition = Number(last.replace('param', ''))
  const grip = page.locator(`button[aria-label="Move ${last}"]`)
  await grip.focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(grip, `move control of ${last}`).toBeFocused()
  await expect(rowAt(page, lastPosition + 1)).toContainText(last)
  await expect(rowAt(page, lastPosition + 1)).toBeInViewport()

  // End from a row's header button scrolls the list to its last parameter; the moved row is
  // mounted wherever the move scrolled the list
  const header = headerOf(page, last)
  await header.focus()
  await page.keyboard.press('End')
  const end = rowAt(page, TOTAL)
  await expect(end, `row ${String(TOTAL)} after End`).toBeInViewport()
  await expect(end).toContainText(nameAt(TOTAL))

  // A row dropped onto the next one takes its place
  const dragged = nameAt(TOTAL - 1)
  await rowAt(page, TOTAL - 1)
    .locator('[draggable=true]')
    .dragTo(rowAt(page, TOTAL).locator('[draggable=true]'))
  await expect(rowAt(page, TOTAL - 1), 'row before the last after the drop').toContainText(
    nameAt(TOTAL)
  )
  await expect(rowAt(page, TOTAL), 'last row after the drop').toContainText(dragged)

  // An expanded row being edited keeps its text and focus while the list scrolls past it
  await scrollListTo(page, 'top')
  const edited = nameAt(5)
  await headerOf(page, edited).click()
  // The card that was open closes with an animation, so the field is read from the edited row
  // The row's Internal Name field
  const name = rowAt(page, 5).locator('input[id$="-name"]')
  await name.fill(`${edited}x`)
  await scrollListTo(page, 'bottom')
  await expect(rowAt(page, TOTAL), 'last row once scrolled down').toBeInViewport()
  const scrolled = await viewportOf(page)
  expect(scrolled.scrollTop, 'scroll position once scrolled down').toBeGreaterThan(0)
  await expect(rowAt(page, 5), 'the edited row once scrolled out of view').not.toBeInViewport()
  await expect(name).toHaveValue(`${edited}x`)
  await expect(name).toBeFocused()
  await assertDialogsDrained(app)
})
