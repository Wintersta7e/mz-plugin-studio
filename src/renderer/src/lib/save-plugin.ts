import log from 'electron-log/renderer'
import { usePluginStore, type SaveRecord } from '../stores/plugin-store'
import { useProjectStore } from '../stores/project-store'
import { NOTICE_MS, useToastStore } from '../stores/toast-store'
import type { PluginDefinition } from '../types/plugin'
import type { SaveGuard, SaveResult, SyntaxProblem } from '../../../shared/ipc-types'
import type { NotSavedKind, SaveRefusal } from '../../../shared/save-refusal'
import {
  fileNameMismatch,
  fileNameOf,
  isImported,
  type ParseFindings,
  saveFileName
} from './plugin-output'
import {
  didReloadFromProject,
  isSameFile,
  prepareSave,
  type SavePreparation,
  showDiff
} from './raw-mode'
import { userMessage } from './utilities'

/**
`save` is Ctrl+S (into the open project when there is one); `export` is the preview's Export button.
*/
export type SaveMode = 'save' | 'export'

type Written = Extract<SaveResult, { success: true }>
type Refused = Extract<SaveResult, { success: false }>

// Why Save All left a tab unsaved: the save was refused, or the user's answer to a prompt ended it
type LeftUnsaved = NotSavedKind | 'cancelled' | 'comparing'

// Save All's reason for each kind of tab it did not save, shared by every tab of that kind
const NOT_SAVED: Record<LeftUnsaved, string> = {
  'source-missing': 'file text not loaded (reload it from the project)',
  'header-without-main-block': 'header changes in a file with no main annotation block',
  'unparsable-source':
    'raw mode cannot add to a file that is not valid JavaScript for RPG Maker MZ',
  'invalid-output': 'raw mode built code that is not valid JavaScript for RPG Maker MZ',
  'duplicate-struct': 'two structs share a name (rename one)',
  'needs-confirmation': 'saving regenerates the whole file (save it with Ctrl+S to confirm)',
  'exists-unrelated': 'the file there is not the one this tab last opened or saved',
  'changed-on-disk': 'changed on disk',
  'would-break': 'would stop the file compiling',
  unconfirmed: 'cannot confirm the file is unchanged (save it with Ctrl+S to confirm)',
  cancelled: 'the save was cancelled',
  comparing: 'you chose Show Diff'
}

// Paths the save dialog returned this session: main lets the app write them again until it quits
const chosenPaths = new Set<string>()

// Paths the user chose to save to under another name than the plugin's, this session
const confirmedPaths = new Set<string>()

/**
What the log calls a plugin: its file, or its name when it was made here
*/
export const logName = (plugin: PluginDefinition): string => plugin.importedFrom ?? plugin.meta.name

function findOpenPlugin(pluginId: string): PluginDefinition {
  const { plugin: active, openPlugins } = usePluginStore.getState()
  const plugin = active.id === pluginId ? active : openPlugins.find((p) => p.id === pluginId)
  if (plugin === undefined) throw new Error(`No open plugin ${pluginId}`)
  return plugin
}

const guardFor = (pluginId: string): SaveGuard => ({
  base: usePluginStore.getState().baseByPluginId[pluginId] ?? null
})

/**
Whether `result`, the answer to a save with `guard`, refused the file only because the tab
cannot tell what it held: a tab restored from an older version knows its file but not its bytes.
*/
function isUnconfirmed(plugin: PluginDefinition, guard: SaveGuard, result: Refused): boolean {
  if (result.conflict === 'would-break') return false
  return result.conflict === 'changed-on-disk'
    ? guard.base?.sha256 === null
    : guard.base === null && plugin.importedFrom === fileNameOf(result.path)
}

/**
What the conflict prompt says about `result`, the answer to a save with `guard`.
*/
function conflictMessage(plugin: PluginDefinition, guard: SaveGuard, result: Refused): string {
  const path = result.path
  if (result.conflict === 'would-break') {
    const problem = result.syntaxError
    const at = typeof problem?.line === 'number' ? `line ${String(problem.line)}: ` : ''
    return `Saving would stop "${path}" from compiling (${at}${problem?.message ?? 'syntax error'}). Overwrite it anyway?`
  }
  if (isUnconfirmed(plugin, guard, result)) {
    return `This tab cannot confirm that "${path}" is unchanged since it was last read or saved. Overwrite it?`
  }
  return result.conflict === 'exists-unrelated'
    ? `"${path}" is not the file this tab last opened or saved. Overwrite it?`
    : `"${path}" has changed on disk since this tab last read or saved it. Overwrite it?`
}

const LOST = {
  both: 'its commands and parameters',
  commands: 'its commands',
  parameters: 'its parameters'
}

/**
What a game would miss from a plugin saved under another name
*/
function lostPart(mismatch: NonNullable<ReturnType<typeof fileNameMismatch>>): keyof typeof LOST {
  if (!mismatch.commands) return 'parameters'
  return mismatch.parameters ? 'both' : 'commands'
}

/**
Whether to write `code`, the code of `plugin`, to `filePath`, asking first when the file is not
named after it; `choose` when the user wants to pick another file.
*/
async function confirmFileName(
  plugin: PluginDefinition,
  filePath: string,
  code: string
): Promise<'save' | 'cancel' | 'choose'> {
  if (confirmedPaths.has(filePath)) return 'save'
  const mismatch = fileNameMismatch(plugin, filePath, code)
  if (mismatch === null) return 'save'
  const what = LOST[lostPart(mismatch)]
  const answer = await globalThis.api.dialog.message({
    type: 'warning',
    title: 'File name differs from plugin name',
    message: `"${fileNameOf(filePath)}" is not named after the plugin "${plugin.meta.name}". RPG Maker MZ finds a plugin's commands by its exact file name and its parameters by its file name in any letter case, so ${what} would not work in a game. Save anyway?`,
    buttons: ['Cancel', 'Choose another file', 'Save anyway']
  })
  if (answer === 1) return 'choose'
  if (answer === 2) {
    confirmedPaths.add(filePath)
    return 'save'
  }
  log.warn('[save] refused', logName(plugin), 'file name differs')
  return 'cancel'
}

const RELOAD = 'Reload from project'
const SHOW_DIFF = 'Show Diff'

/**
Asks what to do about `result`, the answer to a save with `guard` that wrote nothing, and
reloads the tab or opens the diff when the user chooses that.
*/
async function askConflict(
  plugin: PluginDefinition,
  guard: SaveGuard,
  result: Refused
): Promise<'overwrite' | 'cancelled' | 'comparing'> {
  const isOfferReload =
    result.conflict === 'changed-on-disk' &&
    isImported(plugin) &&
    useProjectStore.getState().project !== null
  const diskText = result.conflict === 'would-break' ? undefined : result.diskText
  const buttons = [
    'Cancel',
    'Overwrite',
    ...(isOfferReload ? [RELOAD] : []),
    ...(diskText === undefined ? [] : [SHOW_DIFF])
  ]
  const answer = await globalThis.api.dialog.message({
    type: 'warning',
    title: 'Overwrite file?',
    message: conflictMessage(plugin, guard, result),
    buttons
  })
  if (answer === 1) return 'overwrite'
  if (buttons[answer] === RELOAD) {
    await didReloadFromProject(plugin.id)
    return 'cancelled'
  }
  if (diskText !== undefined && buttons[answer] === SHOW_DIFF) {
    showDiff(plugin.id, {
      text: diskText,
      label: `Compared with ${fileNameOf(result.path)} on disk, as it was when the save stopped.`
    })
    return 'comparing'
  }
  log.warn('[save] refused', logName(plugin), result.conflict)
  return 'cancelled'
}

/**
Writes through `write`, asking before replacing a file the check refuses. Overwrite retries
against the bytes the prompt was about, so a file changed again meanwhile is asked about
again. Nothing was written when it answers 'cancelled', or 'comparing' after Show Diff.
*/
async function writeAsking(
  plugin: PluginDefinition,
  write: (guard: SaveGuard) => Promise<SaveResult>
): Promise<Written | 'cancelled' | 'comparing'> {
  let guard = guardFor(plugin.id)
  for (;;) {
    const result = await write(guard)
    if (result.success) return result
    const answer = await askConflict(plugin, guard, result)
    if (answer !== 'overwrite') return answer
    guard =
      result.conflict === 'would-break'
        ? { ...guard, overwriteBroken: true }
        : { base: { path: result.path, sha256: result.diskSha256 } }
  }
}

/**
The file a save of the tab goes to without asking: the one it was read from or last saved to
*/
export function knownPathOf(pluginId: string): string | undefined {
  const { baseByPluginId, savedPathsByPluginId } = usePluginStore.getState()
  const base = Object.hasOwn(baseByPluginId, pluginId) ? baseByPluginId[pluginId] : undefined
  return base?.path ?? savedPathsByPluginId[pluginId]
}

const askPath = async (defaultPath: string): Promise<string | null> =>
  globalThis.api.dialog.saveFile({
    defaultPath,
    filters: [{ name: 'JavaScript Files', extensions: ['js'] }]
  })

const defaultFileName = (plugin: PluginDefinition): string =>
  plugin.meta.name ? saveFileName(plugin) : 'NewPlugin.js'

/**
The file Export, and Ctrl+S with no project, write to: the tab's known file when the save dialog
returned it this session, else one the user picks. Null when the user cancels.
*/
async function chooseFilePath(
  plugin: PluginDefinition,
  mode: SaveMode,
  code: string
): Promise<string | null> {
  const known = mode === 'save' ? knownPathOf(plugin.id) : undefined
  let filePath =
    known !== undefined && chosenPaths.has(known)
      ? known
      : await askPath(known ?? defaultFileName(plugin))
  for (;;) {
    if (filePath === null || filePath === '') return null
    const answer = await confirmFileName(plugin, filePath, code)
    if (answer === 'cancel') return null
    if (answer === 'save') {
      chosenPaths.add(filePath)
      return filePath
    }
    // The folder of the file just chosen, at a file named after the plugin
    const folder = filePath.slice(0, filePath.length - fileNameOf(filePath).length)
    filePath = await askPath(`${folder}${plugin.meta.name}.js`)
  }
}

/**
A plugin's written file: its record for the store and what is wrong with the code in it
*/
interface SavedFile extends ParseFindings {
  record: SaveRecord
  syntaxWarning?: SyntaxProblem
}

/**
The file main wrote, as `result` tells, from the code `prepared` for it
*/
function savedFile(
  { plugin, code, parseError, engineResidual }: Extract<SavePreparation, { status: 'ready' }>,
  { path, sha256, syntaxWarning }: Written
): SavedFile {
  return {
    record: { id: plugin.id, saved: plugin, path, sha256, written: code },
    parseError,
    engineResidual,
    ...(syntaxWarning !== undefined && { syntaxWarning })
  }
}

/**
What is wrong with a saved file's code, one warning per fault: that it does not compile, or else
that it is not valid at the level of the game's engine, and the syntax that engine lacks.
*/
function saveWarnings({ syntaxWarning, parseError, engineResidual }: SavedFile): string[] {
  const warnings: string[] = []
  if (syntaxWarning !== undefined) {
    const { line, message } = syntaxWarning
    const at = line === null ? '' : ` (line ${String(line)})`
    warnings.push(`Saved, but the file does not compile${at}: ${message}`)
  } else if (parseError !== null) {
    warnings.push(
      `Saved, but the code is not valid JavaScript for RPG Maker MZ (${parseError}), so the game cannot run it.`
    )
  }
  if (engineResidual.length > 0) {
    warnings.push(
      `Saved, but RPG Maker MZ cannot run this code. Its engine does not know: ${engineResidual.join(', ')}.`
    )
  }
  return warnings
}

/**
Records a written save and reports it in a toast, with a warning for each fault of its code.
*/
function reportSave(mode: SaveMode, project: { path: string } | null, saved: SavedFile): void {
  const { saved: plugin, path } = saved.record
  const addToast = useToastStore.getState().addToast
  // An export to the file Ctrl+S writes is a save; else, with a project open, Export writes a
  // copy and the tab's file is still the project's
  const isSaved =
    mode === 'save' ||
    (project !== null &&
      plugin.meta.name !== '' &&
      isSameFile(path, `${project.path}/js/plugins/${saveFileName(plugin)}`))
  if (isSaved || project === null) {
    usePluginStore.getState().recordSaves([saved.record])
  }
  addToast({
    type: 'success',
    message: isSaved ? 'Plugin saved' : `Exported to ${path}`
  })
  for (const message of saveWarnings(saved)) {
    addToast({ type: 'warning', message, duration: NOTICE_MS })
  }
  log.info(`[save] Saved ${path}`)
}

// What one save of a tab did: wrote it, was refused before writing, or was ended in a prompt, by
// Cancel or by Show Diff
type TabSave =
  | ({ status: 'saved' } & SavedFile)
  | { status: 'refused'; refusal: SaveRefusal; reason: string }
  | { status: 'cancelled' | 'comparing' }

/**
One save of an open plugin's `.js`, asking every question it needs. Ctrl+S writes into the open
project's `js/plugins`; Export, and Ctrl+S with no project, ask where to save.
*/
async function saveAsking(pluginId: string, mode: SaveMode): Promise<TabSave> {
  const prepared = await prepareSave(pluginId, { ask: true })
  if (prepared.status !== 'ready') return prepared
  const { plugin, code } = prepared
  const project = useProjectStore.getState().project
  let write: (guard: SaveGuard) => Promise<SaveResult>
  if (mode === 'save' && project !== null && plugin.meta.name) {
    const filename = saveFileName(plugin)
    write = async (guard) => globalThis.api.plugin.save(project.path, filename, code, guard)
  } else {
    const chosen = await chooseFilePath(plugin, mode, code)
    if (chosen === null) return { status: 'cancelled' }
    write = async (guard) => globalThis.api.plugin.saveToPath(chosen, code, guard)
  }
  const result = await writeAsking(plugin, write)
  return typeof result === 'string'
    ? { status: result }
    : { status: 'saved', ...savedFile(prepared, result) }
}

/**
Writes one open plugin's `.js`, reporting the result in a toast.
*/
export async function savePlugin(pluginId: string, mode: SaveMode): Promise<void> {
  const addToast = useToastStore.getState().addToast
  try {
    const saved = await saveAsking(pluginId, mode)
    if (saved.status === 'refused') {
      log.warn('[save] refused', logName(findOpenPlugin(pluginId)), saved.refusal)
      addToast({ type: 'error', message: saved.reason, duration: NOTICE_MS })
      return
    }
    if (saved.status !== 'saved') return
    reportSave(mode, useProjectStore.getState().project, saved)
  } catch (error: unknown) {
    log.error('[save]', error)
    addToast({
      type: 'error',
      message: `${mode === 'save' ? 'Save' : 'Export'} failed: ${userMessage(error)}`,
      duration: NOTICE_MS
    })
  }
}

// What Save All did with the tabs it tried, in the order it tried them
interface SaveAllOutcome {
  records: SaveRecord[]
  // Saved tabs whose code the game cannot run, each with what is wrong with it
  unrunnable: string[]
  notSaved: Map<LeftUnsaved, string[]>
  failed: string[]
  // Tabs left untried because the user chose Show Diff for the one before them
  notReached: string[]
}

function skip(
  outcome: SaveAllOutcome,
  plugin: PluginDefinition,
  kind: LeftUnsaved,
  label: string
): void {
  log.warn('[save] refused', logName(plugin), kind)
  outcome.notSaved.set(kind, [...(outcome.notSaved.get(kind) ?? []), label])
}

/**
Notes in `outcome` a tab Save All wrote, with what `saveWarnings` would warn of.
*/
function noteSaved(outcome: SaveAllOutcome, saved: SavedFile): void {
  const { record, syntaxWarning, parseError, engineResidual } = saved
  outcome.records.push(record)
  const faults = [...engineResidual]
  if (syntaxWarning !== undefined) {
    const { line, message } = syntaxWarning
    faults.unshift(line === null ? message : `line ${String(line)}: ${message}`)
  } else if (parseError !== null) faults.unshift(parseError)
  if (faults.length > 0) outcome.unrunnable.push(`${record.saved.meta.name} (${faults.join(', ')})`)
}

// What a save that asks nothing did with a tab: wrote it, or left the file as it was; `line` is the
// line of the new code that would stop the file compiling, when known
type TabSaveOutcome =
  ({ status: 'saved' } & SavedFile) | { status: 'refused'; kind: NotSavedKind; line?: number }

/**
Writes one open tab into the project at `projectPath` without asking: a save that needs an answer
is refused. The caller records what was written and reports it; an error of the write is thrown.
*/
export async function saveTabToProject(
  tabId: string,
  projectPath: string
): Promise<TabSaveOutcome> {
  const prepared = await prepareSave(tabId, { ask: false })
  if (prepared.status !== 'ready') {
    // A save ended in a prompt is one nobody confirmed; without prompts none ends that way
    const kind = prepared.status === 'refused' ? prepared.refusal : 'needs-confirmation'
    return { status: 'refused', kind }
  }
  const { plugin, code } = prepared
  const guard = guardFor(tabId)
  const result = await globalThis.api.plugin.save(projectPath, saveFileName(plugin), code, guard)
  if (result.success) return { status: 'saved', ...savedFile(prepared, result) }
  const line = result.conflict === 'would-break' ? result.syntaxError?.line : undefined
  return {
    status: 'refused',
    kind: isUnconfirmed(plugin, guard, result) ? 'unconfirmed' : result.conflict,
    ...(typeof line === 'number' && { line })
  }
}

/**
Save All's save of one tab into the project at `projectPath`, noted in `outcome`.
*/
async function saveTab(tabId: string, projectPath: string, outcome: SaveAllOutcome): Promise<void> {
  // As the save finds it: an earlier tab's save may have left time to rename this one
  const plugin = findOpenPlugin(tabId)
  const saved = await saveTabToProject(tabId, projectPath)
  if (saved.status === 'saved') {
    noteSaved(outcome, saved)
    return
  }
  const { name } = plugin.meta
  const label = saved.line === undefined ? name : `${name} (line ${String(saved.line)})`
  skip(outcome, plugin, saved.kind, label)
}

/**
Save All's save of one tab with no project open, asking as Ctrl+S does, noted in `outcome`.
*/
async function saveTabAsking(tab: PluginDefinition, outcome: SaveAllOutcome): Promise<void> {
  const saved = await saveAsking(tab.id, 'save')
  if (saved.status === 'saved') {
    noteSaved(outcome, saved)
  } else {
    skip(outcome, tab, saved.status === 'refused' ? saved.refusal : saved.status, tab.meta.name)
  }
}

/**
Whether any open tab has unsaved changes, not only the one on screen
*/
export function hasUnsavedTab(): boolean {
  return Object.values(usePluginStore.getState().dirtyByPluginId).some(Boolean)
}

function unsavedTabs(): PluginDefinition[] {
  const { openPlugins, dirtyByPluginId } = usePluginStore.getState()
  return openPlugins.filter((plugin) => dirtyByPluginId[plugin.id] === true)
}

/**
Why a closing window stayed open: the tabs still unsaved, by name
*/
function keptOpen(tabs: readonly PluginDefinition[]): string {
  const names = tabs.map((tab) => tab.meta.name || 'Untitled').join(', ')
  const these = tabs.length === 1 ? 'this plugin is' : 'these plugins are'
  return ` The window stayed open, because ${these} still unsaved: ${names}.`
}

interface SaveAllReport {
  outcome: SaveAllOutcome
  unnamed: number
  isNamingSaved: boolean
  // The tabs that keep a closing window open; none when the window is not closing
  keepingOpen: readonly PluginDefinition[]
}

/**
Save All's one toast: how many tabs it saved, by name when `isNamingSaved`, the saved ones the
game cannot run, each kind of tab it did not save, and the tabs that keep a closing window open.
*/
function reportSaveAll({ outcome, unnamed, isNamingSaved, keepingOpen }: SaveAllReport): void {
  const { records, unrunnable, notSaved, failed, notReached } = outcome
  const addToast = useToastStore.getState().addToast
  const saved = records.length
  const names =
    isNamingSaved && saved > 0 ? ` (${records.map((r) => r.saved.meta.name).join(', ')})` : ''
  const reasons = [...notSaved].map(
    ([kind, labels]) => ` Not saved, ${NOT_SAVED[kind]}: ${labels.join(', ')}.`
  )
  if (unrunnable.length > 0)
    reasons.unshift(` Saved, but with syntax RPG Maker MZ cannot run: ${unrunnable.join(', ')}.`)
  if (unnamed > 0)
    reasons.push(` Not saved, no plugin name: ${String(unnamed)} tab${unnamed > 1 ? 's' : ''}.`)
  if (failed.length > 0) reasons.push(` Failed: ${failed.join(', ')}.`)
  if (notReached.length > 0)
    reasons.push(` Save All stopped to show the diff and did not try: ${notReached.join(', ')}.`)
  if (keepingOpen.length > 0) reasons.push(keptOpen(keepingOpen))
  if (reasons.length > 0) {
    const failures = failed.length > 0 ? `, failed ${String(failed.length)}` : ''
    addToast({
      type: 'warning',
      message: `Saved ${String(saved)}${names}${failures}.${reasons.join('')}`,
      duration: NOTICE_MS
    })
  } else if (saved > 0) {
    addToast({
      type: 'success',
      message: `${String(saved)} plugin${saved > 1 ? 's' : ''} saved${names}`
    })
  }
}

/**
Saves every unsaved tab and reports them in one toast. Tabs are saved one at a time, so two tabs
saving to one file meet the file check in turn. Into the open project, a tab whose save would
need a prompt is not saved and is named in the report with the others of its kind; with no
project, each tab is saved as Ctrl+S saves it, every prompt shown; Cancel skips the tab and Show
Diff ends the run. When the window `isClosing`, the report also names the tabs that keep it open.
*/
export async function saveAllPlugins({
  isClosing = false
}: { readonly isClosing?: boolean } = {}): Promise<void> {
  const project = useProjectStore.getState().project
  const dirty = unsavedTabs()
  const dirtyPlugins = dirty.filter((p) => p.meta.name)
  const outcome: SaveAllOutcome = {
    records: [],
    unrunnable: [],
    notSaved: new Map(),
    failed: [],
    notReached: []
  }
  for (const [index, tab] of dirtyPlugins.entries()) {
    try {
      await (project === null
        ? saveTabAsking(tab, outcome)
        : saveTab(tab.id, project.path, outcome))
    } catch (error: unknown) {
      log.error('[save-all]', tab.meta.name, error)
      outcome.failed.push(`${tab.meta.name} (${userMessage(error)})`)
    }
    // The diff the user asked for stays in view: another tab's question would come over it
    if (outcome.notSaved.has('comparing')) {
      outcome.notReached = dirtyPlugins.slice(index + 1).map((rest) => rest.meta.name)
      break
    }
  }
  if (outcome.records.length > 0) usePluginStore.getState().recordSaves(outcome.records)
  reportSaveAll({
    outcome,
    unnamed: dirty.length - dirtyPlugins.length,
    isNamingSaved: project === null,
    keepingOpen: isClosing ? unsavedTabs() : []
  })
}
