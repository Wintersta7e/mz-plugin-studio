// The tool of the MCP server that writes a file. It asks nobody: a save the user would be asked
// about is refused, and the client is sent to the user, whose answer it can never give itself.
import log from 'electron-log/renderer'
import { unsafeFileNameReason } from '../../../../shared/file-name'
import type { McpToolArgs } from '../../../../shared/mcp-tools'
import type { NotSavedKind } from '../../../../shared/save-refusal'
import { usePluginStore, useProjectStore } from '../../stores'
import { NOTICE_MS, useToastStore } from '../../stores/toast-store'
import { fileNameOf, saveFileName } from '../plugin-output'
import { findTab } from '../raw-mode'
import { logName, saveTabToProject, saveWarnings } from '../save-plugin'
import { userMessage } from '../utilities'
import { failed, noProject, noSuchTab, type Refusal, refused, type ToolAnswer } from './refusals'

const AGAIN = 'call save_plugin again.'
const RAW_MODE_OFF =
  "turn raw mode off in the studio's preview and save the plugin there with Ctrl+S"
const ONLY_THE_USER =
  'Only the user can decide that: ask them to save this plugin in the studio with Ctrl+S, which asks them first. After that, save_plugin works for it too.'

/**
Why a file was not written, and what the client does next. The dialogs' texts for the same kinds
name buttons, which a client has none of.
*/
const NOT_SAVED: Readonly<Record<NotSavedKind, readonly [reason: string, next: string]>> = {
  'source-missing': [
    'the studio does not have the text of the file this plugin was read from',
    `Ask the user to click Reload from project in the preview of this plugin, then ${AGAIN}`
  ],
  'header-without-main-block': [
    'the file has no main annotation block (/*: or /*:en), so raw mode cannot save the changes made to its header',
    `Ask the user to undo those changes, then ${AGAIN} To keep them, the user can ${RAW_MODE_OFF}.`
  ],
  'unparsable-source': [
    'the file this plugin was read from is not valid JavaScript for RPG Maker MZ, so raw mode cannot add parameters, commands or structs to it',
    `Take the added ones away with edit_plugin, then ${AGAIN} To keep them, the user can ${RAW_MODE_OFF}.`
  ],
  'invalid-output': [
    'with the last changes the file would not be valid JavaScript for RPG Maker MZ any more',
    `Call generate_code for the fault, correct it with edit_plugin, then ${AGAIN}`
  ],
  'duplicate-struct': [
    'two structs of the plugin have the same name, so raw mode cannot tell which is which in the file',
    `Rename one of them with updateStruct of edit_plugin, then ${AGAIN}`
  ],
  'needs-confirmation': [
    'raw mode is off, so the save would write the whole file anew, without the code that is not in the Code tab',
    ONLY_THE_USER
  ],
  'exists-unrelated': [
    'there is a file of that name already, and it is not the one this plugin was last read from or saved to',
    `Ask the user: Ctrl+S on this plugin in the studio lets them replace that file. Or, if the plugin was made in the studio, give it another name with updateMeta of edit_plugin, which is also another file, then ${AGAIN}`
  ],
  'changed-on-disk': [
    'the file changed on disk after the studio last read or saved it',
    `Ask the user: Ctrl+S on this plugin in the studio lets them look at the change and choose. After that, call get_plugin, as the plugin may be another one then, before you ${AGAIN}`
  ],
  unconfirmed: [
    'the studio cannot tell whether the file changed since it last read or saved it',
    ONLY_THE_USER
  ],
  'would-break': [
    'the file compiles now, and would not with the code of this plugin',
    `Call generate_code for the lines there and get_plugin for the code edit_plugin can change, correct the fault with edit_plugin, then ${AGAIN}`
  ]
}

const notWritten = (filename: string, reason: string): string =>
  `js/plugins/${filename} was not written: ${reason}.`

const isDirty = (tabId: string): boolean =>
  usePluginStore.getState().dirtyByPluginId[tabId] === true

const YOURS_TOO = ', including any unsaved changes you had made'

/**
Whether the open message about a file, which the next one replaces, says that the user's changes
went into it: they may not have read it yet
*/
const isToldOfTheirs = (path: string): boolean =>
  useToastStore
    .getState()
    .toasts.some(({ subject, message }) => subject === path && message.includes(YOURS_TOO))

/**
Tells the user that a client saved a file, and warns them when the game cannot run its code. Nothing
records who made the changes in it, so the text holds whether the user made some or none.
*/
function tellUser(
  saved: Parameters<typeof saveWarnings>[0],
  { wasDirty, isDirtyAfter }: { wasDirty: boolean; isDirtyAfter: boolean }
): void {
  const { path } = saved.record
  const yours = wasDirty || isToldOfTheirs(path) ? YOURS_TOO : ''
  const notes = [`A connected program saved ${fileNameOf(path)}${yours}.`]
  if (isDirtyAfter) notes.push('Changes made during the save are not in the file yet.')
  // The compiler's own words, in the first warning, end without a full stop: nothing follows them
  const warnings = saveWarnings(saved).toReversed()
  useToastStore.getState().addToast({
    type: warnings.length > 0 ? 'warning' : 'info',
    message: [...notes, ...warnings].join(' '),
    subject: path,
    duration: NOTICE_MS
  })
}

/**
Writes an open plugin into the open project as Save All does, but asks the user nothing and tells
them of the save
*/
export async function savePluginTool({
  tabId
}: McpToolArgs['save_plugin']): Promise<ToolAnswer<'save_plugin'>> {
  const tab = findTab(tabId)
  if (tab === undefined) return noSuchTab()
  const { project } = useProjectStore.getState()
  if (project === null) return noProject('save_plugin')
  if (tab.meta.name === '') {
    return refused(
      'no-plugin-name',
      `The plugin has no name, and its file is named after it, so nothing was written. Give it a name with updateMeta of edit_plugin, then ${AGAIN}`
    )
  }
  const filename = saveFileName(tab)
  // The file of an imported plugin keeps its name, whatever the plugin is called
  const badName = tab.importedFrom === undefined ? unsafeFileNameReason(filename) : undefined
  if (badName !== undefined) {
    return refused(
      'invalid-arguments',
      `${notWritten(filename, badName)} The file is named after the plugin: give it another name with updateMeta of edit_plugin, then ${AGAIN}`
    )
  }
  const wasDirty = isDirty(tabId)
  let saved: Awaited<ReturnType<typeof saveTabToProject>>
  try {
    saved = await saveTabToProject(tabId, project.path)
  } catch (error) {
    log.error('[mcp] save_plugin could not write the file', error)
    return failed(
      `${notWritten(filename, userMessage(error))} If the name of the plugin is the reason, change it with updateMeta of edit_plugin; if not, tell the user. Once that is put right, ${AGAIN}`
    )
  }
  if (saved.status === 'refused') {
    log.warn('[save] refused', logName(tab), saved.kind)
    return notSaved(filename, saved)
  }
  const { record, syntaxWarning, parseError, engineResidual } = saved
  usePluginStore.getState().recordSaves([record])
  const isDirtyAfter = isDirty(tabId)
  tellUser(saved, { wasDirty, isDirtyAfter })
  return {
    ok: true,
    value: {
      file: record.path,
      ...(syntaxWarning !== undefined && {
        syntaxWarning: {
          message: syntaxWarning.message,
          ...(syntaxWarning.line !== null && { line: syntaxWarning.line })
        }
      }),
      ...(parseError !== null && { parseError }),
      ...(engineResidual.length > 0 && { engineResidual }),
      dirtyAfter: isDirtyAfter
    }
  }
}

function notSaved(
  filename: string,
  { kind, line }: { kind: NotSavedKind; line?: number }
): Refusal {
  const [reason, next] = NOT_SAVED[kind]
  const where = line === undefined ? '' : `; the fault is at line ${String(line)} of the new code`
  const message = notWritten(filename, reason + where)
  return refused(kind, `${message} ${next}`)
}
