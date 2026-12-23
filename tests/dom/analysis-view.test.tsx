// The analysis view counts the open project's plugins, their method overrides and the methods
// two plugins override, and rescans on request.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AnalysisView } from '../../src/renderer/src/components/analysis/AnalysisView'
import { useProjectStore } from '../../src/renderer/src/stores'
import type { ScannedPluginHeader, SkippedPluginFile } from '../../src/shared/ipc-types'
import { createFakeApi, sampleProject } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { resetStores } from './support/reset-stores'
import { EM_DASH } from '../helpers/characters'

const header = (name: string, overrides: string[]): ScannedPluginHeader => ({
  filename: `${name}.js`,
  name,
  base: [],
  orderAfter: [],
  orderBefore: [],
  overrides
})

// The number shown under a label of the overview card: the digits that follow the label in the
// block holding both
const counter = (label: string): string => {
  const block = screen.getByText(
    (_content, element) => {
      const text = element?.textContent ?? ''
      return text.startsWith(label) && /^\d+$/.test(text.slice(label.length))
    },
    { selector: 'div' }
  )
  return block.textContent.slice(label.length)
}

function setUp(): void {
  resetStores()
  vi.stubGlobal('api', createFakeApi())
}

/**
Opens the sample project and runs the scan through `scanHeaders`, then shows the view
*/
async function renderScanned(scanHeaders: Window['api']['plugin']['scanHeaders']): Promise<void> {
  vi.stubGlobal('api', createFakeApi({ plugin: { scanHeaders } }))
  act(() => {
    useProjectStore.getState().setProject(sampleProject())
  })
  await act(async () => useProjectStore.getState().scanDependencies())
  render(<AnalysisView />)
}

/**
Shows the view over a scan that read one plugin, with nothing to report, and could not read `skipped`
*/
async function renderWithoutFiles(skipped: SkippedPluginFile[]): Promise<void> {
  const scanHeaders = vi.fn<Window['api']['plugin']['scanHeaders']>()
  await renderScanned(scanHeaders.mockResolvedValue({ headers: [header('Alpha', [])], skipped }))
}

describe('analysis view', () => {
  beforeEach(setUp)

  afterEach(unstubGlobals)

  it('with no project open it says so', () => {
    render(<AnalysisView />)

    expect(screen.getByText('No project loaded')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Plugin Analysis' })).not.toBeInTheDocument()
  })

  it('counts plugins, overrides and a method two plugins override, and Rescan scans again', async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    const scanHeaders = vi.fn<Window['api']['plugin']['scanHeaders']>().mockResolvedValue({
      headers: [
        header('Alpha', ['Scene_Map.prototype.update']),
        header('Beta', ['Scene_Map.prototype.update'])
      ],
      skipped: []
    })
    await renderScanned(scanHeaders)

    expect(screen.getByRole('heading', { name: 'Plugin Analysis' })).toBeInTheDocument()
    expect([counter('Plugins'), counter('Overrides'), counter('Conflicts')]).toStrictEqual([
      '2',
      '2',
      '1'
    ])
    expect(scanHeaders).toHaveBeenCalledTimes(1)

    const rescan = screen.getByRole('button', { name: 'Rescan' })
    await user.click(rescan)
    await waitFor(() => {
      expect(rescan).toBeEnabled()
    })

    // Both scans read the open project's folder
    expect(scanHeaders.mock.calls).toStrictEqual([['/project'], ['/project']])
  })
})

describe('analysis view: what the scan could not read', () => {
  beforeEach(setUp)

  afterEach(unstubGlobals)

  it('names each plugin file the scan could not read, and never says no conflicts without them', async () => {
    expect.hasAssertions()

    await renderWithoutFiles([
      { filename: 'Latin1.js', reason: 'not UTF-8' },
      { filename: 'x.js', reason: 'not a file' }
    ])

    expect(screen.getByText(`Latin1.js ${EM_DASH} not UTF-8`)).toBeInTheDocument()
    expect(screen.getByText(`x.js ${EM_DASH} not a file`)).toBeInTheDocument()
    expect(screen.getByText('No conflicts among the plugins read')).toBeInTheDocument()
    expect(
      screen.getByText('2 plugin files could not be read and were not checked for conflicts')
    ).toBeInTheDocument()
    expect(screen.queryByText('No conflicts detected')).not.toBeInTheDocument()
  })

  it('says no dependency issues only of the plugins read while a file could not be read', async () => {
    expect.hasAssertions()

    await renderWithoutFiles([{ filename: 'Latin1.js', reason: 'not UTF-8' }])

    expect(screen.getByText('No dependency issues among the plugins read')).toBeInTheDocument()
    expect(screen.queryByText('No dependency issues')).not.toBeInTheDocument()
  })

  it('says the scan failed and shows no report when the scan is refused', async () => {
    expect.hasAssertions()

    await renderScanned(
      vi
        .fn<Window['api']['plugin']['scanHeaders']>()
        .mockRejectedValue(new Error('EACCES: permission denied'))
    )

    expect(
      screen.getByText(
        "The project's plugins could not be scanned; no claim about dependencies or conflicts."
      )
    ).toBeInTheDocument()
    expect(screen.getByText('EACCES: permission denied')).toBeInTheDocument()
    expect(screen.queryByText('Dependency Issues')).not.toBeInTheDocument()
    expect(screen.queryByText('No conflicts detected')).not.toBeInTheDocument()
  })
})
