// Closing a dialog gives the focus back to what opened it, whichever way it was opened, so the next
// Tab goes on from there and not from the top of the window.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import { useProjectStore } from '../../src/renderer/src/stores'
import { createFakeApi, sampleProject } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { resetStores } from './support/reset-stores'

const SETTINGS = 'Settings'
const SHORTCUTS = 'Keyboard Shortcuts'
const F1 = { key: 'F1', code: 'F1' }

const button = (name: string): HTMLElement => screen.getByRole('button', { name })

/**
Closes the open dialog called `name` with Escape and waits until `target` has the focus
*/
async function closesOnto(user: UserEvent, name: string, target: HTMLElement): Promise<void> {
  expect(screen.getByRole('dialog', { name })).toBeInTheDocument()
  expect(target).not.toHaveFocus()

  await user.keyboard('{Escape}')

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  // The dialog hands the focus back in a task after it is gone
  await waitFor(() => {
    expect(target).toHaveFocus()
  })
}

// Each case renders the whole app, which takes seconds on a cold start
describe('closing a dialog', { timeout: 30_000 }, () => {
  beforeEach(() => {
    resetStores()
    // The build defines this; the status bar shows it.
    vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
    vi.stubGlobal('api', createFakeApi())
  })

  afterEach(unstubGlobals)

  it.each([
    [SETTINGS, { key: ',', code: 'Comma', ctrlKey: true }],
    [SHORTCUTS, F1]
  ])('%s, opened with its key, gives the focus back to where it was', async (name, key) => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    const before = button('New Plugin')
    act(() => {
      before.focus()
    })
    fireEvent.keyDown(before, key)
    await closesOnto(user, name, before)
  })

  it.each([
    [SETTINGS, 'View', 'Open settings'],
    [SHORTCUTS, 'Help', 'Show keyboard shortcuts']
  ])('%s, opened from the menus, gives the focus to its menu', async (name, menu, item) => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    const trigger = screen.getByRole('menuitem', { name: menu })
    await user.click(trigger)
    await user.click(screen.getByRole('menuitem', { name: item }))
    await closesOnto(user, name, trigger)
  })

  it.each([SETTINGS, SHORTCUTS])('%s gives the focus back to its sidebar button', async (name) => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    const opener = button(name)
    await user.click(opener)
    await closesOnto(user, name, opener)
  })

  it('a list opened from the status bar gives the focus back to its count', async () => {
    expect.hasAssertions()

    useProjectStore.setState({
      project: sampleProject(),
      scanSkipped: [{ filename: 'Latin1.js', reason: 'not UTF-8' }]
    })
    const user = userEvent.setup()
    render(<App />)
    const count = button('1 plugin not read')
    await user.click(count)
    await closesOnto(user, 'Plugins Not Read', count)
  })

  it('the main view takes the focus when what opened the dialog is gone', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    const view = screen.getByRole('main')
    const opener = document.createElement('button')
    document.body.append(opener)
    act(() => {
      opener.focus()
    })
    fireEvent.keyDown(opener, F1)
    opener.remove()
    await closesOnto(user, SHORTCUTS, view)
  })

  it('with nothing focused before, nothing is focused after', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<App />)
    fireEvent.keyDown(document.body, F1)
    await closesOnto(user, SHORTCUTS, document.body)
  })
})
