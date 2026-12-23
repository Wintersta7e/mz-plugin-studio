import log from 'electron-log/renderer'
import { NOTICE_MS, useToastStore } from '../stores/toast-store'
import { userMessage } from './utilities'

type SaveDialogOptions = NonNullable<Parameters<Window['api']['dialog']['saveFile']>[0]>

/**
Asks where to save `text`, writes it there as it is and answers the file's path; undefined
when nothing was written. A failure is shown in a toast; the caller says what was saved.
*/
export async function exportText({
  text,
  ...options
}: Readonly<{ text: string } & SaveDialogOptions>): Promise<string | undefined> {
  try {
    const filePath = await globalThis.api.dialog.saveFile(options)
    if (filePath === null || filePath === '') return undefined
    await globalThis.api.plugin.saveToPath(filePath, text)
    return filePath
  } catch (error) {
    log.error('Failed to export:', error)
    useToastStore.getState().addToast({
      type: 'error',
      message: `Export failed: ${userMessage(error)}`,
      duration: NOTICE_MS
    })
    return undefined
  }
}
