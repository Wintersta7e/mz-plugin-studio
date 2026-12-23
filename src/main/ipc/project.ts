import path from 'node:path'
import type { Dialog } from 'electron'
import log from 'electron-log/main'
import { ProjectParser } from '../services/project-parser'
import {
  PROJECT_OPEN_CANCELLED,
  accessDenied,
  type ProjectValidation
} from '../../shared/ipc-types'
import type { MZProject } from '../../shared/types/mz'
import { assertSafeProjectPath, isUncText } from '../../shared/path-safety'
import { isProjectRootGranted, recordProjectRoot, setCurrentProjectRoot } from '../file-access'
import { stringArg } from './arguments'
import { dialogKind, type DialogFolderMemory } from './dialog'
import type { InvokeHandlers } from './registration'

/**
Refuses a project request, logged once without the project's content
*/
function refuse(channel: string, projectPath: string, reason: string): never {
  log.warn(`[${channel}] Refused ${projectPath}: ${reason}`)
  throw accessDenied(reason)
}

/**
Whether the folder was chosen in the folder dialog or confirmed opening. A network folder that
was not is refused here, before anything looks it up: on Windows looking up a network path
sends the user's credentials to its host, so only the folder dialog may lead there. Takes the
path as requested: resolving it on posix folds a leading `//host` into a local-looking path.
*/
async function hasGrant(channel: string, projectPath: string): Promise<boolean> {
  const isGranted = await isProjectRootGranted(projectPath)
  if (!isGranted && isUncText(projectPath)) {
    refuse(channel, projectPath, 'a network folder opens only when chosen with Open Project')
  }
  return isGranted
}

async function runProjectValidate(projectPath: string): Promise<ProjectValidation> {
  assertSafeProjectPath(projectPath)
  const root = path.resolve(projectPath)
  await hasGrant('project:validate', projectPath)
  log.debug(`[project:validate] ${root}`)
  return ProjectParser.validateProject(root)
}

async function runProjectLoad(root: string): Promise<MZProject> {
  assertSafeProjectPath(root)
  try {
    const result = await ProjectParser.parseProject(root)
    log.info(
      `[project:load] "${result.gameTitle}" — ${String(result.actors.length)} actors, ${String(result.items.length)} items, ${String(result.maps.length)} maps`
    )
    return result
  } catch (error) {
    log.error(`[project:load] Failed to load project at ${root}:`, error)
    throw new Error(
      `Failed to load project: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error }
    )
  }
}

/**
Asks in a native message box whether to open a folder with no record of being chosen in the
folder dialog or confirmed; Cancel is both the Enter and the Esc button. Returns whether the
user chose Open.
*/
async function isOpenConfirmed(
  dialog: Pick<Dialog, 'showMessageBox'>,
  projectPath: string
): Promise<boolean> {
  const buttons = ['Open', 'Cancel']
  const cancel = buttons.indexOf('Cancel')
  const result = await dialog.showMessageBox({
    type: 'question',
    title: 'MZ Plugin Studio',
    message: 'Open this project folder?',
    detail: `${projectPath}\n\nThe app has no record of this folder being chosen with Open Project or confirmed here. Open it only if you expected to. The app reads and saves plugin files in it.`,
    buttons,
    defaultId: cancel,
    cancelId: cancel
  })
  return result.response !== cancel
}

/**
Loads an RPG Maker MZ project folder the user chose in the folder dialog or confirms now, and
makes it the project the project channels act on. A refused or failed load keeps the open one.
The folder is named by its resolved path from here on, so one project has one name.
*/
async function loadGrantedProject(
  dialog: Pick<Dialog, 'showMessageBox'>,
  folders: DialogFolderMemory,
  projectPath: string
): Promise<MZProject> {
  const root = path.resolve(projectPath)
  const isGranted = await hasGrant('project:load', projectPath)
  const validation = await ProjectParser.validateProject(root)
  if (!validation.valid) refuse('project:load', root, 'not an RPG Maker MZ project folder')
  if (!isGranted && !(await isOpenConfirmed(dialog, root))) {
    refuse('project:load', root, PROJECT_OPEN_CANCELLED)
  }
  // Granted from here on; the disk may take its time to keep it
  void recordProjectRoot(root)
  const project = await runProjectLoad(root)
  setCurrentProjectRoot(root)
  // The next folder dialog opens beside it, as after picking it there
  folders.keepFolder(dialogKind('open-folder'), path.dirname(root))
  return project
}

export function createProjectHandlers(
  dialog: Pick<Dialog, 'showMessageBox'>,
  folders: DialogFolderMemory
): Pick<InvokeHandlers, 'project:validate' | 'project:load'> {
  return {
    'project:validate': {
      access: 'project-load',
      check: (raw) => [stringArg('project:validate', raw, 0)],
      run: runProjectValidate
    },
    'project:load': {
      access: 'project-load',
      check: (raw) => [stringArg('project:load', raw, 0)],
      run: async (projectPath) => loadGrantedProject(dialog, folders, projectPath)
    }
  }
}
