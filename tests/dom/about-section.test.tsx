// The About tab in Settings: what it says of the app, and the licenses it opens, by keyboard. The
// texts come from the app's own list.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsDialog } from '../../src/renderer/src/components/settings/SettingsDialog'
import { ABOUT_COPY, licenseSearchText } from '../../src/renderer/src/lib/about-copy'
import type { LicenseTexts } from '../../src/shared/ipc-types'
import { createFakeApi } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { resetStores } from './support/reset-stores'

const TEXTS: LicenseTexts = {
  app: 'My license',
  thirdParty: '# Others\n\nlist\n\n### one\n\n````text\n<img src="x" alt="drawn"> as is\n````\n'
}

const licenseTexts = vi.fn<Window['api']['about']['licenseTexts']>()

function prepare(): void {
  resetStores()
  licenseTexts.mockReset()
  licenseTexts.mockResolvedValue(TEXTS)
  vi.stubGlobal('api', createFakeApi({ about: { licenseTexts } }))
  vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
}

const opener = (): HTMLElement => screen.getByRole('button', { name: ABOUT_COPY.readLicenses })
const licenses = (): HTMLElement => screen.getByRole('dialog', { name: ABOUT_COPY.licensesTitle })
const shownTitles = (): string[] =>
  within(licenses())
    .queryAllByRole('heading', { level: 3 })
    .map((heading) => heading.textContent)

function openAbout(): ReturnType<typeof userEvent.setup> {
  render(
    <SettingsDialog open initialTab="about" onOpenChange={vi.fn<(isOpen: boolean) => void>()} />
  )
  return userEvent.setup()
}

/**
Settings on the About tab with the licenses opened from the keyboard, once main has answered
*/
async function openLicenses(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = openAbout()
  act(() => {
    opener().focus()
  })
  await user.keyboard('{Enter}')
  await waitFor(() => {
    expect(within(licenses()).getByRole('status')).not.toHaveTextContent(ABOUT_COPY.loading)
  })
  return user
}

describe('the About tab', () => {
  beforeEach(prepare)

  afterEach(unstubGlobals)

  it('says which version this is, whose it is and under which terms, and asks main nothing', () => {
    openAbout()
    const tab = screen.getByRole('tabpanel', { name: ABOUT_COPY.tab })
    const { name, copyright, license, privacy, trademark } = ABOUT_COPY

    for (const text of [name, 'Version 0.0.0-test', copyright, license, privacy, trademark]) {
      expect(within(tab).getByText(text)).toBeInTheDocument()
    }

    expect(licenseTexts).not.toHaveBeenCalled()
  })

  it('shows the license files as plain text, with the focus in the search', async () => {
    expect.hasAssertions()

    await openLicenses()

    expect(shownTitles()).toStrictEqual([ABOUT_COPY.name, 'Others', 'one'])
    expect(screen.getByText('<img src="x" alt="drawn"> as is')).toBeInTheDocument()
    expect(screen.queryByAltText('drawn')).not.toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: ABOUT_COPY.search })).toHaveFocus()
    expect(licenseTexts.mock.calls).toStrictEqual([[]])
  })

  it('narrows the entries to a search and says how many it found', async () => {
    expect.hasAssertions()

    const user = await openLicenses()
    const status = within(licenses()).getByRole('status')
    await user.keyboard(' AS is')

    expect(shownTitles()).toStrictEqual(['one'])
    expect(status).toHaveTextContent(licenseSearchText('AS is', 1, 3))

    await user.clear(screen.getByRole('searchbox'))

    expect(shownTitles()).toHaveLength(3)
    expect(status).toBeEmptyDOMElement()
  })

  it('says so when a search finds nothing', async () => {
    expect.hasAssertions()

    const user = await openLicenses()
    await user.keyboard('island')

    expect(shownTitles()).toStrictEqual([])
    expect(within(licenses()).getByRole('status')).toHaveTextContent(
      licenseSearchText('island', 0, 3)
    )
  })

  it('says why when main could not read the files', async () => {
    expect.hasAssertions()

    licenseTexts.mockRejectedValue(
      new Error("Error invoking remote method 'about:license-texts': Error: They are missing.")
    )
    await openLicenses()

    expect(within(licenses()).getByRole('status')).toHaveTextContent(/^They are missing\.$/)
    expect(shownTitles()).toStrictEqual([])
  })

  it('closes on Escape the licenses alone and gives the focus back to their button', async () => {
    expect.hasAssertions()

    const user = await openLicenses()
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('dialog', { name: ABOUT_COPY.licensesTitle })).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument()

    await waitFor(() => {
      expect(opener()).toHaveFocus()
    })
  })

  it('drops an answer that comes after the licenses were closed', async () => {
    expect.hasAssertions()

    const late = Promise.withResolvers<LicenseTexts>()
    licenseTexts.mockReturnValueOnce(late.promise)
    const user = openAbout()
    await user.click(opener())

    expect(within(licenses()).getByRole('status')).toHaveTextContent(ABOUT_COPY.loading)

    await user.keyboard('{Escape}')
    await act(async () => {
      late.resolve(TEXTS)
      await late.promise
    })

    expect(screen.queryByRole('dialog', { name: ABOUT_COPY.licensesTitle })).not.toBeInTheDocument()
  })
})
