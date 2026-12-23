// Carries what an earlier version saved for its page, which loaded from disk, over to the origin
// the page loads from now. The first load of a profile goes to an empty page of that origin; the
// entries are written there, then a marker, and only an origin that holds the marker ever opens
// the app's page. So the copy lands before the app wrote anything, and never on top of it.
import { readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { app, dialog, session, type BrowserWindow, type WebContents } from 'electron'
import log from 'electron-log/main'
import { APP_PAGE_URL, HANDOVER_APP_URL, ORIGIN_HANDOVER_KEY } from '../shared/app-origin'
import { replaceFile } from './atomic-write'
import {
  checkNativePin,
  copyStorageDirectory,
  readFileOriginEntries,
  type StorageEntry
} from './storage-reader'

/**
How a finished handover ended, as the status file says it
*/
type HandoverStatus = 'confirmed' | 'skipped'

/**
How long one attempt may take before the user is asked: far over the half second it needs
@internal exported for tests
*/
export const HANDOVER_BOUND_MS = 30_000

/**
Why each step's failure kept the work from being carried over, as the user reads it
*/
const PHRASES = {
  copy: 'its saved data could not be copied',
  pin: 'a part of this app that reads its saved data is missing or was changed',
  read: 'its saved data could not be read',
  load: 'this version did not open its first page',
  profile: 'this version keeps its data in an unexpected folder',
  find: 'this version could not open its own storage',
  write: 'this version could not store it',
  bound: 'it took too long',
  skip: 'your choice to continue without it could not be saved',
  other: 'something unexpected went wrong'
} as const

/**
A step that can fail: one that kept the work back, or the app's own page after it
*/
type Step = keyof typeof PHRASES | 'page'

interface Failure {
  readonly step: Step
  readonly reason: string
}

/**
What reading the earlier version's saved entries came to
*/
export type HandoverRead = Failure | { readonly entries: readonly StorageEntry[] }

/**
A step that failed. Its message goes to the log, so it never holds a saved key or value.
*/
class HandoverError extends Error {
  readonly step: Step

  constructor(step: Step, reason: string) {
    super(reason)
    this.name = 'HandoverError'
    this.step = step
  }
}

/**
The message of a main-process error and of its cause: the database says only in the cause why it
did not open
*/
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error'
  const { message, cause } = error
  return cause instanceof Error ? `${message}: ${cause.message}` : message
}

const statusFile = (userData: string): string => path.join(userData, 'storage-handover.json')

/**
Whether the profile's status file does not say that its handover is over
*/
export function isHandoverPending(userData: string): boolean {
  try {
    const status: unknown = JSON.parse(readFileSync(statusFile(userData), 'utf8'))
    const hasStatus = typeof status === 'object' && status !== null && 'handover' in status
    return !hasStatus || (status.handover !== 'confirmed' && status.handover !== 'skipped')
  } catch {
    return true
  }
}

interface ReaderDependencies {
  readonly copyStorageDirectory: typeof copyStorageDirectory
  /**
  Throws unless the database's native module is the one the build shipped
  */
  readonly checkPin: () => void
  readonly readFileOriginEntries: typeof readFileOriginEntries
}

const READER: ReaderDependencies = {
  copyStorageDirectory,
  checkPin: () => {
    const level = createRequire(__filename).resolve('classic-level/package.json')
    checkNativePin(path.dirname(level), path.join(__dirname, 'native-pin.json'))
  },
  readFileOriginEntries
}

/**
Copies the earlier version's database before it returns, so a call before the app is ready comes
before the browser opens the original, then reads the copy. Never rejects: whoever awaits it may
do so long after it failed.
*/
export async function startHandoverRead(
  userData: string,
  dependencies: ReaderDependencies = READER
): Promise<HandoverRead> {
  const scratch = path.join(userData, 'storage-handover-read')
  let step: Step = 'copy'
  try {
    const source = path.join(userData, 'Local Storage', 'leveldb')
    const copied = dependencies.copyStorageDirectory(source, scratch)
    log.info(`origin handover: copy ${copied}`)
    if (copied === 'absent') return { entries: [] }
    step = 'pin'
    dependencies.checkPin()
    step = 'read'
    const entries = await dependencies.readFileOriginEntries(scratch)
    log.info(`origin handover: read ${String(entries.length)} entries`)
    return { entries }
  } catch (error) {
    try {
      await rm(scratch, { recursive: true, force: true })
    } catch (error_) {
      log.warn(`origin handover: could not remove the copy: ${describeError(error_)}`)
    }
    return { step, reason: describeError(error) }
  }
}

/**
What runs in the handover page, as text: a function whose own source is sent would be rewritten by
the build. `find` looks for the marker, `write` stores the entries `text` holds and marks them
copied, `skip` marks the origin without them. Every step starts with the look for a marker, in one
task with its write, so one that runs late never touches storage the app's page may have used. With
`canReplaceSkip` a marker that `skip` set counts as none.

It answers with one word, or else with the reason it failed after undoing what it did. The reason
is an error's name or a phrase from here, as the storage's own messages quote the entry.
*/
const PAGE_TASK = `(step, text, canReplaceSkip) => {
  const MARKER = ${JSON.stringify(ORIGIN_HANDOVER_KEY)}
  const SKIPPED = '{"status":"skipped"}'
  const undo = []
  let reason
  const check = (isGood, phrase) => {
    if (isGood) return
    reason = phrase
    throw new Error(phrase)
  }
  const put = (key, value) => {
    undo.unshift([key, localStorage.getItem(key)])
    localStorage.setItem(key, value)
  }
  const isPair = (entry) =>
    Array.isArray(entry) && entry.length === 2 && entry.every((part) => typeof part === 'string')
  try {
    check(location.href === ${JSON.stringify(HANDOVER_APP_URL)}, 'the handover page is not open')
    const found = localStorage.getItem(MARKER)
    if (found !== null && found !== SKIPPED) return 'copied'
    if (found !== null && !canReplaceSkip) return 'skipped'
    if (step === 'find') return 'absent'
    let marker = SKIPPED
    if (step === 'write') {
      const entries = JSON.parse(text)
      check(
        Array.isArray(entries) && entries.every((entry) => isPair(entry) && entry[0] !== MARKER),
        'the entries are not pairs of text'
      )
      for (const [key, value] of entries) put(key, value)
      check(
        entries.every(([key, value]) => localStorage.getItem(key) === value),
        'an entry reads back differently'
      )
      marker = JSON.stringify({ status: 'copied', keys: entries.length })
    }
    put(MARKER, marker)
    check(localStorage.getItem(MARKER) === marker, 'the marker reads back differently')
    return 'written'
  } catch (error) {
    reason ??= error.name
    let isUndone = true
    for (const [key, value] of undo) {
      try {
        if (value === null) localStorage.removeItem(key)
        else localStorage.setItem(key, value)
      } catch {
        isUndone = false
      }
    }
    return isUndone ? reason : reason + ', and not all of it was undone'
  }
}`

type PageStep = 'find' | 'write' | 'skip'

/**
The marker the page found, or `absent` from a look for it, or `written` from a step that set it
*/
type PageAnswer = 'copied' | 'skipped' | 'absent' | 'written'

type HandoverWindow = Pick<BrowserWindow, 'isDestroyed' | 'loadURL'> & {
  readonly webContents: Pick<WebContents, 'executeJavaScript'>
}

async function runPageTask(
  win: HandoverWindow,
  step: PageStep,
  { text = '', canReplaceSkip = false } = {}
): Promise<PageAnswer> {
  const code = `(${PAGE_TASK})(${JSON.stringify(step)}, ${JSON.stringify(text)}, ${String(canReplaceSkip)})`
  let result: unknown
  try {
    result = await win.webContents.executeJavaScript(code)
  } catch (error) {
    // The script holds the entries, and an error's message may quote it
    const name = error instanceof Error ? error.name : 'unknown error'
    throw new HandoverError(step, `the page task did not run: ${name}`)
  }
  const known: PageAnswer[] = ['copied', 'skipped', step === 'find' ? 'absent' : 'written']
  const answer = known.find((word) => word === result)
  if (answer !== undefined) return answer
  throw new HandoverError(
    step,
    typeof result === 'string' ? result : 'the page task gave no answer'
  )
}

/**
Awaits a step of an attempt, and throws instead of going on once the attempt is over
*/
type Settle = <T>(work: Promise<T>) => Promise<T>

/**
Runs one attempt for at most `HANDOVER_BOUND_MS`, then fails at `step`. An attempt that is over,
by its time or because the window closed, takes no further step.
*/
async function withinBound<T>(
  win: HandoverWindow,
  step: Step,
  attempt: (settle: Settle) => Promise<T>
): Promise<T> {
  let isOver = false
  const settle: Settle = async (work) => {
    const result = await work
    if (isOver || win.isDestroyed()) throw new Error('The attempt is over')
    return result
  }
  const bound = Promise.withResolvers<never>()
  const timer = setTimeout(() => {
    isOver = true
    bound.reject(new HandoverError(step, `no end after ${String(HANDOVER_BOUND_MS)} ms`))
  }, HANDOVER_BOUND_MS)
  try {
    return await Promise.race([attempt(settle), bound.promise])
  } finally {
    clearTimeout(timer)
  }
}

async function awaitLoad(step: Step, load: Promise<void>): Promise<void> {
  try {
    await load
  } catch (error) {
    throw new HandoverError(step, describeError(error))
  }
}

/**
Opens the app's page. Call it only once the page task said that the origin holds a marker.
*/
async function openPage(win: HandoverWindow): Promise<void> {
  if (!win.isDestroyed()) await awaitLoad('page', win.loadURL(APP_PAGE_URL))
}

function flush(): void {
  session.defaultSession.flushStorageData()
  log.info('origin handover: flushed')
}

/**
Ends the handover for every later start. One that cannot be saved only costs the next start
another look: it finds the marker.
*/
async function saveStatus(handover: HandoverStatus): Promise<void> {
  try {
    const file = statusFile(app.getPath('userData'))
    await replaceFile(file, Buffer.from(JSON.stringify({ handover })), false)
    log.info(`origin handover: ${handover}`)
  } catch (error) {
    log.warn(`origin handover: could not save the status file: ${describeError(error)}`)
  }
}

interface HandoverDependencies {
  readonly startRead: (userData: string) => Promise<HandoverRead>
}

const PRODUCTION: HandoverDependencies = { startRead: startHandoverRead }

interface Handover {
  readonly win: HandoverWindow
  readonly startRead: HandoverDependencies['startRead']
  /**
  The newest read; it may outlive the attempt that started it
  */
  read: Promise<HandoverRead>
  /**
  Whether this start saw the origin without a marker: one found later is its own
  */
  wasUnmarked: boolean
  /**
  Whether the last Continue without failed. Its marker may still land at any time, however often
  the user has chosen to try again since.
  */
  hasFailedSkip: boolean
}

/**
One attempt to carry the entries over and open the app's page. The start's first attempt comes
with `firstLoad`, the load of the handover page; a Retry comes without and starts over.
*/
async function carryOver(handover: Handover, firstLoad?: Promise<void>): Promise<void> {
  const { win, startRead, hasFailedSkip } = handover
  const isFound = await withinBound(win, 'bound', async (settle) => {
    let load = firstLoad
    if (load === undefined) {
      // The older read removes its copy when it ends, and the new copy goes to the same folder
      await settle(handover.read)
      handover.read = startRead(app.getPath('userData'))
      load = win.loadURL(HANDOVER_APP_URL)
    }
    await settle(awaitLoad('load', load))
    const storage = session.defaultSession.getStoragePath() ?? ''
    if (path.relative(app.getPath('userData'), storage) !== '') {
      throw new HandoverError('profile', 'the browser keeps its data outside the profile')
    }
    // No page of the app ever ran on a marker of this start's failed skip, so the copy may replace it
    const canReplaceSkip = hasFailedSkip && handover.wasUnmarked
    if ((await settle(runPageTask(win, 'find', { canReplaceSkip }))) !== 'absent') return true
    handover.wasUnmarked = true
    const read = await settle(handover.read)
    if ('step' in read) throw new HandoverError(read.step, read.reason)
    log.info(`origin handover: writing ${String(read.entries.length)} entries`)
    const text = JSON.stringify(read.entries)
    await settle(runPageTask(win, 'write', { text, canReplaceSkip: hasFailedSkip }))
    return false
  })
  // Only a marker an earlier start wrote is known to be on disk
  if (isFound && firstLoad !== undefined) await saveStatus('confirmed')
  else flush()
  await openPage(win)
}

/**
Marks the origin as one that starts empty, then opens the app's page. When the entries landed
after their attempt was over, they stay, and the next start confirms them.
*/
async function continueWithout({ win }: Handover): Promise<void> {
  const marker = await withinBound(win, 'skip', async (settle) => settle(runPageTask(win, 'skip')))
  flush()
  if (marker === 'copied') log.info('origin handover: the entries had landed late, and stay')
  else await saveStatus('skipped')
  await openPage(win)
}

const RETRY = 'Retry'
const QUIT = 'Quit'
const CONTINUE = 'Continue without'

/**
Asks what to do about a failed step; closing the box is Quit
*/
async function ask(step: Step): Promise<string | undefined> {
  const buttons = [RETRY, QUIT]
  let message = 'The app could not open its page.'
  let detail = 'Nothing was deleted. Choose Retry to open it again.'
  if (step !== 'page') {
    message = `The saved work of the earlier version could not be carried over: ${PHRASES[step]}.`
    detail =
      'Nothing was deleted: the earlier version still has it. If an earlier version is open, close it and choose Retry.'
  }
  // Without its own marker the origin cannot start empty, and with the entries it does not
  if (step !== 'page' && step !== 'skip') {
    buttons.push(CONTINUE)
    detail += `\n\n${CONTINUE} starts with empty saved state and is final for this version: it will not offer to carry the work over again. Keep the earlier exe to get back to that work.`
  }
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    title: 'MZ Plugin Studio',
    message,
    detail,
    buttons,
    defaultId: buttons.indexOf(RETRY),
    cancelId: buttons.indexOf(QUIT)
  })
  return buttons[response]
}

/**
The step `work` failed at, if any. A closed window ends the handover, whatever failed.
*/
async function failedStep(
  win: HandoverWindow,
  work: () => Promise<void>
): Promise<Step | undefined> {
  try {
    await work()
    return undefined
  } catch (error) {
    if (win.isDestroyed()) return undefined
    const isKnown = error instanceof HandoverError
    const step = isKnown ? error.step : 'other'
    let reason = 'unknown error'
    if (error instanceof Error) reason = isKnown ? error.message : error.name
    log.error(`origin handover: failed at ${step}: ${reason}`)
    return step
  }
}

/**
Carries the entries of `read` over to the page's origin in `win`, which `firstLoad` is loading the
handover page into, and then opens the app's page; an origin that already holds the marker only
gets its page. Any failure asks the user, and the app's page stays closed until the origin holds
a marker.
*/
export async function carryStorage(
  win: HandoverWindow,
  firstLoad: Promise<void>,
  read: Promise<HandoverRead>,
  { startRead }: HandoverDependencies = PRODUCTION
): Promise<void> {
  const handover: Handover = { win, startRead, read, wasUnmarked: false, hasFailedSkip: false }
  let step = await failedStep(win, async () => carryOver(handover, firstLoad))
  while (step !== undefined) {
    const answer = await ask(step)
    if (win.isDestroyed()) return
    if (answer === RETRY) {
      step = await failedStep(win, async () => carryOver(handover))
    } else if (answer === CONTINUE) {
      step = await failedStep(win, async () => continueWithout(handover))
      // Once it got as far as the app's page, the origin starts empty for good
      handover.hasFailedSkip = step !== undefined && step !== 'page'
    } else {
      app.quit()
      return
    }
  }
}
