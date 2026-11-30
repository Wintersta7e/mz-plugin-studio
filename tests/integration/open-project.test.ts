// Opening a project through the real main handlers: which folder `project:load` and
// `project:validate` act on, and the one string every later request names that project by.
// Each case starts from fresh main modules, as a new app session does.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { MessageBoxReturnValue, OpenDialogReturnValue } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as FileAccess from '../../src/main/file-access'
import { ACCESS_DENIED, PROJECT_OPEN_CANCELLED } from '../../src/shared/ipc-types'
import { copyFixtureProject } from '../helpers/fixture-project'

vi.mock<{ ipcMain: object }>(import('electron'), () => ({ ipcMain: {} }))

const OPEN = 0
const CANCEL = 1

/**
Folders the running test made, removed after it
*/
const temps: string[] = []

async function removeTemps(): Promise<void> {
  for (const folder of temps.splice(0)) await rm(folder, { recursive: true, force: true })
}

async function freshFolder(prefix: string): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), prefix))
  temps.push(folder)
  return folder
}

/**
A copy of the fixture project, removed after the test
*/
async function project(): Promise<string> {
  const root = await copyFixtureProject('Synthetic Open')
  temps.push(path.dirname(root))
  return root
}

/**
Fresh main modules registered on a stand-in for `ipcMain`, the dialogs answering what the test
queued
*/
async function session(userData?: string) {
  vi.resetModules()
  const access: typeof FileAccess = await import('../../src/main/file-access')
  const { registerMainHandlers } = await import('../helpers/fake-ipc')
  if (userData !== undefined) access.setProjectRootsDirectory(userData)
  const dialog = {
    showOpenDialog: vi
      .fn<(...args: unknown[]) => Promise<OpenDialogReturnValue>>()
      .mockRejectedValue(new Error('no folder chosen')),
    showMessageBox: vi
      .fn<(...args: unknown[]) => Promise<MessageBoxReturnValue>>()
      .mockRejectedValue(new Error('unexpected message box'))
  }
  const ipc = registerMainHandlers(dialog)
  return {
    access,
    ipc,
    dialog,
    /**
    The user picks `folder` in the Open Project dialog
    */
    choose: async (folder: string): Promise<unknown> => {
      dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
      return await ipc.invoke('dialog:open-folder')
    },
    /**
    Where the next folder dialog opens with `suggested` as the renderer's suggestion; the user
    cancels it
    */
    seedFor: async (suggested: string): Promise<unknown> => {
      dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
      await ipc.invoke('dialog:open-folder', { defaultPath: suggested })
      return field(dialog.showOpenDialog.mock.lastCall?.[0], 'defaultPath')
    },
    /**
    The next confirm is answered with `response`
    */
    answer: (response: number): void => {
      dialog.showMessageBox.mockResolvedValueOnce({ response, checkboxChecked: false })
    }
  }
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
}

describe('open project: loading', () => {
  afterEach(removeTemps)

  it('loads a project named with a trailing separator, a doubled separator or a dot segment as its resolved folder', async () => {
    expect.hasAssertions()

    const root = await project()
    const { sep } = path
    const parent = path.dirname(root)
    const leaf = path.basename(root)
    const forms = [`${root}${sep}`, `${parent}${sep}${sep}${leaf}`, `${parent}${sep}.${sep}${leaf}`]
    const { ipc, access, choose } = await session()
    await choose(root)

    for (const form of forms) {
      const loaded: unknown = await ipc.invoke('project:load', form)

      expect(field(loaded, 'path')).toBe(path.resolve(form))
      expect(access.getCurrentProjectRoot()).toBe(path.resolve(form))
    }
  })

  it('validates and loads exactly the folder named, never a folder above it', async () => {
    expect.assertions(5)

    const root = await project()
    const plugins = path.join(root, 'js', 'plugins')
    const first = await session()

    await expect(first.ipc.invoke('project:validate', plugins)).resolves.toMatchObject({
      valid: false
    })
    await expect(first.ipc.invoke('project:load', plugins)).rejects.toThrow(/^Access denied: /)

    const userData = await freshFolder('open-project-user-data-')
    await writeFile(
      path.join(userData, 'project-roots.json'),
      `${JSON.stringify({ roots: [plugins] })}\n`
    )
    const second = await session(userData)
    second.answer(CANCEL)

    await expect(second.ipc.invoke('project:load', root)).rejects.toThrow(
      `${ACCESS_DENIED}${PROJECT_OPEN_CANCELLED}`
    )
    // One confirm, naming the folder asked for
    expect(
      second.dialog.showMessageBox.mock.calls.map(
        (call) => String(field(call[0], 'detail')).split('\n', 1)[0]
      )
    ).toStrictEqual([root])
    expect(second.access.getCurrentProjectRoot()).toBeUndefined()
  })
})

describe('open project: where the folder dialog opens', () => {
  afterEach(removeTemps)

  it('opens the next folder dialog beside the folder last picked or loaded, even with a recent project suggested', async () => {
    expect.hasAssertions()

    const suggested = await project()
    const elsewhere = await freshFolder('open-project-pick-')
    const picked = path.join(elsewhere, 'Pick')
    await mkdir(picked)
    const loaded = await project()
    const userData = await freshFolder('open-project-user-data-')
    const { ipc, choose, seedFor, answer } = await session(userData)
    await choose(picked)

    await expect(seedFor(suggested)).resolves.toBe(elsewhere)

    answer(OPEN)
    await ipc.invoke('project:load', loaded)

    await expect(seedFor(suggested)).resolves.toBe(path.dirname(loaded))

    await vi.waitFor(async () => {
      const kept: unknown = JSON.parse(
        await readFile(path.join(userData, 'dialog-folders.json'), 'utf8')
      )

      expect(kept).toStrictEqual({ folders: { 'open-folder': path.dirname(loaded) } })
    })
  })
})
