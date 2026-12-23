// The keyboard shortcuts dialog lists every shortcut the app handles.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ShortcutsDialog } from '../../src/renderer/src/components/settings/ShortcutsDialog'
import { keyedCommands, keyLabel } from '../../src/renderer/src/lib/shortcuts'

describe('keyboard shortcuts dialog', () => {
  it('shows one row per shortcut', () => {
    render(<ShortcutsDialog open onOpenChange={vi.fn<(isOpen: boolean) => void>()} />)
    const dialog = screen.getByRole('dialog', { name: 'Keyboard Shortcuts' })
    const keys = within(dialog)
      .getAllByText((_content, element) => element?.tagName === 'KBD')
      .map((key) => key.textContent)
    const keyed = keyedCommands()
    process.stdout.write(`shortcuts ${String(keyed.length)}, rows ${String(keys.length)}\n`)

    expect(keyed.length).toBeGreaterThan(0)
    expect(keys.toSorted((a, b) => a.localeCompare(b))).toStrictEqual(
      keyed.map(({ key }) => keyLabel(key)).toSorted((a, b) => a.localeCompare(b))
    )

    for (const shortcut of keyed) {
      expect(within(dialog).getByText(shortcut.description)).toBeInTheDocument()
    }
  })

  it('lists the commands under their category, Help last', () => {
    render(<ShortcutsDialog open onOpenChange={vi.fn<(isOpen: boolean) => void>()} />)
    const headings = screen.getAllByRole('heading', { level: 3 })

    expect(headings.map((heading) => heading.textContent)).toStrictEqual([
      'File',
      'Edit',
      'View',
      'Navigation',
      'Help'
    ])
  })

  it('closing it reports the dialog closed', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    const onOpenChange = vi.fn<(isOpen: boolean) => void>()
    render(<ShortcutsDialog open onOpenChange={onOpenChange} />)
    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(onOpenChange).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
