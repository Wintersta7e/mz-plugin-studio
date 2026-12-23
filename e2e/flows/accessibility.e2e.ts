// The app's main views scanned for WCAG 2.1 A and AA violations: the start view, a plugin's
// parameters, the command builder and the settings dialog. Every violation is printed with the
// elements it names, so one run lists them all. The buttons that show on hover are also walked to
// with the Tab key: only a real page leaves an element that is not shown out of the tab order. So is
// the fade between two plugins, as only a real page refuses the focus to a view that is leaving.
import { AxeBuilder } from '@axe-core/playwright'
import type { Locator, Page } from '@playwright/test'
import {
  animationsSettled,
  dialogCalls,
  expect,
  loadFixtureProject,
  newPlugin,
  openFromBrowser,
  previewShows,
  queueDialog,
  test
} from '../fixtures/app'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

interface ViewResult {
  view: string
  violations: string[]
}

interface CheckResult {
  data: unknown
}

/**
The measured colours of a failed contrast check, e.g. ` [#6a9955 on #1e1e1e, 4.2:1]`; empty for
any other check
*/
function contrastOf(checks: CheckResult[]): string {
  for (const { data } of checks) {
    if (
      typeof data === 'object' &&
      data !== null &&
      'fgColor' in data &&
      'bgColor' in data &&
      'contrastRatio' in data
    ) {
      return ` [${String(data.fgColor)} on ${String(data.bgColor)}, ${String(data.contrastRatio)}:1]`
    }
  }
  return ''
}

/**
The view's violations, one line per rule: its id, impact and the elements it names
*/
async function scan(page: Page, view: string): Promise<ViewResult> {
  await animationsSettled(page)
  // Electron pages cannot open the blank page the default mode finishes the run in
  const { violations } = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .setLegacyMode(true)
    .analyze()
  const lines = violations.map(
    ({ id, impact, nodes }) =>
      `${id} (${impact ?? 'no impact'}): ${nodes.map(({ target, any }) => target.join(' ') + contrastOf(any)).join(', ')}`
  )
  for (const line of lines) process.stdout.write(`axe: ${view} ${line}\n`)
  return { view, violations: lines }
}

test('the main views have no accessibility violations', async ({ twin }) => {
  const { app, page } = twin
  const results: ViewResult[] = []

  await expect(page.getByTestId('new-plugin')).toBeVisible()
  results.push(await scan(page, 'start'))

  await loadFixtureProject(app, page, 'Fixture Game')
  await newPlugin(page)
  await page.getByTestId('editor-tab-parameters').click()
  // A new parameter's card opens expanded
  await page.getByTestId('param-add').click()
  await expect(page.getByTestId('param-add')).toBeVisible()
  // The scan reads the preview once its text shows the added parameter's tag, not the text before
  await previewShows(page, 'NewParameter')
  results.push(await scan(page, 'parameters'))

  await page.getByTestId('editor-tab-commands').click()
  await page.getByTestId('command-add').click()
  await page.getByTestId('command-arg-add').click()
  // The preview shows the new argument's tag, the last edit, and still the parameter added
  // above. Both sit in the header, in view in a window of the smallest screen; the command's
  // handler below them is not.
  await previewShows(page, 'NewParameter', 'arg')
  results.push(await scan(page, 'commands'))

  await page.getByTestId('settings-open').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  results.push(await scan(page, 'settings'))

  const violations = results.flatMap(({ violations }) => violations)
  process.stdout.write(
    `axe: views ${String(results.length)}, violations ${String(violations.length)}\n`
  )

  expect(results).toHaveLength(4)
  expect(violations).toEqual([])
})

// The button that shows on hover follows the one it belongs to
const NEXT_BUTTON = 'xpath=following-sibling::button'

/**
Presses Tab once with the focus on `from` and the mouse away; `to`, faded out until then, must
then hold the focus and be drawn, with a focus ring
*/
async function tabReaches(page: Page, from: Locator, to: Locator): Promise<void> {
  await page.mouse.move(0, 0)
  await expect(to).toHaveCSS('opacity', '0')
  await from.focus()
  await page.keyboard.press('Tab')
  await expect(to).toBeFocused()
  await animationsSettled(page)
  const { opacity, boxShadow, width } = await to.evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      opacity: style.opacity,
      boxShadow: style.boxShadow,
      width: element.getBoundingClientRect().width
    }
  })
  expect(opacity).toBe('1')
  expect(boxShadow, 'the focus ring').toMatch(/ 0px 0px 0px 2px/)
  expect(width).toBeGreaterThan(0)
}

test('Tab reaches the buttons that show on hover', async ({ twin }) => {
  const { app, page } = twin
  await loadFixtureProject(app, page, 'Fixture Game')
  await openFromBrowser(page, 'Fixture_Bom.js')
  await page.getByTestId('meta-description').fill('Not saved yet')

  const tab = page.getByTestId('plugin-tab')
  const closeTab = tab.locator(NEXT_BUTTON)
  // A tab picked with the mouse keeps the focus, and its Close button must not cover its mark
  await tab.click()
  await expect(tab).toBeFocused()
  await tabReaches(page, tab, closeTab)
  await queueDialog(app, 'showMessageBox', 'cancel')
  await page.keyboard.press('Enter')
  // The project's folder, then the question about the unsaved tab
  await expect
    .poll(async () => {
      const calls = await dialogCalls(app)
      return calls.map(({ method }) => method)
    })
    .toEqual(['showOpenDialog', 'showMessageBox'])
  await expect(tab).toHaveCount(1)

  const row = page.getByTestId('plugin-browser-row').and(page.locator('[aria-current="page"]'))
  await tabReaches(page, row, row.locator(NEXT_BUTTON))

  await page.getByTestId('project-data-toggle').click()
  const data = page.getByTestId('project-data-panel')
  // The panel's Close button, the title of the one section it opens with, then that section's
  // first Copy ID button
  const buttons = data.getByRole('button')
  await tabReaches(page, buttons.nth(1), buttons.nth(2))

  // A plugin read from a file keeps its own code, so it takes no template
  await newPlugin(page)
  await page.getByTestId('editor-tab-code').click()
  await page.getByTestId('template-inserter-open').click()
  const card = page.getByTestId('template-card').first()
  await tabReaches(page, card, card.locator(NEXT_BUTTON))
})

interface FocusAttempt {
  tried: number
  taken: number
}

/**
Has the page try to focus every control of the plugin view the moment it starts to fade out.
Resolves once the page is watching, to a function that waits for how many controls it tried and
how many of them took the focus.
*/
async function focusOnceLeaving(page: Page): Promise<() => Promise<FocusAttempt>> {
  const watch = await page.getByTestId('plugin-view').evaluateHandle((view) => ({
    attempt: new Promise<FocusAttempt>((resolve) => {
      new MutationObserver((_changes, observer) => {
        observer.disconnect()
        const controls = [...view.querySelectorAll<HTMLElement>('input, textarea, button')]
        const taken = controls.filter((control) => {
          control.focus()
          return document.activeElement === control
        })
        resolve({ tried: controls.length, taken: taken.length })
      }).observe(view, { attributeFilter: ['inert'] })
    })
  }))
  return async () => watch.evaluate(async ({ attempt }) => attempt)
}

test('a plugin view that fades out gives up the focus to the next one', async ({ twin }) => {
  const { page } = twin
  await newPlugin(page)
  await page.getByTestId('meta-description').focus()

  const attempt = await focusOnceLeaving(page)
  await page.keyboard.press('Control+n')
  const { tried, taken } = await attempt()
  process.stdout.write(`leaving view: controls ${String(tried)}, focused ${String(taken)}\n`)
  expect(tried).toBeGreaterThan(0)
  expect(taken).toBe(0)

  const tab = page.getByTestId('editor-tab-meta')
  await expect(page.getByTestId('plugin-tab')).toHaveCount(2)
  await expect(tab).toBeFocused()
  await animationsSettled(page)
  await expect(tab).toHaveCSS('box-shadow', / 0px 0px 0px 4px/)
})
