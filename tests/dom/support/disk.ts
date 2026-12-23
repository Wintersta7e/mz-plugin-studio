// Disk reads for a test whose app is mounted. While the test waits on the disk, a timer or an exit
// animation can end and update the app: inside act that is part of the wait, outside React reports
// it, on whichever machine is slow enough to see it happen.
import { readFile } from 'node:fs/promises'
import { act } from '@testing-library/react'

export const readBytes = async (file: string): Promise<Buffer> => act(async () => readFile(file))

export const readText = async (file: string): Promise<string> =>
  act(async () => readFile(file, 'utf8'))
