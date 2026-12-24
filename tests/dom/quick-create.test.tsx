// A new plugin made from a code template, from the welcome screen and from the File menu: one
// unsaved plugin that holds the code, ready to be named. Leaving the dialog makes nothing.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import {
  useHistoryStore,
  usePluginStore,
  useProjectStore,
  useSettingsStore,
  useToastStore,
  useUIStore
} from '../../src/renderer/src/stores'
import { createEmptyPlugin, type PluginDefinition } from '../../src/renderer/src/types/plugin'
import { createFakeApi, sampleProject } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { LOAD_PREVIEW_TIMEOUT_MS, loadPreview } from './support/load-preview'
import { resetStores } from './support/reset-stores'

// The templates used here, each with the one field that has no default
const SOUND = 'Sound Effect Player'
const COMMAND = 'Basic Plugin Command'
const REQUIRED_FIELD = { [SOUND]: /SE Filename/, [COMMAND]: /Command Name/ }

const card = (): HTMLElement => screen.getByRole('button', { name: /^New from template/ })
const fileMenu = (): HTMLElement => screen.getByRole('menuitem', { name: 'File' })
const nameField = (): HTMLElement => screen.getByRole('textbox', { name: 'Plugin Name' })
const openPlugins = (): readonly PluginDefinition[] => usePluginStore.getState().openPlugins

async function openFromCard(user: UserEvent): Promise<HTMLElement> {
  const opener = card()
  await user.click(opener)
  return opener
}

async function openFromMenu(user: UserEvent): Promise<HTMLElement> {
  const opener = fileMenu()
  await user.click(opener)
  await user.click(screen.getByRole('menuitem', { name: 'New from template' }))
  return opener
}

const WAYS_IN = [
  ['the welcome screen', openFromCard],
  ['the File menu', openFromMenu]
] as const

/**
The search box of the open dialog, once the dialog has put the focus there
*/
async function searchBox(): Promise<HTMLElement> {
  const search = await screen.findByPlaceholderText(/search/i, {}, { timeout: 10_000 })
  await waitFor(() => {
    expect(search).toHaveFocus()
  })
  return search
}

/**
Picks the template called `name`, inserts it, and gives the code its preview held
*/
async function insert(user: UserEvent, name: keyof typeof REQUIRED_FIELD): Promise<string> {
  await user.type(await searchBox(), name)
  await user.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }))
  await user.type(screen.getByLabelText(REQUIRED_FIELD[name]), 'cursorNine')
  await user.click(screen.getByRole('button', { name: /Copy/ }))
  const code = await navigator.clipboard.readText()
  await user.click(screen.getByRole('button', { name: /Insert Code/ }))
  return code
}

const toasts = (): string[] => useToastStore.getState().toasts.map(({ message }) => message)

function setUp(): void {
  resetStores()
  vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
  vi.stubGlobal('api', createFakeApi())
  useSettingsStore.getState().setDefaultAuthor('Example Author')
}

// Each case renders the whole app and types into the dialog, which takes seconds on a cold start
describe('a new plugin from a template', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(unstubGlobals)

  it.each(WAYS_IN)('from %s is one unsaved plugin that holds the code', async (_name, open) => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    useUIStore.getState().setActiveTab('code')
    await open(user)
    const code = await insert(user, SOUND)

    await waitFor(() => {
      expect(nameField()).toHaveFocus()
    })
    await waitFor(() => {
      expect(toasts()).toStrictEqual([`Created a plugin from ${SOUND}`])
    })

    expect(code).toContain('cursorNine')
    expect(
      openPlugins().map(({ id, customCode, meta }) => ({
        customCode,
        author: meta.author,
        isDirty: usePluginStore.getState().dirtyByPluginId[id]
      }))
    ).toStrictEqual([{ customCode: code, author: 'Example Author', isDirty: true }])
    expect(screen.getByRole('tab', { name: 'Metadata' })).toHaveAttribute('aria-selected', 'true')

    // The hand-back of the focus runs in a task of its own; the name keeps the focus after it
    await new Promise((resolve) => {
      setTimeout(resolve, 20)
    })

    expect(nameField()).toHaveFocus()
  })

  it.each(WAYS_IN)('from %s is not made when the dialog is left', async (_name, open) => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    for (const leave of [
      async () => user.keyboard('{Escape}'),
      async () => user.click(screen.getByRole('button', { name: 'Cancel' }))
    ]) {
      const opener = await open(user)
      await searchBox()
      await leave()

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

      await waitFor(() => {
        expect(opener).toHaveFocus()
      })
    }

    expect(openPlugins()).toStrictEqual([])
    expect(toasts()).toStrictEqual([])
  })
})

describe('a new plugin from a template, beside what is open', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(unstubGlobals)

  it('starts its history, so undo does not take it back', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    await openFromCard(user)
    const code = await insert(user, SOUND)
    const [plugin] = openPlugins()

    expect(useHistoryStore.getState().stacks[plugin?.id ?? '']?.past).toHaveLength(1)

    await user.keyboard('{Control>}z{/Control}')

    expect(openPlugins()).toStrictEqual([plugin])
    expect(plugin?.customCode).toBe(code)
  })

  it('names itself in its code, declares its command and shows its own editor', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    const other = createEmptyPlugin()
    act(() => {
      useProjectStore.getState().setProject(sampleProject())
      usePluginStore.getState().openPlugin({ ...other, meta: { ...other.meta, name: 'Other' } })
      useUIStore.getState().setMainView('analysis')
    })
    await openFromMenu(user)
    const code = await insert(user, COMMAND)

    await waitFor(() => {
      expect(nameField()).toHaveFocus()
    })
    const [before, made] = openPlugins()

    expect(nameField()).toHaveValue('NewPlugin')
    expect(code).toContain("registerCommand('NewPlugin'")
    expect(before).toMatchObject({ meta: { name: 'Other' }, commands: [] })
    expect(made?.commands.map(({ name }) => code.includes(`'${name}'`))).toStrictEqual([true])
  })
})
