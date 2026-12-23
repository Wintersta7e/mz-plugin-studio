// The Open Project control suggests the most recent project, so the folder dialog opens beside it.
// Behind `window.api` the picks, checks and loads reach the registered main-process handlers,
// over a fresh copy of the fixture project.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { OpenDialogReturnValue } from 'electron'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import { useProjectStore, useToastStore } from '../../src/renderer/src/stores'
import type { ProjectValidation } from '../../src/shared/ipc-types'
import type { MZProject } from '../../src/shared/types/mz'
import { createFakeApi, sampleProject } from '../helpers/fake-api'
import { registerMainHandlers } from '../helpers/fake-ipc'
import { copyFixtureProject } from '../helpers/fixture-project'
import { unstubGlobals } from './support/load-persisted'
import { LOAD_PREVIEW_TIMEOUT_MS, loadPreview } from './support/load-preview'
import { resetStores } from './support/reset-stores'

vi.mock<{ ipcMain: object }>(import('electron'), () => ({ ipcMain: {} }))

type Api = Window['api']

const NOT_A_PROJECT =
  'no RPG Maker MZ project in this folder or the two above it — choose the folder that holds data and js.'

/**
Folders the running test made, removed after it
*/
const made: string[] = []

async function removeMade(): Promise<void> {
  for (const folder of made.splice(0)) await rm(folder, { recursive: true, force: true })
}

async function fixtureCopy(): Promise<string> {
  const root = await copyFixtureProject('Synthetic Pick')
  made.push(path.dirname(root))
  return root
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

function isOpenFolderResult(
  value: unknown
): value is Awaited<ReturnType<Api['dialog']['openFolder']>> {
  if (value === null) return true
  if (!isRecord(value)) return false
  if (value['kind'] === 'project') return typeof value['root'] === 'string'
  return (
    value['kind'] === 'not-project' &&
    typeof value['picked'] === 'string' &&
    typeof value['reason'] === 'string'
  )
}

const isValidation = (value: unknown): value is ProjectValidation =>
  isRecord(value) && typeof value['valid'] === 'boolean'

// Every field a loaded project has, of the kind it has
function isProject(value: unknown): value is MZProject {
  const sample: Record<string, unknown> = { ...sampleProject() }
  return (
    isRecord(value) &&
    Object.entries(sample).every(([key, field]) => {
      const actual = value[key]
      return Array.isArray(field) ? Array.isArray(actual) : typeof actual === typeof field
    })
  )
}

/**
What main answered, once it has the shape `channel` answers with
*/
function shaped<T>(channel: string, answer: unknown, isShaped: (value: unknown) => value is T): T {
  if (!isShaped(answer)) throw new TypeError(`${channel} answered ${JSON.stringify(answer)}`)
  return answer
}

/**
`window.api` whose folder dialog, project check and project load run main's registered handlers;
the native folder dialog answers what the test queues
*/
function mainApi() {
  const showOpenDialog = vi
    .fn<(...args: unknown[]) => Promise<OpenDialogReturnValue>>()
    .mockRejectedValue(new Error('no answer queued for showOpenDialog'))
  const ipc = registerMainHandlers({ showOpenDialog })
  const api = createFakeApi({
    dialog: {
      openFolder: vi.fn<Api['dialog']['openFolder']>(async (options = {}) =>
        shaped(
          'dialog:open-folder',
          await ipc.invoke('dialog:open-folder', options),
          isOpenFolderResult
        )
      )
    },
    project: {
      validate: vi.fn<Api['project']['validate']>(async (folder) =>
        shaped('project:validate', await ipc.invoke('project:validate', folder), isValidation)
      ),
      load: vi.fn<Api['project']['load']>(async (folder) =>
        shaped('project:load', await ipc.invoke('project:load', folder), isProject)
      )
    }
  })
  vi.stubGlobal('api', api)
  /**
  The user picks `folder` in the next folder dialog
  */
  const pick = (folder: string): void => {
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
  }
  return { api, showOpenDialog, pick }
}

// A load of the whole app under a busy host can outlast the default second
const LOADED = { timeout: 10_000 }

/**
Waits until main was asked to load `loads` projects in all and the last load has ended: the
loading flag is set before a load starts and falls only when it ends
*/
async function loadsEnded(api: Api, loads: number): Promise<void> {
  await waitFor(() => {
    expect({
      loads: vi.mocked(api.project.load).mock.calls.length,
      isLoading: useProjectStore.getState().isLoading
    }).toStrictEqual({ loads, isLoading: false })
  }, LOADED)
}

/**
Clicks Open Project and waits until its folder dialog answered and the `loads`-th load, if the
open starts one, has ended
*/
async function clickOpenProject(api: Api, loads = 0): Promise<void> {
  const opened = vi.mocked(api.dialog.openFolder).mock.settledResults.length
  await userEvent.click(screen.getByRole('button', { name: 'Open Project' }))
  await waitFor(() => {
    expect(vi.mocked(api.dialog.openFolder).mock.settledResults).toHaveLength(opened + 1)
  })
  await loadsEnded(api, loads)
}

// The app stays mounted until the automatic cleanup after this hook, so the toasts it shows are
// dismissed inside act
async function tearDown(): Promise<void> {
  act(() => {
    useToastStore.getState().dismissAll()
  })
  unstubGlobals()
  await removeMade()
}

describe('open project', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(() => {
    resetStores()
    vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
  })

  afterEach(tearDown)

  it.each([
    [['/fixture/Recent Game', '/fixture/Older Game'], '/fixture/Recent Game'],
    [[], undefined]
  ])('with recent projects %j suggests %s', async (recentProjects, expected) => {
    expect.assertions(1)

    useProjectStore.setState({ recentProjects })
    vi.stubGlobal('api', createFakeApi())
    render(<App />)
    await userEvent.click(screen.getByRole('button', { name: 'Open Project' }))

    expect(globalThis.api.dialog.openFolder).toHaveBeenCalledExactlyOnceWith({
      defaultPath: expected
    })
  })
})

describe('open project: a pick through main', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(() => {
    resetStores()
    vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
  })

  afterEach(tearDown)

  it('shows why a picked folder is not a project and asks main nothing more', async () => {
    expect.hasAssertions()

    const empty = await mkdtemp(path.join(tmpdir(), 'open-folder-empty-'))
    made.push(empty)
    const { api, pick } = mainApi()
    pick(empty)
    render(<App />)

    await clickOpenProject(api)

    const shown = await screen.findByText(
      `Could not open "${path.resolve(empty)}": ${NOT_A_PROJECT}`
    )

    expect(shown).toBeInTheDocument()
    expect({
      validated: vi.mocked(api.project.validate).mock.calls,
      loaded: vi.mocked(api.project.load).mock.calls,
      recents: useProjectStore.getState().recentProjects
    }).toStrictEqual({ validated: [], loaded: [], recents: [] })
    expect(useProjectStore.getState().project).toBeNull()
  })

  it('changes nothing when the folder dialog is cancelled', async () => {
    expect.hasAssertions()

    useProjectStore.setState({ recentProjects: ['/fixture/Recent Game'] })
    const { api, showOpenDialog } = mainApi()
    showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    render(<App />)

    await clickOpenProject(api)

    expect(api.dialog.openFolder).toHaveResolvedTimes(1)
    expect({
      validated: vi.mocked(api.project.validate).mock.calls,
      loaded: vi.mocked(api.project.load).mock.calls,
      toasts: useToastStore.getState().toasts,
      recents: useProjectStore.getState().recentProjects
    }).toStrictEqual({
      validated: [],
      loaded: [],
      toasts: [],
      recents: ['/fixture/Recent Game']
    })
    expect(useProjectStore.getState().project).toBeNull()
  })

  it('loads the project folder the pick found', async () => {
    expect.hasAssertions()

    const root = await fixtureCopy()
    const { api, pick } = mainApi()
    pick(path.join(root, 'js', 'plugins'))
    render(<App />)

    await clickOpenProject(api, 1)

    expect({
      validated: vi.mocked(api.project.validate).mock.calls,
      loaded: vi.mocked(api.project.load).mock.calls,
      opened: useProjectStore.getState().project?.path
    }).toStrictEqual({ validated: [[root]], loaded: [[root]], opened: root })
  })
})

describe('open project: the recent projects list', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(() => {
    resetStores()
    vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
  })

  afterEach(tearDown)

  it('keeps one recent project however the project was opened', async () => {
    expect.hasAssertions()

    const root = await fixtureCopy()
    const { api, pick } = mainApi()
    render(<App />)

    pick(path.join(root, 'js', 'plugins'))
    await clickOpenProject(api, 1)
    pick(root)
    await clickOpenProject(api, 2)
    act(() => {
      useProjectStore.getState().clearProject()
    })
    await userEvent.click(screen.getByTestId('recent-project'))
    await loadsEnded(api, 3)

    expect({
      loaded: vi.mocked(api.project.load).mock.calls,
      opened: useProjectStore.getState().project?.path,
      recents: useProjectStore.getState().recentProjects
    }).toStrictEqual({ loaded: [[root], [root], [root]], opened: root, recents: [root] })
  })
})
