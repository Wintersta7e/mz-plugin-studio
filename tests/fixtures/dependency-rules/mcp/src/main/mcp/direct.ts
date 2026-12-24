// An endpoint module that reaches for files itself: the rule refuses each of these imports.
import * as childProcess from 'child_process'
import * as fs from 'fs'
import * as fsPromises from 'node:fs/promises'
import { replaceFile } from '../atomic-write'
import { grantKey } from '../file-access'
import { createPluginHandlers } from '../ipc/plugin'
import { parsePlugin } from '../services/plugin-parser'

export const reached = [
  childProcess,
  fs,
  fsPromises,
  replaceFile,
  grantKey,
  createPluginHandlers,
  parsePlugin
]
