// The menu row in the title bar: every menu and item comes from the command list, and the whole
// row works from the keyboard, with F10 as the way in.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import App from '../../src/renderer/src/App'
import { MenuRow } from '../../src/renderer/src/components/layout/MenuRow'
import {
  ariaKeyShortcuts,
  COMMAND_CATEGORIES,
  keyLabel,
  menuCommands,
  type CommandContext,
  type CommandId
} from '../../src/renderer/src/lib/shortcuts'
import { usePluginStore } from '../../src/renderer/src/stores'
import { createEmptyPlugin } from '../../src/renderer/src/types/plugin'
import { createFakeApi } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { LOAD_PREVIEW_TIMEOUT_MS, loadPreview } from './support/load-preview'
import { resetStores } from './support/reset-stores'

const EVERYTHING_OPEN: CommandContext = {
  hasPlugin: true,
  hasShownPlugin: true,
  hasProject: true
}
const NOTHING_OPEN: CommandContext = {
  hasPlugin: false,
  hasShownPlugin: false,
  hasProject: false
}

const row = (): HTMLElement => screen.getByRole('menubar', { name: 'Application menu' })
const triggers = (): HTMLElement[] => within(row()).getAllByRole('menuitem')
const trigger = (name: string): HTMLElement => within(row()).getByRole('menuitem', { name })
const openMenu = (name: string): HTMLElement => screen.getByRole('menu', { name })
const items = (menu: HTMLElement): HTMLElement[] => within(menu).getAllByRole('menuitem')

type OnCommand = (id: CommandId) => void

interface Rendered {
  user: UserEvent
  onCommand: Mock<OnCommand>
}

function renderRow(context: CommandContext = EVERYTHING_OPEN): Rendered {
  const onCommand = vi.fn<OnCommand>()
  render(
    <>
      <MenuRow onCommand={onCommand} context={context} />
      <button type="button">After the row</button>
    </>
  )
  return { user: userEvent.setup(), onCommand }
}

/**
Puts the focus on the trigger called `name`
*/
function focusTrigger(name: string): void {
  act(() => {
    trigger(name).focus()
  })
}

interface ListedItem {
  category: string
  text: string
  keys: string
  isDisabled: boolean
}

/**
Opens each menu once and gives its items, in the order they show
*/
async function listItems(user: UserEvent): Promise<ListedItem[]> {
  const listed: ListedItem[] = []
  for (const category of COMMAND_CATEGORIES) {
    await user.click(trigger(category))
    const shown = items(openMenu(category))
    listed.push(
      ...shown.map((item) => ({
        category,
        text: item.textContent,
        keys: item.getAttribute('aria-keyshortcuts') ?? '',
        isDisabled: item.getAttribute('aria-disabled') === 'true'
      }))
    )
    await user.keyboard('{Escape}')
  }
  return listed
}

const IN_MENUS = COMMAND_CATEGORIES.flatMap((category) => menuCommands(category))

/**
The ids of the commands the menus let run
*/
async function offeredIds(user: UserEvent): Promise<string[]> {
  const listed = await listItems(user)
  return IN_MENUS.filter((_command, index) => listed[index]?.isDisabled === false).map(
    ({ id }) => id
  )
}

describe('the menus', () => {
  it('there is one per category of the command list, each on a button that says so', async () => {
    expect.hasAssertions()

    const { user } = renderRow()

    expect(triggers().map((button) => button.textContent)).toStrictEqual([...COMMAND_CATEGORIES])

    for (const button of triggers()) {
      expect(button.tagName).toBe('BUTTON')
      expect(button).toHaveAttribute('aria-haspopup', 'menu')
      expect(button).toHaveAttribute('aria-expanded', 'false')
    }
    await user.click(trigger('View'))

    expect(trigger('View')).toHaveAttribute('aria-expanded', 'true')
  })

  it('they hold the commands in list order, each with its key', async () => {
    expect.hasAssertions()

    const { user } = renderRow()
    const listed = await listItems(user)

    expect(listed.map(({ category, text, keys }) => ({ category, text, keys }))).toStrictEqual(
      IN_MENUS.map(({ category, description, key }) => ({
        category,
        text: `${description}${key === null ? '' : keyLabel(key)}`,
        keys: key === null ? '' : ariaKeyShortcuts(key)
      }))
    )

    await user.click(trigger('File'))
    const names = menuCommands('File').map(({ description }) => description)

    expect(names.map((name) => screen.getByRole('menuitem', { name }))).toStrictEqual(
      items(openMenu('File'))
    )
  })

  it('with nothing open, only commands that need no plugin and no project can run', async () => {
    expect.hasAssertions()

    const { user, onCommand } = renderRow(NOTHING_OPEN)
    const offered = await offeredIds(user)

    expect(offered).toStrictEqual([
      'new-plugin',
      'new-from-template',
      'open-project',
      'open-settings',
      'zoom-in',
      'zoom-out',
      'zoom-reset',
      'show-shortcuts'
    ])

    // A menu with nothing to run still opens, and Escape still leaves it
    focusTrigger('Edit')
    await user.keyboard('{Enter}{Enter}')

    expect(openMenu('Edit')).toBeInTheDocument()

    await user.keyboard('{Escape}')

    expect(trigger('Edit')).toHaveFocus()
    expect(onCommand).not.toHaveBeenCalled()
  })
})

describe('the menu row with a plugin open and none shown', () => {
  it('offers to save all, and nothing that acts on the plugin shown', async () => {
    expect.assertions(1)

    const { user } = renderRow({ ...NOTHING_OPEN, hasPlugin: true })
    const offered = await offeredIds(user)

    expect(offered).toStrictEqual([
      'new-plugin',
      'new-from-template',
      'open-project',
      'save-all',
      'open-settings',
      'zoom-in',
      'zoom-out',
      'zoom-reset',
      'show-shortcuts'
    ])
  })
})

describe('the menu row from the keyboard', () => {
  it('left and right move between the menus, round the ends, also with one open', async () => {
    expect.hasAssertions()

    const { user } = renderRow()
    focusTrigger('File')
    await user.keyboard('{ArrowRight}')

    expect(trigger('Edit')).toHaveFocus()

    await user.keyboard('{ArrowLeft}{ArrowLeft}')

    expect(trigger('Help')).toHaveFocus()

    await user.keyboard('{Enter}{ArrowRight}')

    expect(openMenu('File')).toBeInTheDocument()
    expect(screen.getAllByRole('menu')).toHaveLength(1)
  })

  it.each([
    ['Enter', '{Enter}'],
    ['Space', ' '],
    ['Down', '{ArrowDown}']
  ])('%s opens a menu on its first item', async (_name, key) => {
    expect.hasAssertions()

    const { user, onCommand } = renderRow()
    focusTrigger('Edit')
    await user.keyboard(key)

    expect(items(openMenu('Edit')).at(0)).toHaveFocus()
    expect(onCommand).not.toHaveBeenCalled()
  })

  it('up and down move through a menu, and Enter runs the item and closes the menu', async () => {
    expect.hasAssertions()

    const { user, onCommand } = renderRow()
    focusTrigger('File')
    await user.keyboard('{Enter}{ArrowDown}{ArrowDown}{ArrowUp}')

    expect(within(openMenu('File')).getByRole('menuitem', { name: 'New plugin' })).toHaveFocus()

    await user.keyboard('{Enter}')

    expect(onCommand.mock.calls).toStrictEqual([['new-plugin']])
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger('File')).toHaveFocus()
  })

  it('a command that moves the focus keeps it', async () => {
    expect.hasAssertions()

    const { user, onCommand } = renderRow()
    const target = screen.getByRole('button', { name: 'After the row' })
    onCommand.mockImplementation(() => {
      target.focus()
    })
    await user.click(trigger('File'))
    await user.click(within(openMenu('File')).getByRole('menuitem', { name: 'Close plugin' }))

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(target).toHaveFocus()
  })

  it('escape closes the menu and goes back to its trigger, and Tab leaves the row', async () => {
    expect.hasAssertions()

    const { user, onCommand } = renderRow()
    focusTrigger('View')
    await user.keyboard('{Enter}{Escape}')

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger('View')).toHaveFocus()

    await user.tab()

    expect(screen.getByRole('button', { name: 'After the row' })).toHaveFocus()
    expect(onCommand).not.toHaveBeenCalled()
  })
})

/**
Presses F10 on `target`, and says whether the app left the key to the browser
*/
const isF10Ignored = (target: Element): boolean =>
  fireEvent.keyDown(target, { key: 'F10', code: 'F10' })

// Each case renders the whole app, which takes seconds on a cold start
describe('the menu row in the app', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(() => {
    resetStores()
    // The build defines this; the status bar shows it.
    vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
    vi.stubGlobal('api', createFakeApi())
  })

  afterEach(unstubGlobals)

  it('f10 goes to the first menu, also from the code editor', () => {
    render(<App />)

    expect(isF10Ignored(document.body)).toBe(false)
    expect(trigger('File')).toHaveFocus()

    const editor = document.createElement('div')
    editor.className = 'monaco-editor'
    const input = document.createElement('textarea')
    editor.append(input)
    document.body.append(editor)
    act(() => {
      input.focus()
    })

    expect(isF10Ignored(input)).toBe(false)
    expect(trigger('File')).toHaveFocus()

    editor.remove()
  })

  it('f10 leaves an open menu and an open dialog alone', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    await user.click(trigger('Help'))
    await user.keyboard('{ArrowDown}')
    const item = screen.getByRole('menuitem', { name: 'Show keyboard shortcuts' })

    expect(isF10Ignored(item)).toBe(false)
    expect(item).toHaveFocus()

    await user.keyboard('{Enter}')
    const dialog = screen.getByRole('dialog', { name: 'Keyboard Shortcuts' })

    const close = within(dialog).getByRole('button', { name: 'Close' })

    expect(close).toHaveFocus()

    expect(isF10Ignored(close)).toBe(false)
    expect(close).toHaveFocus()
  })

  it('save can be chosen once a plugin is open', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    await user.click(trigger('File'))

    expect(screen.getByRole('menuitem', { name: 'Save / Export plugin' })).toHaveAttribute(
      'aria-disabled',
      'true'
    )

    act(() => {
      usePluginStore.getState().openPlugin(createEmptyPlugin())
      usePluginStore.getState().updateMeta({ name: 'Edited' })
    })

    expect(screen.getByRole('menuitem', { name: 'Save / Export plugin' })).not.toHaveAttribute(
      'aria-disabled'
    )
  })
})
