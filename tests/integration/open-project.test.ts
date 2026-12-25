// Opening a project through the real main handlers: which folder `project:load` and
// `project:validate` act on, and the one string every later request names that project by.
// Each case starts from fresh main modules, as a new app session does.
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { ACCESS_DENIED, PROJECT_OPEN_CANCELLED } from '../../src/shared/ipc-types'
import { afterAllTests } from '../helpers/after-all-tests'
import { copyFixtureProject, fixturePath } from '../helpers/fixture-project'
import { mainSession } from '../helpers/main-session'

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
A new session's main handlers, and where its folder dialog opens
*/
async function session(userData?: string) {
  const main = await mainSession(userData)
  const { dialog, ipc } = main
  return {
    ...main,
    /**
    Where the next folder dialog opens with `suggested` as the renderer's suggestion; the user
    cancels it
    */
    seedFor: async (suggested: string): Promise<unknown> => {
      dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
      await ipc.invoke('dialog:open-folder', { defaultPath: suggested })
      return field(dialog.showOpenDialog.mock.lastCall?.[0], 'defaultPath')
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

  it('asks about a project again when the list of opened folders cannot be read', async () => {
    expect.assertions(2)

    const root = await project()
    const userData = await freshFolder('open-project-user-data-')
    // A folder in the place of the file, which no read gets past
    await mkdir(path.join(userData, 'project-roots.json'))
    const { ipc, access, answer } = await session(userData)
    answer(CANCEL)

    await expect(ipc.invoke('project:load', root)).rejects.toThrow(
      `${ACCESS_DENIED}${PROJECT_OPEN_CANCELLED}`
    )
    expect(access.getCurrentProjectRoot()).toBeUndefined()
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
    const { ipc, access, choose, seedFor, answer } = await session(userData)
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
    // So does the load before the folder it opened is kept
    await access.projectRootsSaved()
  })
})

/**
What `project-roots.json` in `userData` holds, or 'absent' when it was never written
*/
async function rootsFile(userData: string): Promise<unknown> {
  try {
    const kept: unknown = JSON.parse(
      await readFile(path.join(userData, 'project-roots.json'), 'utf8')
    )
    return kept
  } catch {
    return 'absent'
  }
}

/**
Fails until the file of dialog folders keeps `folder` as the folder dialog's last choice
*/
async function folderDialogKeeps(userData: string, folder: string): Promise<void> {
  const kept: unknown = JSON.parse(
    await readFile(path.join(userData, 'dialog-folders.json'), 'utf8')
  )

  expect(kept).toStrictEqual({ folders: { 'open-folder': folder } })
}

const MISSING_SYSTEM = 'Missing required file: data/System.json'

/**
Where a fixture copy at `root` is picked, and the project folder the pick should find there
(undefined: none)
*/
type PickShape = (root: string) => Promise<{ picked: string; found?: string }>

const inside =
  (...segments: string[]): PickShape =>
  async (root) => {
    const picked = path.join(root, ...segments)
    await mkdir(picked, { recursive: true })
    return { picked, found: root }
  }

const PICK_ROWS: [string, PickShape][] = [
  ['the project folder', inside()],
  ['its js folder', inside('js')],
  ['its js/plugins folder', inside('js', 'plugins')],
  ['its data folder', inside('data')],
  ['its img/pictures folder', inside('img', 'pictures')],
  [
    'a folder three below the project',
    async (root) => {
      const picked = path.join(root, 'js', 'plugins', 'sub')
      await mkdir(picked)
      return { picked }
    }
  ],
  ['an empty folder', async () => ({ picked: await freshFolder('open-project-empty-') })],
  [
    'the js folder of a project inside a project',
    async (root) => {
      const nested = path.join(root, 'Nested')
      await cp(fixturePath(), nested, { recursive: true })
      return { picked: path.join(nested, 'js'), found: nested }
    }
  ],
  ['a folder two below the project, the one between not a project', inside('mid', 'leaf')]
]

/**
What a pick of `picked` answers and leaves behind when it finds the project folder `found`, or
none: the answer, the roots file, whether the folder it names is granted, and where the next
folder dialog opens
*/
function pickOutcome(picked: string, found: string | undefined) {
  if (found === undefined) {
    const resolved = path.resolve(picked)
    return {
      result: { kind: 'not-project', picked: resolved, reason: MISSING_SYSTEM },
      kept: 'absent',
      named: resolved,
      isGranted: false,
      seed: path.dirname(resolved)
    }
  }
  return {
    result: { kind: 'project', root: found },
    kept: { roots: [found] },
    named: found,
    isGranted: true,
    seed: path.dirname(found)
  }
}

const counted = { rows: 0, granted: 0 }

function countPick(kept: unknown): void {
  counted.rows += 1
  if (kept !== 'absent') counted.granted += 1
}

function walkUpProblems(): string[] {
  process.stdout.write(
    `walk-up rows: ${String(counted.rows)}, roots granted: ${String(counted.granted)}\n`
  )
  if (counted.rows === 0) return ['no folder pick ran']
  return counted.rows === PICK_ROWS.length
    ? []
    : [`${String(counted.rows)} of ${String(PICK_ROWS.length)} folder picks ran`]
}

/**
A recent project the renderer suggests, never the folder a pick opens beside
*/
const SUGGESTED = path.join(tmpdir(), 'Synthetic Recent')

describe('open project: picking a folder', () => {
  afterEach(removeTemps)

  afterAll(afterAllTests(walkUpProblems))

  it.each(PICK_ROWS)(
    'a pick of %s opens the project folder that holds it, or none',
    async (_shape, shape) => {
      expect.hasAssertions()

      const { picked, found } = await shape(await project())
      const expected = pickOutcome(picked, found)
      const userData = await freshFolder('open-project-user-data-')
      const { access, choose, seedFor } = await session(userData)

      const result = await choose(picked)
      // The dialog answers before the folder it granted is kept
      await access.projectRootsSaved()
      const kept = await rootsFile(userData)
      countPick(kept)

      expect({
        result,
        kept,
        named: expected.named,
        isGranted: await access.isProjectRootGranted(expected.named),
        seed: await seedFor(SUGGESTED)
      }).toStrictEqual(expected)

      // The dialog answers before it keeps its folder: let that write end before the folder goes
      await vi.waitFor(async () => {
        await folderDialogKeeps(userData, expected.seed)
      })
    }
  )

  it('opens the next folder dialog beside a folder that is not a project, even with a recent project suggested', async () => {
    expect.hasAssertions()

    const suggested = await project()
    const root = await project()
    const picked = path.join(root, 'js', 'plugins', 'sub')
    await mkdir(picked)
    const userData = await freshFolder('open-project-user-data-')
    const { choose, seedFor } = await session(userData)

    await expect(choose(picked)).resolves.toMatchObject({ kind: 'not-project' })
    await expect(seedFor(suggested)).resolves.toBe(path.join(root, 'js', 'plugins'))

    await vi.waitFor(async () => {
      await folderDialogKeeps(userData, path.join(root, 'js', 'plugins'))
    })
  })
})
