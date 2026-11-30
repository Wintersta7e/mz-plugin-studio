// Fresh main modules registered on a stand-in for `ipcMain`, as a new app session starts, with the
// folder dialog and the confirm answering what the test queues. A test importing this file mocks
// `electron` (the registration module imports `ipcMain`).
import type { MessageBoxReturnValue, OpenDialogReturnValue } from 'electron'
import { vi } from 'vitest'
import type * as FileAccess from '../../src/main/file-access'

/**
A new session's main handlers, keeping project folders in `userData` when one is given
*/
export async function mainSession(userData?: string) {
  vi.resetModules()
  const access: typeof FileAccess = await import('../../src/main/file-access')
  const { registerMainHandlers } = await import('./fake-ipc')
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
    The next confirm is answered with `response`
    */
    answer: (response: number): void => {
      dialog.showMessageBox.mockResolvedValueOnce({ response, checkboxChecked: false })
    }
  }
}
