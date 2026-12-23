// The keys of the packaged app: no hidden menu closes, quits, minimizes or fills the window behind
// the app's own list, Ctrl+W closes a plugin, the editing keys still edit text, and the zoom keys
// change the size of the whole window, which the next start keeps.
import type { ElectronApplication, Page } from '@playwright/test'
import {
  assertDialogsDrained,
  dialogCalls,
  expect,
  launchTwin,
  newPlugin,
  queueDialog,
  settle,
  teardown,
  test,
  typeInCodeTab,
  type LaunchedApp
} from '../fixtures/app'

interface WindowState {
  windows: number
  isMinimized: boolean | undefined
  isFullScreen: boolean | undefined
}

const UNTOUCHED: WindowState = { windows: 1, isMinimized: false, isFullScreen: false }

/**
What main says of the app's window, or of its absence
*/
async function windowState(app: ElectronApplication): Promise<WindowState> {
  return app.evaluate(({ BrowserWindow }) => {
    const [window, ...others] = BrowserWindow.getAllWindows()
    return {
      windows: others.length + (window === undefined ? 0 : 1),
      isMinimized: window?.isMinimized(),
      isFullScreen: window?.isFullScreen()
    }
  })
}

/**
Presses `key`, held with Ctrl when `isCtrl` and with Shift when `isShift`, then asks main something from the page: the key has
acted before the answer comes. Main sends the key, since one the test library presses never
reaches the keys of a menu.
*/
async function pressInWindow(
  { app, page }: LaunchedApp,
  key: string,
  { isCtrl, isShift = false }: { isCtrl: boolean; isShift?: boolean }
): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, input) => {
      const contents = BrowserWindow.getAllWindows()[0]?.webContents
      contents?.sendInputEvent({ type: 'keyDown', ...input })
      contents?.sendInputEvent({ type: 'keyUp', ...input })
    },
    {
      keyCode: key,
      modifiers: [...(isCtrl ? ['control' as const] : []), ...(isShift ? ['shift' as const] : [])]
    }
  )
  await settle(page)
}

test("no window key acts outside the app's list, and Ctrl+W closes a plugin", async ({ twin }) => {
  const { app, page } = twin
  const tabs = page.getByTestId('plugin-tab')
  await newPlugin(page)
  await newPlugin(page)
  await expect(tabs).toHaveCount(2)

  // Nothing is unsaved: neither a plugin nor the window has a reason to ask before it closes
  await pressInWindow(twin, 'W', { isCtrl: true })
  expect(await windowState(app)).toEqual(UNTOUCHED)
  await expect(tabs).toHaveCount(1)
  expect(await dialogCalls(app)).toEqual([])

  // Behind the template dialog the key closes nothing, and the dialog keeps the focus
  await page.getByTestId('editor-tab-code').click()
  await page.getByTestId('template-inserter-open').click()
  const templates = page.getByRole('dialog')
  await expect(templates.locator(':focus')).toHaveCount(1)
  await pressInWindow(twin, 'W', { isCtrl: true })
  await expect(templates.locator(':focus')).toHaveCount(1)
  await expect(tabs).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(templates).toHaveCount(0)
  await page.getByTestId('editor-tab-meta').click()

  await page.getByTestId('meta-description').fill('Not saved yet')
  await queueDialog(app, 'showMessageBox', 'cancel')
  await pressInWindow(twin, 'W', { isCtrl: true })
  await expect
    .poll(async () => {
      const calls = await dialogCalls(app)
      return calls.map(({ method }) => method)
    })
    .toEqual(['showMessageBox'])
  await assertDialogsDrained(app)
  await expect(tabs).toHaveCount(1)
  expect(await windowState(app)).toEqual(UNTOUCHED)

  await queueDialog(app, 'showMessageBox', 'confirm')
  await pressInWindow(twin, 'W', { isCtrl: true })
  await expect(tabs).toHaveCount(0)
  await expect(page.locator('main'), 'the view shown with no plugin').toBeFocused()

  for (const key of ['M', 'F11', '0', 'Q']) {
    await pressInWindow(twin, key, { isCtrl: key !== 'F11' })
    expect(await windowState(app), key).toEqual(UNTOUCHED)
  }
  const zoom = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.webContents.getZoomFactor()
  )
  expect(zoom).toBe(1)
})

test('the editing keys change text in a field and in the code editor', async ({ twin }) => {
  const { page } = twin
  await newPlugin(page)

  const name = page.getByTestId('meta-name')
  await name.fill('Alpha')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+x')
  await expect(name).toHaveValue('')
  await page.keyboard.press('Control+v')
  await expect(name).toHaveValue('Alpha')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  await page.keyboard.press('End')
  await page.keyboard.press('Control+v')
  await expect(name).toHaveValue('AlphaAlpha')
  // Undo steps are the app's own, and edits close in time are one step
  await page.keyboard.press('Control+z')
  await expect(name).not.toHaveValue('AlphaAlpha')

  const editor = await typeInCodeTab(page, 'beta')
  const lines = editor.locator('.view-lines')
  await expect(lines).toHaveText('beta')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+x')
  await expect(lines).toHaveText('')
  await page.keyboard.press('Control+v')
  await expect(lines).toHaveText('beta')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Control+v')
  await expect(lines).toHaveText('betabeta')
  await page.keyboard.press('Control+z')
  await expect(lines).toHaveText('beta')
})

/**
How many device pixels a page pixel takes, which grows and shrinks with the zoom level
*/
const pixelRatio = async (page: Page): Promise<number> =>
  page.evaluate(() => globalThis.devicePixelRatio)

test('the zoom keys step the whole window and reset it, and the next start keeps the level', async ({
  twin
}) => {
  const { app, page } = twin
  const start = await pixelRatio(page)
  const levelOf = async (shown: Page): Promise<number> => (await pixelRatio(shown)) / start

  const steps: readonly [name: string, key: string, isShift: boolean, level: number][] = [
    ['Ctrl+=', '=', false, 1.1],
    ['Ctrl+Shift+=', '=', true, 1.25],
    ['Ctrl+plus on the number pad', 'numadd', false, 1.5],
    ['Ctrl+= at the largest level', '=', false, 1.5],
    ['Ctrl+-', '-', false, 1.25],
    ['Ctrl+minus on the number pad', 'numsub', false, 1.1],
    ['Ctrl+0', '0', false, 1],
    ['Ctrl+- below the plain level', '-', false, 0.9]
  ]
  for (const [name, key, isShift, level] of steps) {
    await pressInWindow(twin, key, { isCtrl: true, isShift })
    await expect.poll(async () => levelOf(page), name).toBeCloseTo(level, 2)
  }
  expect(await windowState(app)).toEqual(UNTOUCHED)

  const closed = app.waitForEvent('close')
  await page.getByTestId('title-bar-close').click()
  await closed
  const next = await launchTwin({ userDataDir: twin.userDataDir })
  try {
    await expect.poll(async () => levelOf(next.page), 'the next start').toBeCloseTo(0.9, 2)
  } finally {
    // Before the first launch's teardown deletes the profile this one runs on
    await teardown(next.app)
  }
})
