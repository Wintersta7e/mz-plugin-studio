// The analysis view counts the open project's plugins, their method overrides and the methods
// two plugins override, and rescans on request.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AnalysisView } from '../../src/renderer/src/components/analysis/AnalysisView'
import { useProjectStore, useToastStore } from '../../src/renderer/src/stores'
import type { ScannedPluginHeader, SkippedPluginFile } from '../../src/shared/ipc-types'
import { createFakeApi, sampleProject } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { resetStores } from './support/reset-stores'
import { EM_DASH, RIGHT_ARROW } from '../helpers/characters'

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

const toasts = (): string[][] =>
  useToastStore.getState().toasts.map(({ type, message }) => [type, message])

function setUp(): void {
  resetStores()
  vi.stubGlobal('api', createFakeApi())
}

/**
Opens the sample project and runs the scan through `scanHeaders`, then shows the view
*/
async function renderScanned(
  scanHeaders: Window['api']['plugin']['scanHeaders'],
  api: Parameters<typeof createFakeApi>[0] = {}
): Promise<void> {
  vi.stubGlobal('api', createFakeApi({ ...api, plugin: { ...api.plugin, scanHeaders } }))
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

  it('says of a needed plugin that its file could not be read, and never that it is missing', async () => {
    expect.hasAssertions()

    const saveFile = vi.fn<Window['api']['dialog']['saveFile']>().mockResolvedValue('report.md')
    const saveToPath = vi
      .fn<Window['api']['plugin']['saveToPath']>()
      .mockResolvedValue({ success: true, path: 'report.md', sha256: '' })
    await renderScanned(
      vi.fn<Window['api']['plugin']['scanHeaders']>().mockResolvedValue({
        headers: [{ ...header('Alpha', []), base: ['Latin1'] }],
        skipped: [{ filename: 'Latin1.js', reason: 'not UTF-8' }]
      }),
      { dialog: { saveFile }, plugin: { saveToPath } }
    )
    await userEvent.click(screen.getByRole('button', { name: 'Export report' }))
    await waitFor(() => {
      expect(saveToPath).toHaveBeenCalledTimes(1)
    })
    const finding = '"Alpha" requires "Latin1" but Latin1.js could not be read'

    expect(screen.getByText(finding)).toBeInTheDocument()
    expect(saveToPath.mock.calls[0]?.[1]).toContain(`- **warning** ${finding}\n`)
    expect(screen.queryByText(/not found in the project/)).not.toBeInTheDocument()
    expect(saveToPath.mock.calls[0]?.[1]).not.toContain('not found in the project')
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

describe('analysis view: the report as a file', () => {
  const saveFile = vi.fn<Window['api']['dialog']['saveFile']>()
  const saveToPath = vi.fn<Window['api']['plugin']['saveToPath']>()

  /**
  Shows the view over a scan with one conflict, one missing plugin and one file not read
  */
  async function renderFindings(): Promise<void> {
    const scanHeaders = vi.fn<Window['api']['plugin']['scanHeaders']>().mockResolvedValue({
      headers: [
        { ...header('Alpha', ['Scene_Map.prototype.update']), base: ['Core'] },
        header('Beta', ['Scene_Map.prototype.update'])
      ],
      skipped: [{ filename: 'Latin1.js', reason: 'not UTF-8' }]
    })
    await renderScanned(scanHeaders, { dialog: { saveFile }, plugin: { saveToPath } })
  }

  beforeEach(() => {
    setUp()
    saveFile.mockReset().mockResolvedValue('out/report.md')
    saveToPath.mockReset().mockResolvedValue({ success: true, path: 'out/report.md', sha256: '' })
  })

  afterEach(unstubGlobals)

  it('writes the findings it shows to the file chosen in the save dialog', async () => {
    expect.hasAssertions()

    await renderFindings()
    await userEvent.click(screen.getByRole('button', { name: 'Export report' }))
    await waitFor(() => {
      expect(toasts()).toStrictEqual([['success', 'Analysis report exported to out/report.md']])
    })

    expect(saveFile.mock.calls).toStrictEqual([
      [
        {
          defaultPath: 'plugin-analysis.md',
          filters: [{ name: 'Markdown Files', extensions: ['md'] }]
        }
      ]
    ])
    expect(saveToPath.mock.calls).toStrictEqual([['out/report.md', expect.any(String)]])
  })

  it('gives the file the texts the view shows and the counts, but not where the project is', async () => {
    expect.hasAssertions()

    await renderFindings()
    await userEvent.click(screen.getByRole('button', { name: 'Export report' }))
    await waitFor(() => {
      expect(saveToPath).toHaveBeenCalledTimes(1)
    })
    const text = saveToPath.mock.calls[0]?.[1] ?? ''
    const findings = [
      'Scene_Map.prototype.update',
      `Alpha ${RIGHT_ARROW} Beta`,
      '"Alpha" requires "Core" but it was not found in the project',
      `Latin1.js ${EM_DASH} not UTF-8`,
      '1 plugin file could not be read and was not checked for conflicts'
    ]

    expect(findings.filter((each) => screen.queryByText(each) === null)).toStrictEqual([])
    expect(findings.filter((each) => !text.includes(each))).toStrictEqual([])
    expect(text).toContain('- Plugins scanned: 2\n- Plugin files not read: 1\n')
    expect(text).not.toContain('/project')
  })

  it('writes and says nothing when the save dialog is cancelled', async () => {
    expect.hasAssertions()

    saveFile.mockResolvedValue(null)
    await renderFindings()
    await userEvent.click(screen.getByRole('button', { name: 'Export report' }))
    await waitFor(() => {
      expect(saveFile).toHaveBeenCalledTimes(1)
    })

    expect(saveToPath).not.toHaveBeenCalled()
    expect(toasts()).toStrictEqual([])
  })

  it('offers no report of a scan that failed', async () => {
    expect.hasAssertions()

    await renderScanned(
      vi.fn<Window['api']['plugin']['scanHeaders']>().mockRejectedValue(new Error('EACCES'))
    )

    expect(screen.getByRole('button', { name: 'Export report' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Rescan' })).toBeEnabled()
  })
})
