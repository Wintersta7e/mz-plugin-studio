// The template dialog, wherever the app mounts it: every control can be reached with the mouse and
// with the keyboard, and reaching one never scrolls a pane that has no scrollbar to scroll it back.
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { jsxElements } from '../../tests/helpers/jsx-elements'
import { animationsSettled, expect, newPlugin, test } from '../fixtures/app'

// Small enough for the category list to outgrow the dialog, and the same on every runner's screen
const LAYOUT = { width: 1400, height: 900 }

// One opener per place the app mounts the dialog, from the start view; a new mount needs its own
const INSERTER_MOUNTS: readonly { name: string; open: (page: Page) => Promise<void> }[] = [
  {
    name: 'Code tab',
    open: async (page) => {
      await newPlugin(page)
      await page.getByTestId('editor-tab-code').click()
      await page.getByTestId('template-inserter-open').click()
    }
  }
]

interface Reach {
  focused: number
  refused: string[]
  shifted: string[]
  hidden: string[]
}

/**
Focuses every control of the dialog in document order, then scrolls each button of its sidebar
into view, and names the controls that took no focus, the panes without a scrollbar that scrolled,
and the sidebar buttons still out of view
*/
async function reachControls(dialog: Locator): Promise<Reach> {
  const category = dialog.getByTestId(/^template-category-/).first()
  const sidebar = category.locator('xpath=../..')
  return dialog.evaluate(
    (root, side) => {
      if (!(side instanceof HTMLElement)) throw new TypeError('the dialog has no sidebar')
      const controls = [
        ...root.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        )
      ].filter((control) => !control.matches(':disabled, [tabindex="-1"]'))
      const labels = new Map<Element, string>(
        controls.map((control) => [
          control,
          control.ariaLabel ?? (control.textContent.trim() || control.tagName)
        ])
      )
      const shifted = new Set<string>()
      const noteShifts = (from: Element): void => {
        for (const pane of document.querySelectorAll('*')) {
          if (!pane.contains(from) || (pane.scrollTop === 0 && pane.scrollLeft === 0)) continue
          const { overflowX, overflowY } = getComputedStyle(pane)
          const isClipped = [overflowX, overflowY].some(
            (value) => value === 'hidden' || value === 'clip'
          )
          if (isClipped) {
            shifted.add(
              `${pane.className}: ${String(pane.scrollLeft)},${String(pane.scrollTop)} from ${String(labels.get(from))}`
            )
          }
        }
      }

      const refused: string[] = []
      for (const control of controls) {
        control.focus()
        if (document.activeElement !== control) refused.push(String(labels.get(control)))
        noteShifts(control)
      }

      const hidden: string[] = []
      for (const button of side.querySelectorAll('button')) {
        button.scrollIntoView({ block: 'nearest' })
        noteShifts(button)
        const box = button.getBoundingClientRect()
        const top = side.getBoundingClientRect().top + side.clientTop
        // A scroll position is a whole number of device pixels, a box is not
        if (box.top < top - 1 || box.bottom > top + side.clientHeight + 1)
          hidden.push(String(labels.get(button)))
      }
      return { focused: controls.length - refused.length, refused, shifted: [...shifted], hidden }
    },
    await sidebar.elementHandle()
  )
}

test('every control of the template dialog can be reached', async ({ twin }) => {
  const { page } = twin
  const mounts = jsxElements(path.join(process.cwd(), 'src/renderer/src'), 'TemplateInserter')
  expect(
    mounts.map(({ location }) => location),
    'one opener per mount'
  ).toHaveLength(INSERTER_MOUNTS.length)

  // The size holds for as long as the session lives
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    ...LAYOUT,
    deviceScaleFactor: 1,
    mobile: false
  })
  await expect
    .poll(async () =>
      page.evaluate(() => ({ width: globalThis.innerWidth, height: globalThis.innerHeight }))
    )
    .toEqual(LAYOUT)

  let focused = 0
  for (const { name, open } of INSERTER_MOUNTS) {
    await open(page)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    // The dialog zooms in: boxes measured meanwhile are smaller than at rest
    await animationsSettled(page)
    const reach = await reachControls(dialog)
    focused += reach.focused
    expect(reach.focused, `${name}: controls focused`).toBeGreaterThan(0)
    expect(reach, name).toMatchObject({ refused: [], shifted: [], hidden: [] })
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
  process.stdout.write(
    `inserter: mounts ${String(mounts.length)}, focusables visited ${String(focused)}\n`
  )
  await cdp.detach()
})
