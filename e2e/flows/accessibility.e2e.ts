// The app's main views scanned for WCAG 2.1 A and AA violations, in the dark and in the light theme:
// the start view, the dialog that makes a plugin from a template, a plugin's parameters, the command
// builder, each menu of the menu row, the editor with its code preview hidden, the settings dialog
// with the MCP server off, on, without its port and with damaged settings, its About tab and the licenses, the message about saved data the app could not read, what the app says of a project with faults in
// it, and of a plugin a connected program saved. Every violation is printed with the elements it names, so one run lists them all.
// The buttons that show on hover are also walked to with the Tab key: only a real page leaves an
// element that is not shown out of the tab order. So is the fade between two plugins, as only a real
// page refuses the focus to a view that is leaving.
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { MCP_COPY } from '../../src/renderer/src/lib/mcp-copy'
import type { PersistedKey } from '../../src/renderer/src/stores/persist'
import {
  animationsSettled,
  applyTheme,
  dialogCalls,
  expect,
  field,
  fixtureProjectFor,
  flushSavedState,
  launchTwin,
  loadFixtureProject,
  newPlugin,
  openFromBrowser,
  openProject,
  pluginsDirectory,
  previewShows,
  queueDialog,
  restoreV160Profile,
  runRoot,
  teardown,
  test,
  type LaunchedApp
} from '../fixtures/app'
import { callOnce, enableMcp, settingsFile, textAt } from '../fixtures/mcp'
import { type Theme, THEMES } from '../visual/states'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

interface ViewResult {
  view: string
  violations: string[]
}

interface CheckResult {
  data: unknown
}

/**
The measured colours of a contrast check, e.g. ` [#6a9955 on #1e1e1e, 4.2:1]`; empty for any other
check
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
Whether a contrast check measured too little contrast and left it open, as the text is one character
long and could be a drawing. The app's are counts, e.g. the 2 beside a list's title.
*/
const isShortTextTooPale = (checks: CheckResult[]): boolean =>
  checks.some(({ data }) => field(data, 'messageKey') === 'shortTextContent')

/**
Gives the page's background its plain colour: the text straight on its faint moving gradient has no
one colour behind it, so the contrast check would leave that text out
*/
async function flattenBackground(page: Page): Promise<void> {
  const flattened = await page.evaluate(() => {
    const backgrounds = globalThis.document.querySelectorAll<HTMLElement>('.animated-bg')
    for (const { style } of backgrounds) style.background = 'hsl(var(--background))'
    return backgrounds.length
  })
  expect(flattened).toBe(1)
}

// Asks for a control inside each pane that scrolls, or a `tabindex` on it
const SCROLL_RULE = 'scrollable-region-focusable'

/**
The view's violations, one line per rule: its id, impact and the elements it names. `tabStop` selects
a scrolling pane whose Tab stop the test has proven: Chromium puts such a pane into the tab order by
itself, which the rule for scrolling panes does not know, so that rule alone leaves out that pane alone.
*/
async function scan(page: Page, view: string, tabStop?: string): Promise<ViewResult> {
  await flattenBackground(page)
  await animationsSettled(page)
  // Electron pages cannot open the blank page the default mode finishes the run in
  const builder = (): AxeBuilder => new AxeBuilder({ page }).setLegacyMode(true)
  const runs =
    tabStop === undefined
      ? [builder().withTags(WCAG_TAGS)]
      : [
          builder().withTags(WCAG_TAGS).disableRules(SCROLL_RULE),
          builder().withRules(SCROLL_RULE).exclude(tabStop)
        ]
  const lines: string[] = []
  for (const run of runs) {
    const { violations, incomplete } = await run.analyze()
    const tooPale = incomplete
      .map((result) => ({
        ...result,
        nodes: result.nodes.filter(({ any }) => isShortTextTooPale(any))
      }))
      .filter(({ nodes }) => nodes.length > 0)
    for (const { id, impact, nodes } of [...violations, ...tooPale]) {
      const elements = nodes.map(({ target, any }) => target.join(' ') + contrastOf(any))
      lines.push(`${id} (${impact ?? 'no impact'}): ${elements.join(', ')}`)
    }
  }
  for (const line of lines) process.stdout.write(`axe: ${view} ${line}\n`)
  return { view, violations: lines }
}

interface ViewState {
  view: string
  /**
  Brings the app from the state before it in the list to this one
  */
  show: (twin: LaunchedApp) => Promise<void>
  /**
  A scrolling pane `show` has proven to take the focus from the Tab key
  */
  tabStop?: string
}

/**
Scans each state of the list in turn, in `theme`, and gives every violation found
*/
async function scanAll(
  twin: LaunchedApp,
  states: readonly ViewState[],
  theme: Theme = 'dark'
): Promise<string[]> {
  await applyTheme(twin, theme)
  const results: ViewResult[] = []
  for (const { view, show, tabStop } of states) {
    await show(twin)
    await expect(twin.page.locator('html')).toHaveAttribute('data-theme', theme)
    results.push(await scan(twin.page, `${theme}, ${view}`, tabStop))
  }
  const violations = results.flatMap(({ violations }) => violations)
  process.stdout.write(
    `axe: views ${String(results.length)}, violations ${String(violations.length)}\n`
  )
  expect(states.length).toBeGreaterThan(0)
  expect(results).toHaveLength(states.length)
  return violations
}

const LICENSES_PANE = '[data-testid="license-entries"]'

/**
The port the MCP server listens on
*/
async function mcpPort(page: Page): Promise<number> {
  const { url = '' } = await page.evaluate(async () => globalThis.api.mcp.status())
  return Number(new URL(url).port)
}

/**
Takes a port in the app's own process, so that it is free again once the app is gone
*/
async function holdPort(app: ElectronApplication, port: number): Promise<void> {
  await app.evaluate(async (_electron, wanted) => {
    const { createServer } = process.getBuiltinModule('node:net')
    await new Promise<void>((resolve, reject) => {
      createServer().once('error', reject).listen(wanted, '127.0.0.1', resolve)
    })
  }, port)
}

const MAIN_STATES: readonly ViewState[] = [
  {
    view: 'start',
    show: async ({ page }) => {
      await expect(page.getByTestId('new-plugin')).toBeVisible()
    }
  },
  {
    view: 'parameters',
    show: async ({ app, page }) => {
      await loadFixtureProject(app, page, 'Fixture Game')
      await newPlugin(page)
      await page.getByTestId('editor-tab-parameters').click()
      // A new parameter's card opens expanded
      await page.getByTestId('param-add').click()
      await expect(page.getByTestId('param-add')).toBeVisible()
      // The scan reads the preview once its text shows the added parameter's tag, not the text before
      await previewShows(page, 'NewParameter')
    }
  },
  {
    view: 'commands',
    show: async ({ page }) => {
      await page.getByTestId('editor-tab-commands').click()
      await page.getByTestId('command-add').click()
      await page.getByTestId('command-arg-add').click()
      // The preview shows the new argument's tag, the last edit, and still the parameter added
      // above. Both sit in the header, in view in a window of the smallest screen; the command's
      // handler below them is not.
      await previewShows(page, 'NewParameter', 'arg')
    }
  },
  {
    view: 'settings',
    show: async ({ page }) => {
      await page.getByTestId('settings-open').click()
      await expect(page.getByRole('dialog')).toBeVisible()
    }
  },
  {
    view: 'settings, about',
    show: async ({ page }) => {
      await page.getByTestId('settings-tab-about').click()
      await expect(page.getByTestId('about-licenses')).toBeVisible()
    }
  },
  {
    view: 'licenses',
    show: async ({ page }) => {
      await page.getByTestId('about-licenses').click()
      const pane = page.locator(LICENSES_PANE)
      await expect(pane.locator('section').nth(1)).toBeVisible()
      // The pane is the next Tab stop after the search box
      await page.keyboard.press('Tab')
      await expect(pane).toBeFocused()
    },
    tabStop: LICENSES_PANE
  },
  {
    view: 'licenses, none found',
    show: async ({ page }) => {
      const search = page.getByRole('searchbox')
      await search.fill('no such words')
      await expect(page.locator(LICENSES_PANE).locator('section')).toHaveCount(0)
    }
  },
  {
    view: 'settings, MCP server off',
    show: async ({ page }) => {
      // Closes the licenses, not the settings they were opened from
      await page.keyboard.press('Escape')
      await page.getByTestId('settings-tab-mcp').click()
      await expect(page.getByTestId('mcp-switch')).not.toBeChecked()
    }
  },
  {
    view: 'settings, MCP server on',
    show: async ({ app, page }) => {
      // Main asks before it turns the server on; the server then listens on a free loopback port
      await queueDialog(app, 'showMessageBox', 'confirm')
      await page.getByTestId('mcp-switch').click()
      await expect(page.getByTestId('mcp-copy-connection')).toBeVisible()
    }
  },
  {
    view: 'MCP server on, in the status bar',
    show: async ({ page }) => {
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(page.getByTestId('status-mcp')).toHaveText(MCP_COPY.statusBar)
    }
  },
  {
    view: 'settings, MCP server without its port',
    show: async ({ app, page }) => {
      const port = await mcpPort(page)
      await page.getByTestId('status-mcp').click()
      const toggle = page.getByTestId('mcp-switch')
      await toggle.click()
      await expect(toggle).not.toBeChecked()
      await holdPort(app, port)
      await queueDialog(app, 'showMessageBox', 'confirm')
      await toggle.click()
      const newPort = page
        .getByRole('dialog')
        .locator('button')
        .filter({ hasText: MCP_COPY.newPort })
      await expect(newPort).toBeVisible()
    }
  },
  {
    view: 'MCP server not running, in the status bar',
    show: async ({ page }) => {
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(page.getByTestId('status-mcp')).toHaveText(MCP_COPY.statusBarFailed)
    }
  }
]

test('the main views have no accessibility violations', async ({ twin }) => {
  expect(await scanAll(twin, MAIN_STATES)).toEqual([])
})

const QUICK_CREATE_STATES: readonly ViewState[] = [
  {
    view: 'quick create',
    show: async ({ page }) => {
      await page.getByTestId('welcome-new-from-template').click()
      await expect(page.getByRole('dialog').getByTestId('template-card').first()).toBeVisible()
    }
  },
  {
    view: 'quick create, search',
    show: async ({ page }) => {
      const dialog = page.getByRole('dialog')
      await dialog.locator('input').first().fill('Sound Effect Player')
      await expect(dialog.getByTestId('template-card')).toHaveCount(1)
    }
  },
  // The entries above the dialog's categories, each selected in colours of its own
  ...['Favorites', 'Recent'].map((name): ViewState => ({
    view: `quick create, ${name}`,
    show: async ({ page }) => {
      const entry = page.getByRole('dialog').locator('button').filter({ hasText: name })
      await entry.click()
      await expect(entry).toHaveClass(/shadow-xs/)
    }
  }))
]

test('the template dialog has no accessibility violations', async ({ twin }) => {
  expect(await scanAll(twin, QUICK_CREATE_STATES)).toEqual([])
})

const MENU_ROW_STATES: readonly ViewState[] = [
  {
    view: 'hidden preview',
    show: async ({ app, page }) => {
      // With a project and a plugin open, so that no command in the menus is turned off
      await loadFixtureProject(app, page, 'Fixture Game')
      await newPlugin(page)
      await page.keyboard.press('Control+b')
      await expect(page.getByTestId('collapsed-preview').locator('button')).toBeVisible()
    }
  },
  ...['File', 'Edit', 'View', 'Navigation', 'Help'].map((name): ViewState => ({
    view: `menu ${name}`,
    show: async ({ page }) => {
      // An open menu takes the clicks beside it, so the one before is closed first
      await page.keyboard.press('Escape')
      const menu = page.locator('[role=menu]')
      await expect(menu).toHaveCount(0)
      await page.locator('[role=menubar] [role=menuitem]').filter({ hasText: name }).click()
      await expect(menu).toHaveAccessibleName(name)
    }
  }))
]

test('the menus and the hidden preview have no accessibility violations', async ({ twin }) => {
  expect(await scanAll(twin, MENU_ROW_STATES)).toEqual([])
})

const LAYOUT_KEY: PersistedKey = 'mz-plugin-studio-ui'

/**
Starts the page on saved layout data it cannot read, beside an earlier copy of other data: the app
keeps that copy, so it offers to save what it could not copy to a file
*/
async function startDamaged({ page }: LaunchedApp): Promise<void> {
  // A change the app still holds would be written over the seed
  await flushSavedState(page)
  await page.evaluate((key) => {
    localStorage.setItem(key, '{"state":')
    localStorage.setItem(`${key}.backup`, 'an earlier copy')
  }, LAYOUT_KEY)
  await page.reload()
  const button = page.getByTestId('toast-viewport').locator('button')
  await expect(button.filter({ hasText: 'Export original data' })).toBeVisible()
}

const DAMAGED_STATES: readonly ViewState[] = [{ view: 'damaged data message', show: startDamaged }]

test('the message about damaged data has no accessibility violations', async ({ twin }) => {
  expect(await scanAll(twin, DAMAGED_STATES)).toEqual([])
})

// The views the tests above scan in the dark theme
for (const [name, states] of [
  ['the main views have', MAIN_STATES],
  ['the template dialog has', QUICK_CREATE_STATES],
  ['the menus and the hidden preview have', MENU_ROW_STATES],
  ['the message about damaged data has', DAMAGED_STATES]
] as const) {
  test(`${name} no accessibility violations in the light theme`, async ({ twin }) => {
    expect(await scanAll(twin, states, 'light')).toEqual([])
  })
}

const DAMAGED_MCP_STATES: readonly ViewState[] = [
  {
    view: 'settings, MCP server with a damaged settings file',
    show: async ({ page }) => {
      await page.getByTestId('settings-open').click()
      await page.getByTestId('settings-tab-mcp').click()
      await expect(page.getByRole('tabpanel').getByRole('status')).toContainText('is damaged')
    }
  }
]

for (const theme of THEMES) {
  test(`the damaged settings of the MCP server have no accessibility violations, ${theme}`, async () => {
    const profile = mkdtempSync(path.join(runRoot(), 'damaged-mcp-'))
    writeFileSync(settingsFile(profile), '{"enabled":')
    const twin = await launchTwin({ userDataDir: profile })
    try {
      expect(await scanAll(twin, DAMAGED_MCP_STATES, theme)).toEqual([])
    } finally {
      await teardown(twin.app)
    }
  })
}

const PREVIEW_PANE = '[data-testid="template-preview"]'

const CHOSEN_TEMPLATE_STATES: readonly ViewState[] = [
  {
    view: 'chosen template, a field missing',
    show: async ({ page }) => {
      await page.getByTestId('welcome-new-from-template').click()
      const dialog = page.getByRole('dialog')
      await dialog.locator('input').first().fill('Sound Effect Player')
      await dialog.getByTestId('template-card').click()
      await expect(dialog.locator(PREVIEW_PANE)).toContainText('is required')
    }
  },
  {
    view: 'chosen template, its code',
    show: async ({ page }) => {
      const dialog = page.getByRole('dialog')
      // The one after the search box
      await dialog.locator('input').nth(1).fill('Bell')
      const pane = dialog.locator(PREVIEW_PANE)
      await expect(pane).toContainText('AudioManager')
      // The Copy button is the last control before the pane
      await dialog.locator('button').filter({ hasText: 'Copy' }).focus()
      await page.keyboard.press('Tab')
      await expect(pane).toBeFocused()
    },
    tabStop: PREVIEW_PANE
  }
]

/**
A plugin file with `tags` in its header that replaces a method of a class most plugins touch and one
of a class few do
*/
const pluginFile = (...tags: string[]): string =>
  [
    '/*:',
    ' * @target MZ',
    ...tags.map((tag) => ` * ${tag}`),
    ' */',
    'Scene_Map.prototype.update = function() {};',
    'Bitmap.prototype.clear = function() {};',
    ''
  ].join('\n')

const NOT_UTF8 = Buffer.from([0x2f, 0x2f, 0xff, 0xfe])

/**
Puts a file where the project's plugins folder was, so the folder can no longer be listed
*/
function breakPluginsFolder(plugins: string): void {
  rmSync(plugins, { recursive: true })
  writeFileSync(plugins, '')
}

const rescan = async (page: Page): Promise<void> => {
  await page.getByTestId('analysis-view').locator('button').filter({ hasText: 'Rescan' }).click()
}

// The status bar's button that shows `text`
const entry = (page: Page, text: string): Locator =>
  page.locator('button').filter({ hasText: text })

/**
The Analysis view of a project that gets worse from one state to the next, with the status bar and
the lists its entries open
*/
function findingStates(): ViewState[] {
  let plugins = ''
  return [
    {
      view: 'analysis, nothing found',
      show: async ({ app, page }) => {
        const project = await fixtureProjectFor(app, 'Fixture Game')
        plugins = pluginsDirectory(project)
        for (const file of readdirSync(plugins)) rmSync(path.join(plugins, file))
        await openProject(app, page, project)
        await newPlugin(page)
        await page.getByTestId('main-view-analysis').click()
        await expect(page.getByTestId('analysis-view')).toBeVisible()
        await expect(entry(page, 'Dependencies OK')).toBeVisible()
      }
    },
    {
      view: 'analysis, warnings',
      show: async ({ page }) => {
        writeFileSync(path.join(plugins, 'One.js'), pluginFile('@orderAfter Not_There'))
        writeFileSync(path.join(plugins, 'Two.js'), pluginFile())
        await rescan(page)
        await expect(entry(page, '1 dependency issue')).toBeVisible()
      }
    },
    {
      view: 'analysis, errors and an unread file',
      show: async ({ page }) => {
        writeFileSync(path.join(plugins, 'Three.js'), pluginFile('@base Not_There_Either'))
        writeFileSync(path.join(plugins, 'Unread.js'), NOT_UTF8)
        await rescan(page)
        await expect(entry(page, '2 dependency issues')).toBeVisible()
        await expect(entry(page, '1 plugin not read')).toBeVisible()
      }
    },
    {
      view: 'list of dependency issues',
      show: async ({ page }) => {
        await entry(page, '2 dependency issues').click()
        await expect(page.getByRole('dialog')).toContainText('Not_There_Either')
      }
    },
    {
      view: 'list of unread files',
      show: async ({ page }) => {
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await entry(page, '1 plugin not read').click()
        await expect(page.getByRole('dialog')).toContainText('Unread.js')
      }
    },
    {
      view: 'analysis, failed scan',
      show: async ({ page }) => {
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        breakPluginsFolder(plugins)
        await rescan(page)
        await expect(page.getByTestId('analysis-view').getByRole('alert')).toBeVisible()
      }
    }
  ]
}

const STRUCT_PLUGIN = [
  '/*:',
  ' * @target MZ',
  ' * @base Not_There',
  ...[
    ['Fitting', '{"red":"255"}'],
    ['Unknown', '{"violet":"255"}'],
    ['Broken', '{"red"']
  ].flatMap(([name = '', value = '']) => [
    ` * @param ${name}`,
    ' * @desc Told on the closed card.',
    ' * @type struct<Color>',
    ` * @default ${value}`
  ]),
  ' */',
  '/*~struct~Color:',
  ' * @param red',
  ' * @type number',
  ' */',
  ''
].join('\n')

// One parameter's card is open at a time
const openCard = async (page: Page, name: string, note: string): Promise<void> => {
  const panel = page.getByRole('tabpanel')
  await panel.locator(`button[aria-label="${name}"]`).click()
  await expect(panel).toContainText(note)
}

/**
What the editor and the Plugin Browser say of plugins with faults in them
*/
function faultStates(): ViewState[] {
  let plugins = ''
  return [
    {
      view: 'struct default, valid',
      show: async ({ app, page }) => {
        const project = await fixtureProjectFor(app, 'Fixture Game')
        plugins = pluginsDirectory(project)
        writeFileSync(path.join(plugins, 'Structs.js'), STRUCT_PLUGIN)
        await openProject(app, page, project)
        await openFromBrowser(page, 'Structs.js')
        await page.getByTestId('editor-tab-parameters').click()
        await openCard(page, 'Fitting', 'Valid JSON')
      }
    },
    {
      view: 'struct default, unknown field',
      show: async ({ page }) => {
        await openCard(page, 'Unknown', 'violet')
      }
    },
    {
      view: 'struct default, broken',
      show: async ({ page }) => {
        await openCard(page, 'Broken', 'JSON')
      }
    },
    {
      view: 'plugin browser, unsaved and invalid plugins',
      show: async ({ page }) => {
        await newPlugin(page)
        await page.getByTestId('editor-tab-meta').click()
        await page.getByTestId('meta-name').fill('')
        const footer = page.getByTestId('plugin-browser-panel').locator('footer')
        await expect(footer).toContainText(/dirty.*errors/)
      }
    },
    {
      view: 'plugin browser, failed listing',
      show: async ({ page }) => {
        const panel = page.getByTestId('plugin-browser-panel')
        breakPluginsFolder(plugins)
        await panel.locator('button[title="Refresh"]').click()
        await expect(panel.getByRole('alert')).toBeVisible()
      }
    }
  ]
}

const MESSAGE_STATES: readonly ViewState[] = [
  {
    view: 'warning and error messages',
    show: async (twin) => {
      await startDamaged(twin)
      const { app, page } = twin
      const project = await fixtureProjectFor(app)
      rmSync(path.join(project, 'data'), { recursive: true })
      await openProject(app, page, project, { expectLoaded: false })
      const messages = page.getByTestId('toast-viewport').locator(':scope > *')
      await expect(messages).toHaveCount(2)
      // The error goes after a while, but not from under the mouse
      await messages.last().hover()
    }
  },
  {
    view: 'offer to reload a plugin',
    show: async (twin) => {
      const { app, page } = twin
      // The open tabs and their raw mode; the settings hold the theme under test
      const project = await restoreV160Profile(twin, [
        'mz-plugin-studio-plugin',
        'mz-plugin-studio-ui'
      ])
      await openProject(app, page, project)
      const button = page.getByTestId('toast-viewport').locator('button')
      await expect(button.filter({ hasText: /^Reload .* from / })).toBeVisible()
    }
  },
  {
    view: 'a plugin saved by a connected program',
    show: async (twin) => {
      const access = await enableMcp(twin)
      const args = { meta: { name: 'Saved_By_A_Client' } }
      const { value } = await callOnce(access, { tool: 'create_plugin', args })
      const tabId = textAt(value, 'tabId')
      await callOnce(access, { tool: 'save_plugin', args: { tabId } })
      const messages = twin.page.getByTestId('toast-viewport').locator(':scope > *')
      // It goes after a while, but not from under the mouse
      await messages.filter({ hasText: 'A connected program saved Saved_By_A_Client.js' }).hover()
    }
  }
]

for (const theme of THEMES) {
  for (const [name, statesOf] of [
    ['a chosen template has', () => CHOSEN_TEMPLATE_STATES],
    ['the findings about a project have', findingStates],
    ['the faults shown beside the editor have', faultStates],
    ['the warning and error messages have', () => MESSAGE_STATES]
  ] as const) {
    test(`${name} no accessibility violations in the ${theme} theme`, async ({ twin }) => {
      expect(await scanAll(twin, statesOf(), theme)).toEqual([])
    })
  }
}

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
