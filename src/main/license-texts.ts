// The license files the app ships with, read for the page to show
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import log from 'electron-log/main'
import type { LicenseTexts } from '../shared/ipc-types'

/**
Reads both files from `appRoot`, the folder or archive that holds the app
*/
export async function readLicenseTexts(appRoot: string): Promise<LicenseTexts> {
  const read = async (file: string): Promise<string> => readFile(path.join(appRoot, file), 'utf8')
  try {
    const [app, thirdParty] = await Promise.all([read('LICENSE'), read('THIRD_PARTY_LICENSES.md')])
    return { app, thirdParty }
  } catch (error) {
    log.error('[about:license-texts] Could not read the license files:', error)
    throw new Error('The license files that belong to the app are missing or cannot be read.', {
      cause: error
    })
  }
}
