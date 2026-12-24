// The status bar: the open project and plugin, a brief "Saved" when the plugin's changes are
// saved, and the project's dependency check with a dialog listing its issues.
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StatusBar } from '../../src/renderer/src/components/layout/StatusBar'
import { usePluginStore, useProjectStore } from '../../src/renderer/src/stores'
import { createEmptyPlugin } from '../../src/renderer/src/types/plugin'
import type { ScannedPluginHeader, SkippedPluginFile } from '../../src/shared/ipc-types'
import { createFakeApi, sampleProject } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { resetStores } from './support/reset-stores'
import { EM_DASH } from '../helpers/characters'

const header = (name: string, base: string[] = []): ScannedPluginHeader => ({
  filename: `${name}.js`,
  name,
  base,
  orderAfter: [],
  orderBefore: [],
  overrides: []
})

/**
Opens the sample project and runs the dependency check over `headers`, with `skipped` the files
the scan could not read.
*/
async function openProject(
  headers: ScannedPluginHeader[],
  skipped: SkippedPluginFile[] = []
): Promise<void> {
  vi.stubGlobal(
    'api',
    createFakeApi({
      plugin: {
        scanHeaders: vi
          .fn<Window['api']['plugin']['scanHeaders']>()
          .mockResolvedValue({ headers, skipped })
      }
    })
  )
  act(() => {
    useProjectStore.getState().setProject(sampleProject())
  })
  await act(async () => useProjectStore.getState().scanDependencies())

  expect(globalThis.api.plugin.scanHeaders).toHaveBeenCalledWith('/project')
}

/**
Opens a saved tab named Alpha.
*/
function openTab(): ReturnType<typeof createEmptyPlugin> {
  const plugin = createEmptyPlugin()
  const named = { ...plugin, meta: { ...plugin.meta, name: 'Alpha' } }
  act(() => {
    usePluginStore.getState().openPlugin(named)
  })
  return named
}

function setUp(): void {
  resetStores()
  vi.stubGlobal('api', createFakeApi())
  vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
}

describe('status bar', () => {
  beforeEach(setUp)

  afterEach(unstubGlobals)

  it('names the open project once one is open', async () => {
    expect.hasAssertions()

    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)

    expect(screen.getByText('No project loaded')).toBeInTheDocument()

    await openProject([])

    expect(screen.getByText('Project: Sample Game')).toBeInTheDocument()
    expect(screen.queryByText('No project loaded')).not.toBeInTheDocument()
  })

  it('names the plugin and marks it modified while it has unsaved changes', () => {
    openTab()
    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)

    expect(screen.getByText('Plugin: Alpha')).toBeInTheDocument()
    expect(screen.queryByText('(modified)')).not.toBeInTheDocument()

    act(() => {
      usePluginStore.getState().updateMeta({ description: 'Edited' })
    })

    expect(screen.getByText('(modified)')).toBeInTheDocument()
  })

  it('shows Saved and the file once the changes are saved', () => {
    const plugin = openTab()
    act(() => {
      usePluginStore.getState().updateMeta({ description: 'Edited' })
    })
    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)

    expect(screen.queryByText('Saved')).not.toBeInTheDocument()

    const path = '/project/js/plugins/Alpha.js'
    act(() => {
      usePluginStore
        .getState()
        .recordSaves([
          { id: plugin.id, saved: usePluginStore.getState().plugin, path, sha256: '0', written: '' }
        ])
    })

    expect(screen.queryByText('(modified)')).not.toBeInTheDocument()
    expect(screen.getByText('Saved')).toBeInTheDocument()
    expect(screen.getByText(path)).toBeInTheDocument()
  })

  it('a project whose plugins all find what they need reports it', async () => {
    expect.hasAssertions()

    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)
    await openProject([header('Alpha'), header('Beta', ['Alpha'])])

    expect(screen.getByRole('button', { name: 'Dependencies OK' })).toBeInTheDocument()
  })

  it('a project with two dependency issues counts them and lists both on click', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)
    await openProject([header('Alpha', ['Gamma']), header('Beta', ['Delta'])])
    await user.click(screen.getByRole('button', { name: '2 dependency issues' }))
    const dialog = await screen.findByRole('dialog', { name: 'Dependency Issues' })

    expect(within(dialog).getByText('2 issues found in project plugins')).toBeInTheDocument()
    expect(
      within(dialog).getByText('"Alpha" requires "Gamma" but it was not found in the project')
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText('"Beta" requires "Delta" but it was not found in the project')
    ).toBeInTheDocument()
  })

  it('a project with a warning and no error counts it and lists it on click', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)
    await openProject([header('Beta', ['Alpha']), header('Alpha')])
    await user.click(screen.getByRole('button', { name: '1 dependency issue' }))
    const dialog = await screen.findByRole('dialog', { name: 'Dependency Issues' })

    expect(within(dialog).getByText('1 issue found in project plugins')).toBeInTheDocument()
    expect(
      within(dialog).getByText('"Beta" depends on "Alpha" but loads before it')
    ).toBeInTheDocument()
  })
})

const edit = (): void => {
  act(() => {
    usePluginStore.getState().updateMeta({ description: 'Edited' })
  })
}

describe('status bar: Saved is said of a save only', () => {
  beforeEach(setUp)

  afterEach(unstubGlobals)

  it('leaving a plugin with unsaved changes for a saved one says nothing', () => {
    const saved = openTab()
    openTab()
    edit()
    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)

    expect(screen.getByText('(modified)')).toBeInTheDocument()

    act(() => {
      usePluginStore.getState().setActivePlugin(saved.id)
    })

    expect(screen.queryByText('(modified)')).not.toBeInTheDocument()
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
  })

  it('an edit right after a save takes it away', () => {
    const { id } = openTab()
    edit()
    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)
    act(() => {
      const { plugin, recordSaves } = usePluginStore.getState()
      recordSaves([{ id, saved: plugin, path: '/Alpha.js', sha256: '0', written: '' }])
    })

    expect(screen.getByText('Saved')).toBeInTheDocument()

    act(() => {
      usePluginStore.getState().updateMeta({ description: 'Edited again' })
    })

    expect(screen.getByText('(modified)')).toBeInTheDocument()
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
  })
})

describe('status bar: with no plugin open', () => {
  beforeEach(setUp)

  afterEach(unstubGlobals)

  it('names no plugin when the app starts with none', () => {
    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)

    expect(screen.getByText('No project loaded')).toBeInTheDocument()
    expect(screen.queryByText(/^Plugin:/)).not.toBeInTheDocument()
  })

  it('names no plugin once the last one is closed, with a project open', async () => {
    expect.hasAssertions()

    const { id } = openTab()
    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)
    await openProject([])

    expect(screen.getByText('Plugin: Alpha')).toBeInTheDocument()

    act(() => {
      usePluginStore.getState().closePlugin(id)
    })

    expect(screen.getByText('Project: Sample Game')).toBeInTheDocument()
    expect(screen.queryByText(/^Plugin:/)).not.toBeInTheDocument()
  })
})

describe('status bar: with a plugin open and none shown', () => {
  beforeEach(setUp)

  afterEach(unstubGlobals)

  it('names no plugin', () => {
    usePluginStore.getState().openPlugin(createEmptyPlugin(), { activate: false })
    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)

    expect(screen.queryByText(/^Plugin:/)).not.toBeInTheDocument()
  })
})

describe('status bar: the plugin files the scan could not read', () => {
  beforeEach(setUp)

  afterEach(unstubGlobals)

  it('counts the plugin files the scan could not read and lists each with its reason on click', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)
    await openProject(
      [header('Alpha')],
      [
        { filename: 'Latin1.js', reason: 'not UTF-8' },
        { filename: 'Locked.js', reason: 'could not be read' }
      ]
    )

    // The bar is one line: it counts the files and names none of them
    expect(screen.queryByText(`Latin1.js ${EM_DASH} not UTF-8`)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '2 plugins not read' }))
    const dialog = await screen.findByRole('dialog', { name: 'Plugins Not Read' })

    expect(within(dialog).getByText(`Latin1.js ${EM_DASH} not UTF-8`)).toBeInTheDocument()
    expect(within(dialog).getByText(`Locked.js ${EM_DASH} could not be read`)).toBeInTheDocument()
  })

  it('counts fifty plugin files the scan could not read and lists all fifty on click', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)
    const skipped = Array.from({ length: 50 }, (_, index) => ({
      filename: `Plugin${String(index)}.js`,
      reason: 'not UTF-8'
    }))
    await openProject([header('Alpha')], skipped)
    await user.click(screen.getByRole('button', { name: '50 plugins not read' }))
    const dialog = await screen.findByRole('dialog', { name: 'Plugins Not Read' })

    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toStrictEqual(skipped.map((file) => `${file.filename} ${EM_DASH} ${file.reason}`))
  })
})
