// Carrying the work an earlier version saved over to the page's own origin: the order of the
// steps, what every failure and every answer leave behind, and that no path opens the app's page
// before its origin holds the marker
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { inspect } from 'node:util'
import log from 'electron-log/main'
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance
} from 'vitest'
import {
  describeValue,
  readExpected,
  V190_PROFILE_DIR,
  type ExpectedValue
} from '../../e2e/fixtures/profile-fixture'
import {
  carryStorage,
  HANDOVER_BOUND_MS,
  isHandoverPending,
  startHandoverRead,
  type HandoverRead
} from '../../src/main/storage-handover'
import {
  checkNativePin,
  copyStorageDirectory,
  readFileOriginEntries,
  type StorageEntry
} from '../../src/main/storage-reader'
import { HANDOVER_APP_URL, ORIGIN_HANDOVER_KEY } from '../../src/shared/app-origin'
import { afterAllTests } from '../helpers/after-all-tests'
import { closeWorld, counted, FakeWindow, openWorld, world } from '../helpers/handover-window'
import {
  BYTE_ONE,
  BYTE_TWO,
  HIGH_SURROGATE,
  LINE_SEPARATOR,
  PARAGRAPH_SEPARATOR
} from '../helpers/characters'

vi.mock<Record<'app' | 'dialog' | 'session', unknown>>(import('electron'), async () => {
  const { fakeElectron } = await import('../helpers/handover-window')
  return fakeElectron
})
vi.mock(import('../../src/main/atomic-write'), async (importOriginal) => {
  const actual = await importOriginal()
  const { world: seen } = await import('../helpers/handover-window')
  return {
    ...actual,
    replaceFile: async (target: string, bytes: Uint8Array, doesExist: boolean) => {
      seen.events.push(`status ${path.basename(target)}`)
      const failure = seen.statusFailures.shift()
      if (failure !== undefined) throw failure
      await actual.replaceFile(target, bytes, doesExist)
    }
  }
})
vi.mock(import('classic-level'), async (importOriginal) => {
  const actual = await importOriginal()
  const { world: seen } = await import('../helpers/handover-window')
  return {
    ...actual,
    get ClassicLevel() {
      seen.events.push('import')
      const failure = seen.importFailures.shift()
      if (failure !== undefined) throw failure
      return actual.ClassicLevel
    }
  }
})

// They stand for the user's own work, which may show up nowhere but in the storage
const SECRET_KEY = 'secret-key-7731'
const SECRET_VALUE = 'secret-value-9042'
const ENTRIES: readonly StorageEntry[] = [
  ['first', 'one'],
  [SECRET_KEY, SECRET_VALUE],
  ['last', 'three']
]
const KEYS = ENTRIES.map(([key]) => key)
const COPIED = '{"status":"copied","keys":3}'
const SKIPPED = '{"status":"skipped"}'
const STATUS_FILE = 'storage-handover.json'
const SCRATCH = 'storage-handover-read'

const DESCRIBES = 14
const ended = { describes: 0, paths: 0 }

/**
Describe blocks run in shuffled order: the count prints once the last of them ends
*/
function handoverProblems(): string[] {
  ended.describes += 1
  if (ended.describes < DESCRIBES) return []
  process.stdout.write(`handover paths ${String(ended.paths)}\n`)
  const problems: string[] = []
  if (ended.paths === 0) problems.push('no handover ran')
  if (counted.bareLoads > 0) problems.push("the app's page opened on an origin without a marker")
  return problems
}

function prepare(): void {
  openWorld()
  vi.clearAllMocks()
}

/**
As `prepare`, with a clock only the test moves
*/
function prepareClock(): void {
  prepare()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
}

function finish(): void {
  vi.useRealTimers()
  closeWorld()
}

interface Handover {
  read?: HandoverRead | Promise<HandoverRead>
  startRead?: () => HandoverRead | Promise<HandoverRead>
}

const goodRead = (): HandoverRead => ({ entries: ENTRIES })
const failedRead = (step: 'copy' | 'pin' | 'read'): HandoverRead => ({
  step,
  reason: `${step} broke`
})
const never = async (): Promise<never> => Promise.withResolvers<never>().promise

async function carry(win: FakeWindow, handover: Handover = {}): Promise<void> {
  ended.paths += 1
  const { read = goodRead(), startRead = goodRead } = handover
  await carryStorage(win, win.loadURL(HANDOVER_APP_URL), Promise.resolve(read), {
    startRead: async (userData) => {
      world.events.push(userData === world.userData ? 'read again' : `read ${userData}`)
      return await startRead()
    }
  })
}

/**
Moves the clock `times` whole bounds on
*/
const passBound = async (times = 1): Promise<void> => {
  await vi.advanceTimersByTimeAsync(HANDOVER_BOUND_MS * times)
}

/**
A handover whose copy failed and whose Continue without then hangs until its time is over
*/
async function carryPastSkip(win: FakeWindow, startRead = goodRead): Promise<void> {
  const carried = carry(win, { read: failedRead('copy'), startRead })
  await vi.advanceTimersByTimeAsync(0)
  await passBound()
  await carried
}

function statusOnDisk(): string {
  const file = path.join(world.userData, STATUS_FILE)
  return existsSync(file) ? readFileSync(file, 'utf8') : 'none'
}

interface Left {
  marker: string
  status: string
  keys: string[]
}

/**
What a handover left: the marker, the status file, and the other keys of the storage
*/
const left = (win: FakeWindow): Left => ({
  marker: win.saved.get(ORIGIN_HANDOVER_KEY) ?? 'none',
  status: statusOnDisk(),
  keys: win.saved
    .keys()
    .filter((key) => key !== ORIGIN_HANDOVER_KEY)
    .toArray()
})
const NOTHING: Left = { marker: 'none', status: 'none', keys: [] }
const CARRIED: Left = { marker: COPIED, status: 'none', keys: KEYS }
const CARRIED_AGAIN = 'read again, load handover, find, write, flush, load page'
const SKIPPED_OVER: Left = { marker: SKIPPED, status: '{"handover":"skipped"}', keys: [] }

type LogMock = MockInstance<(...params: unknown[]) => void>
const info: LogMock = vi.mocked(log.info)
const warn: LogMock = vi.mocked(log.warn)
const error: LogMock = vi.mocked(log.error)

const logLines = (): string[] =>
  [info, warn, error]
    .flatMap(({ mock }) => mock.calls)
    .map((line) => inspect(line, { depth: 9, maxStringLength: Infinity }))
const isLogged = (text: string): boolean => logLines().includes(inspect([text]))

/**
Which of the secrets a log line, a message box, a page's answer or the status file shows
*/
function leaks(win?: FakeWindow): string[] {
  const shown = inspect([logLines(), world.boxes, win?.results, statusOnDisk()], {
    depth: 9,
    maxArrayLength: Infinity,
    maxStringLength: Infinity
  })
  return [SECRET_KEY, SECRET_VALUE].filter((secret) => shown.includes(secret))
}

/**
A refusal that quotes what it refused and the secrets, as the browser's own message quotes the key
*/
const quota = (key: string, value: string): Error =>
  new DOMException(
    `Setting '${key}' to '${value}' for ${SECRET_KEY} ${SECRET_VALUE} exceeded the quota.`,
    'QuotaExceededError'
  )
const isMarker = (key: string): boolean => key === ORIGIN_HANDOVER_KEY
const refuseMarker = (key: string, value: string): Error | undefined =>
  isMarker(key) ? quota(key, value) : undefined
const refuseLast = (key: string, value: string): Error | undefined =>
  key === 'last' ? quota(key, value) : undefined

const throwing = (message: string) => (): never => {
  throw new Error(message)
}

const requireHere = createRequire(import.meta.url)
const LEVEL = path.dirname(requireHere.resolve('classic-level/package.json'))
const BINDING = `prebuilds/${process.platform}-${process.arch}/classic-level.node`

function checkInstalledPin(): void {
  const pin = path.join(world.userData, 'native-pin.json')
  const bytes = readFileSync(path.join(LEVEL, BINDING))
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  writeFileSync(pin, JSON.stringify({ file: BINDING, sha256 }))
  checkNativePin(LEVEL, pin)
  world.events.push('pinned')
}

/**
A read with every real part, the native module checked against a pin of the installed one
*/
const readSaved = async (): Promise<HandoverRead> =>
  startHandoverRead(world.userData, {
    copyStorageDirectory: (source, target) => {
      world.events.push('copy')
      return copyStorageDirectory(source, target)
    },
    checkPin: checkInstalledPin,
    readFileOriginEntries
  })

const databaseFolder = (): string => path.join(world.userData, 'Local Storage/leveldb')

function saveProfile(): void {
  const source = path.join(V190_PROFILE_DIR, 'Local Storage/leveldb')
  cpSync(source, databaseFolder(), { recursive: true })
}

/**
A database whose one entry is in an encoding no version ever wrote
*/
async function saveUnknownEncoding(): Promise<void> {
  mkdirSync(databaseFolder(), { recursive: true })
  const { ClassicLevel } = await import('classic-level')
  const database = new ClassicLevel(databaseFolder())
  await database.put(`_file://\0${BYTE_ONE}${SECRET_KEY}`, `${BYTE_TWO}${SECRET_VALUE}`)
  await database.close()
}

/**
The fixture's description of each entry a read gave back; empty for a failed one
*/
const describeRead = (read: HandoverRead): Map<string, ExpectedValue> =>
  new Map('entries' in read ? read.entries.map(([key, value]) => [key, describeValue(value)]) : [])

describe('handover status file', () => {
  beforeEach(prepare)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it.each(['{"handover":"confirmed"}', '{"handover":"skipped"}'])('ends it with %s', (text) => {
    writeFileSync(path.join(world.userData, STATUS_FILE), text)

    expect(isHandoverPending(world.userData)).toBe(false)
  })

  it.each(['', '{"handover":', 'null', '"confirmed"', '{"handover":"copied"}', '{}'])(
    'leaves it pending with %j',
    (text) => {
      writeFileSync(path.join(world.userData, STATUS_FILE), text)

      expect(isHandoverPending(world.userData)).toBe(true)
    }
  )

  it('leaves it pending when missing, or a folder', () => {
    expect(isHandoverPending(world.userData)).toBe(true)

    mkdirSync(path.join(world.userData, STATUS_FILE))

    expect(isHandoverPending(world.userData)).toBe(true)
  })
})

describe('handover read', () => {
  beforeEach(prepare)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it('gives back every entry, checking the native module before it loads it', async () => {
    expect.assertions(4)

    saveProfile()
    const count = String(readExpected().size)

    const read = await readSaved()

    expect(describeRead(read)).toStrictEqual(readExpected())
    expect(world.events).toStrictEqual(['copy', 'pinned', 'import'])
    expect(readdirSync(world.userData)).not.toContain(SCRATCH)
    expect(logLines()).toStrictEqual([
      inspect(['origin handover: copy copied']),
      inspect([`origin handover: read ${count} entries`])
    ])
  })

  it('has its copy before it returns, as the browser opens the original once ready', async () => {
    expect.assertions(2)

    saveProfile()
    const read = readSaved()
    const scratch = path.join(world.userData, SCRATCH)

    expect(readdirSync(scratch)).toContain('CURRENT')
    await expect(read).resolves.toHaveProperty('entries')
  })

  it('finds nothing in a new profile, without touching the native module', async () => {
    expect.assertions(3)

    await expect(readSaved()).resolves.toStrictEqual({ entries: [] })
    expect(world.events).toStrictEqual(['copy'])
    expect(isLogged('origin handover: copy absent')).toBe(true)
  })
})

describe('handover read that fails', () => {
  beforeEach(prepare)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it('says so when the database cannot be copied', async () => {
    expect.assertions(3)

    mkdirSync(path.dirname(databaseFolder()))
    writeFileSync(databaseFolder(), SECRET_VALUE)
    const read = await readSaved()

    expect(read).toHaveProperty('step', 'copy')
    expect(inspect(read)).toContain('ENOTDIR')
    expect(inspect(read)).not.toContain(SECRET_VALUE)
  })

  it('says so when the build left no pin, and never loads the module', async () => {
    expect.assertions(4)

    saveProfile()
    const read = await startHandoverRead(world.userData)

    expect(read).toHaveProperty('step', 'pin')
    expect(inspect(read)).toMatch(/ENOENT.*native-pin\.json/)
    expect(world.events).toStrictEqual([])
    expect(readdirSync(world.userData)).toStrictEqual(['Local Storage'])
  })

  it('says so when the module cannot be imported', async () => {
    expect.assertions(2)

    saveProfile()
    world.importFailures.push(new Error('Cannot find package'))

    await expect(readSaved()).resolves.toStrictEqual({
      step: 'read',
      reason: 'Cannot find package'
    })
    expect(readdirSync(world.userData)).not.toContain(SCRATCH)
  })

  it('says why the database does not open, not only that it does not', async () => {
    expect.assertions(3)

    saveProfile()
    writeFileSync(path.join(databaseFolder(), 'CURRENT'), 'MANIFEST-000404\n')
    const read = await readSaved()

    expect(read).toHaveProperty('step', 'read')
    expect(inspect(read)).toMatch(/Database failed to open: .*MANIFEST-000404/)
    expect(readdirSync(world.userData)).not.toContain(SCRATCH)
  })

  it('never quotes an entry it cannot decode', async () => {
    expect.assertions(2)

    await saveUnknownEncoding()

    await expect(readSaved()).resolves.toStrictEqual({
      step: 'read',
      reason: 'Saved entry 0 has a value that cannot be read: byte 0x02'
    })
    expect(leaks()).toStrictEqual([])
  })
})

describe('first start after the upgrade', () => {
  beforeEach(prepare)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it('writes every entry, then the marker, and only then opens the page', async () => {
    expect.assertions(5)

    const win = new FakeWindow()
    await carry(win)

    expect(world.events).toStrictEqual(['load handover', 'find', 'write', 'flush', 'load page'])
    expect(left(win)).toStrictEqual(CARRIED)
    expect(win.sets).toStrictEqual([...KEYS, ORIGIN_HANDOVER_KEY])
    expect(logLines()).toStrictEqual([
      inspect(['origin handover: writing 3 entries']),
      inspect(['origin handover: flushed'])
    ])
    expect(leaks(win)).toStrictEqual([])
  })

  it('hands the page the entries as JSON text and nothing else', async () => {
    expect.assertions(3)

    const entries: StorageEntry[] = [
      ['quotes', '"); \' \\ ` ${text}'],
      ['line ends', `${LINE_SEPARATOR}${PARAGRAPH_SEPARATOR}\r\n\0`],
      ['half a pair', HIGH_SURROGATE],
      ['empty', ''],
      ['__proto__', '速度 🗡']
    ]
    const win = new FakeWindow()
    await carry(win, { read: { entries } })

    expect(win.sent).toStrictEqual(['', JSON.stringify(entries)])
    expect([...win.saved].slice(0, -1)).toStrictEqual(entries)
    expect(win.results).toStrictEqual(['absent', 'written'])
  })

  it('sets the marker when nothing was saved', async () => {
    expect.assertions(2)

    const win = new FakeWindow()
    await carry(win, { read: { entries: [] } })

    expect(left(win)).toStrictEqual({ ...NOTHING, marker: '{"status":"copied","keys":0}' })
    expect(world.events.at(-1)).toBe('load page')
  })

  it('overwrites a key both origins hold and leaves the others alone', async () => {
    expect.assertions(1)

    const win = new FakeWindow()
    win.saved.set('own', 'kept').set('first', 'stale')
    await carry(win)

    expect([...win.saved]).toStrictEqual([
      ['own', 'kept'],
      ...ENTRIES,
      [ORIGIN_HANDOVER_KEY, COPIED]
    ])
  })
})

describe('later start', () => {
  beforeEach(prepare)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it.each([
    [COPIED, '', never],
    [SKIPPED, '{"handover":', never],
    [COPIED, 'null', () => failedRead('copy')]
  ])(
    'confirms the marker %s over the status file %j, whatever the read does',
    async (marker, status, read) => {
      expect.assertions(4)

      const win = new FakeWindow()
      win.saved.set(ORIGIN_HANDOVER_KEY, marker).set('own', 'kept')
      writeFileSync(path.join(world.userData, STATUS_FILE), status)
      await carry(win, { read: read() })

      expect(world.events).toStrictEqual([
        'load handover',
        'find',
        `status ${STATUS_FILE}`,
        'load page'
      ])
      expect(left(win)).toStrictEqual({
        marker,
        status: '{"handover":"confirmed"}',
        keys: ['own']
      })
      expect(isHandoverPending(world.userData)).toBe(false)
      expect(logLines()).toStrictEqual([inspect(['origin handover: confirmed'])])
    }
  )

  it('opens the page even when the status file cannot be written', async () => {
    expect.assertions(3)

    const win = new FakeWindow()
    win.saved.set(ORIGIN_HANDOVER_KEY, COPIED)
    world.statusFailures.push(new Error('ENOSPC: no space left'))
    await carry(win)

    expect(world.events.at(-1)).toBe('load page')
    expect(left(win)).toStrictEqual({ ...NOTHING, marker: COPIED })
    expect(isLogged('origin handover: could not save the status file: ENOSPC: no space left')).toBe(
      true
    )
  })
})

/**
Entries whose JSON text is not pairs of text
*/
const MALFORMED = Object.assign([...ENTRIES], { toJSON: () => [[SECRET_KEY, 1]] })
const STORE = 'this version could not store it'

interface FailureCase {
  what: string
  /**
  Why, as the message box says it, and the end of the log line
  */
  phrase: string
  line: string
  read?: () => HandoverRead
  setUp?: (win: FakeWindow) => unknown
}

const FAILURES: FailureCase[] = [
  {
    what: 'a failed copy',
    phrase: 'its saved data could not be copied',
    line: 'copy: copy broke',
    read: () => failedRead('copy')
  },
  {
    what: 'a refused module',
    phrase: 'a part of this app that reads its saved data is missing or was changed',
    line: 'pin: pin broke',
    read: () => failedRead('pin')
  },
  {
    what: 'a failed read',
    phrase: 'its saved data could not be read',
    line: 'read: read broke',
    read: () => failedRead('read')
  },
  {
    what: 'a handover page that does not load',
    phrase: 'this version did not open its first page',
    line: 'load: ERR_FAILED (-2)',
    setUp: (win) => win.when('load handover', throwing('ERR_FAILED (-2)'))
  },
  {
    what: 'another page in its place',
    phrase: 'this version could not open its own storage',
    line: 'find: the handover page is not open',
    setUp: (win) =>
      win.when('find', () => {
        win.address = 'chrome-error://chromewebdata/'
      })
  },
  {
    what: 'storage outside the profile',
    phrase: 'this version keeps its data in an unexpected folder',
    line: 'profile: the browser keeps its data outside the profile',
    setUp: () => {
      world.storagePath = path.join(world.userData, 'Partitions')
    }
  },
  {
    what: 'a script that does not run',
    phrase: STORE,
    line: 'write: the page task did not run: Error',
    setUp: (win) => win.when('write', throwing(`Unexpected token ${SECRET_KEY} ${SECRET_VALUE}`))
  },
  {
    what: 'an answer the page task never gives',
    phrase: STORE,
    line: 'write: the page task gave no answer',
    setUp: (win) => {
      win.refuse = refuseLast
      win.when('write done', () => ({ [SECRET_KEY]: SECRET_VALUE }))
    }
  },
  {
    what: 'entries that are not pairs of text',
    phrase: STORE,
    line: 'write: the entries are not pairs of text',
    read: () => ({ entries: MALFORMED })
  },
  {
    what: 'an entry under the key of the marker',
    phrase: STORE,
    line: 'write: the entries are not pairs of text',
    read: () => ({ entries: [...ENTRIES, [ORIGIN_HANDOVER_KEY, SECRET_VALUE]] })
  },
  {
    what: 'full storage',
    phrase: STORE,
    line: 'write: QuotaExceededError',
    setUp: (win) => {
      win.refuse = refuseLast
    }
  },
  {
    what: 'storage full at the marker',
    phrase: STORE,
    line: 'write: QuotaExceededError',
    setUp: (win) => {
      win.refuse = refuseMarker
    }
  },
  {
    what: 'an entry that reads back differently',
    phrase: STORE,
    line: 'write: an entry reads back differently',
    setUp: (win) => {
      win.distort = (key, value) => (key === SECRET_KEY ? value.slice(1) : value)
    }
  },
  {
    what: 'a marker that reads back differently',
    phrase: STORE,
    line: 'write: the marker reads back differently',
    setUp: (win) => {
      win.distort = (key, value) => (isMarker(key) ? value.slice(1) : value)
    }
  }
]

describe('handover that fails', () => {
  beforeEach(prepare)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it.each(FAILURES)(
    'asks after $what, and Quit leaves nothing behind',
    async ({ phrase, line, read = goodRead, setUp }) => {
      expect.assertions(5)

      const win = new FakeWindow()
      setUp?.(win)
      world.answers.push('Quit')
      await carry(win, { read: read() })

      expect(left(win)).toStrictEqual(NOTHING)
      expect(world.events.slice(-2)).toStrictEqual(['ask', 'quit'])
      expect(world.boxes.map(({ message }) => message)).toStrictEqual([
        `The saved work of the earlier version could not be carried over: ${phrase}.`
      ])
      expect(isLogged(`origin handover: failed at ${line}`)).toBe(true)
      expect(leaks(win)).toStrictEqual([])
    }
  )

  it('gives an overwritten key its value back and removes the added ones', async () => {
    expect.assertions(1)

    const earlier: [string, string][] = [
      ['own', 'kept'],
      ['first', 'earlier'],
      ['last', '']
    ]
    const win = new FakeWindow()
    for (const [key, value] of earlier) win.saved.set(key, value)
    win.refuse = refuseMarker
    world.answers.push('Quit')
    await carry(win)

    expect([...win.saved]).toStrictEqual(earlier)
  })

  it('undoes the rest, and says so, when the storage refuses an old value too', async () => {
    expect.assertions(3)

    const win = new FakeWindow()
    win.saved.set('last', 'earlier')
    win.refuse = (key, value) =>
      value === 'earlier' || isMarker(key) ? quota(key, value) : undefined
    world.answers.push('Quit')
    await carry(win)

    expect([...win.saved]).toStrictEqual([['last', 'three']])
    expect(
      isLogged('origin handover: failed at write: QuotaExceededError, and not all of it was undone')
    ).toBe(true)
    expect(leaks(win)).toStrictEqual([])
  })
})

describe('question after a failure', () => {
  beforeEach(prepare)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it('says what is at stake, and closing the box is Quit', async () => {
    expect.assertions(4)

    world.answers.push('Quit')
    await carry(new FakeWindow(), { read: failedRead('read') })
    const [box] = world.boxes

    expect(box).toMatchObject({
      buttons: ['Retry', 'Quit', 'Continue without'],
      defaultId: 0,
      cancelId: 1
    })
    expect(box?.detail).toContain('Nothing was deleted: the earlier version still has it.')
    expect(box?.detail).toContain('If an earlier version is open, close it and choose Retry.')
    expect(box?.detail).toMatch(/empty saved state.*final for this version.*Keep the earlier exe/s)
  })

  it('comes after a failure no one foresaw too, and a Retry gets through', async () => {
    expect.assertions(4)

    const win = new FakeWindow()
    world.flushFailures.push(new TypeError(SECRET_VALUE))
    world.answers.push('Retry')
    await carry(win)

    expect(world.events.join(', ')).toBe(
      'load handover, find, write, ask, read again, load handover, find, flush, load page'
    )
    expect(left(win)).toStrictEqual(CARRIED)
    expect(isLogged('origin handover: failed at other: TypeError')).toBe(true)
    expect(leaks(win)).toStrictEqual([])
  })

  it('is about the app page alone when only that does not open', async () => {
    expect.assertions(4)

    const win = new FakeWindow().when('load page', throwing('ERR_FAILED (-2)'))
    world.answers.push('Retry')
    await carry(win)

    expect(world.events.slice(5).join(', ')).toBe(
      'ask, read again, load handover, find, flush, load page'
    )
    expect(left(win)).toStrictEqual(CARRIED)
    expect(world.boxes).toMatchObject([
      {
        message: 'The app could not open its page.',
        detail: 'Nothing was deleted. Choose Retry to open it again.',
        buttons: ['Retry', 'Quit']
      }
    ])
    expect(isLogged('origin handover: failed at page: ERR_FAILED (-2)')).toBe(true)
  })
})

describe('answer Retry', () => {
  beforeEach(prepare)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it('copies and reads again, and opens the handover page anew, each time', async () => {
    expect.assertions(2)

    const win = new FakeWindow()
    const reads = [() => failedRead('read'), goodRead]
    world.answers.push('Retry', 'Retry')
    await carry(win, {
      read: failedRead('copy'),
      startRead: async () => reads.shift()?.() ?? never()
    })

    expect(world.events).toStrictEqual([
      ...'load handover, find, ask'.split(', '),
      ...'read again, load handover, find, ask'.split(', '),
      ...'read again, load handover, find, write, flush, load page'.split(', ')
    ])
    expect(left(win)).toStrictEqual(CARRIED)
  })

  it('can still carry everything over after a failed Continue without', async () => {
    expect.assertions(2)

    const win = new FakeWindow()
    win.refuse = refuseMarker
    world.answers.push('Continue without', () => {
      win.refuse = undefined
      return 'Retry'
    })
    await carry(win)

    expect(world.events.at(-1)).toBe('load page')
    expect(left(win)).toStrictEqual(CARRIED)
  })
})

describe('answer Continue without', () => {
  beforeEach(prepare)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it('marks the origin, then writes the status file, then opens the page', async () => {
    expect.assertions(4)

    const win = new FakeWindow()
    win.refuse = refuseLast
    world.answers.push('Continue without')
    await carry(win)

    expect(world.events.slice(4)).toStrictEqual([
      'skip',
      'flush',
      `status ${STATUS_FILE}`,
      'load page'
    ])
    expect(left(win)).toStrictEqual(SKIPPED_OVER)
    expect(isLogged('origin handover: skipped')).toBe(true)
    expect(leaks(win)).toStrictEqual([])
  })

  it('opens the page when only the status file cannot be written', async () => {
    expect.assertions(3)

    const win = new FakeWindow()
    world.statusFailures.push(new Error('EROFS'))
    world.answers.push('Continue without')
    await carry(win, { read: failedRead('read') })

    expect(world.events.at(-1)).toBe('load page')
    expect(left(win)).toStrictEqual({ ...SKIPPED_OVER, status: 'none' })
    expect(isLogged('origin handover: could not save the status file: EROFS')).toBe(true)
  })

  it('leaves only Retry and Quit when it cannot set its marker', async () => {
    expect.assertions(5)

    const win = new FakeWindow()
    win.refuse = refuseMarker
    world.answers.push('Continue without', 'Quit')
    await carry(win)

    expect(world.events.slice(3)).toStrictEqual(['ask', 'skip', 'ask', 'quit'])
    expect(left(win)).toStrictEqual(NOTHING)
    expect(world.boxes[1]).toMatchObject({ buttons: ['Retry', 'Quit'], defaultId: 0, cancelId: 1 })
    expect(world.boxes[1]?.detail).not.toContain('Continue without')
    expect(leaks(win)).toStrictEqual([])
  })
})

describe('time bound', () => {
  beforeEach(prepareClock)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it.each([
    ['the handover page', 'load handover', goodRead],
    ['the look for a marker', 'find', goodRead],
    ['the read', 'none', never],
    ['the write', 'write', goodRead]
  ])('asks once %s takes too long, and not a moment before', async (_what, event, read) => {
    expect.assertions(4)

    const win = new FakeWindow().when(event, never)
    world.answers.push('Quit')
    const carried = carry(win, { read: read() })
    await vi.advanceTimersByTimeAsync(HANDOVER_BOUND_MS - 1)

    expect(world.boxes).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(1)
    await carried

    expect(left(win)).toStrictEqual(NOTHING)
    expect(world.boxes.map(({ message }) => message)).toStrictEqual([
      'The saved work of the earlier version could not be carried over: it took too long.'
    ])
    expect(leaks(win)).toStrictEqual([])
  })

  it('stands still while the user decides, and a read that ends then changes nothing', async () => {
    expect.assertions(3)

    const win = new FakeWindow()
    const read = Promise.withResolvers<HandoverRead>()
    const answer = Promise.withResolvers<string>()
    world.answers.push(async () => answer.promise)
    const carried = carry(win, { read: read.promise })
    await passBound()
    read.resolve({ entries: ENTRIES })
    await passBound(10)

    expect(world.events).toStrictEqual(['load handover', 'find', 'ask'])

    answer.resolve('Quit')
    await carried

    expect(world.events).toStrictEqual(['load handover', 'find', 'ask', 'quit'])
    expect(left(win)).toStrictEqual(NOTHING)
  })

  it('ends with the handover: a slow app page is left to load', async () => {
    expect.assertions(2)

    const page = Promise.withResolvers<string>()
    const carried = carry(new FakeWindow().when('load page', async () => page.promise))
    await vi.advanceTimersByTimeAsync(0)

    expect([world.events.at(-1), vi.getTimerCount()]).toStrictEqual(['load page', 0])

    await passBound(10)
    page.resolve('loaded')
    await carried

    expect(world.boxes).toStrictEqual([])
  })
})

describe('attempt after one that took too long', () => {
  beforeEach(prepareClock)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it('has its own time, and waits for the older read to let go of the copy', async () => {
    expect.assertions(4)

    const win = new FakeWindow()
    const read = Promise.withResolvers<HandoverRead>()
    world.answers.push('Retry', 'Retry')
    const carried = carry(win, { read: read.promise })
    await passBound()
    await vi.advanceTimersByTimeAsync(HANDOVER_BOUND_MS - 1)

    expect(world.events.join(', ')).toBe('load handover, find, ask')

    await vi.advanceTimersByTimeAsync(1)

    expect(world.events.join(', ')).toBe('load handover, find, ask, ask')

    read.resolve(failedRead('read'))
    await carried

    expect(world.events.slice(4).join(', ')).toBe(
      'read again, load handover, find, write, flush, load page'
    )
    expect(left(win)).toStrictEqual(CARRIED)
  })

  it.each([
    ['Continue without', 'skip, flush, load page'],
    ['Retry', 'read again, load handover, find, flush, load page']
  ])('keeps entries that landed late, unconfirmed, on %s', async (answer, events) => {
    expect.assertions(3)

    const win = new FakeWindow().when('write done', never)
    world.answers.push(answer)
    const carried = carry(win)
    await passBound()
    await carried

    expect(world.events.join(', ')).toBe(`load handover, find, write, ask, ${events}`)
    expect(left(win)).toStrictEqual(CARRIED)
    expect(leaks(win)).toStrictEqual([])
  })

  it.each([
    ['on the page', 'load page'],
    ['on the marked handover page', 'none']
  ])('is safe from an older write that runs late, %s', async (_where, address) => {
    expect.assertions(2)

    const win = new FakeWindow()
    const write = Promise.withResolvers<string>()
    win.when('write', async () => {
      await write.promise
      // The marker alone has to hold the write back when the address does not
      win.address = address === 'none' ? HANDOVER_APP_URL : win.address
    })
    world.answers.push('Continue without')
    const carried = carry(win)
    await passBound()
    await carried
    win.saved.set('first', 'written by the page')
    const seen = world.events.length
    write.resolve('now')
    await vi.advanceTimersByTimeAsync(0)

    expect(left(win)).toStrictEqual({ ...SKIPPED_OVER, keys: ['first'] })
    expect([win.saved.get('first'), world.events.length]).toStrictEqual([
      'written by the page',
      seen
    ])
  })

  it('leaves only Retry and Quit after a Continue without that hangs', async () => {
    expect.assertions(3)

    const win = new FakeWindow().when('skip', never)
    world.answers.push('Continue without', 'Quit')
    await carryPastSkip(win)

    expect(world.events.slice(2)).toStrictEqual(['ask', 'skip', 'ask', 'quit'])
    expect(left(win)).toStrictEqual(NOTHING)
    expect(world.boxes[1]?.buttons).toStrictEqual(['Retry', 'Quit'])
  })
})

describe('answer Retry after Continue without', () => {
  beforeEach(prepareClock)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it('carries everything over a skip that landed after its time', async () => {
    expect.assertions(4)

    const win = new FakeWindow().when('skip done', never)
    world.answers.push('Continue without', () => {
      expect(left(win)).toStrictEqual({ ...NOTHING, marker: SKIPPED })

      return 'Retry'
    })
    await carryPastSkip(win)

    expect(world.events.slice(2).join(', ')).toBe(`ask, skip, ask, ${CARRIED_AGAIN}`)
    expect(left(win)).toStrictEqual(CARRIED)
    expect(leaks(win)).toStrictEqual([])
  })

  it('carries everything over a skip that lands while the Retry runs', async () => {
    expect.assertions(2)

    const late = Promise.withResolvers<string>()
    const win = new FakeWindow()
      .when('skip', async () => {
        await late.promise
      })
      .when('write', async () => {
        late.resolve('now')
        await setImmediate()
      })
    world.answers.push('Continue without', 'Retry')
    await carryPastSkip(win)

    expect(world.events.slice(2).join(', ')).toBe(`ask, skip, ask, ${CARRIED_AGAIN}`)
    expect(left(win)).toStrictEqual(CARRIED)
  })

  it('carries everything over a skip that landed after a Retry failed too', async () => {
    expect.assertions(3)

    const late = Promise.withResolvers<string>()
    const reads = [failedRead('copy'), goodRead()]
    const win = new FakeWindow().when('skip', async () => {
      await late.promise
    })
    world.answers.push('Continue without', 'Retry', async () => {
      late.resolve('now')
      await setImmediate()

      expect(left(win)).toStrictEqual({ ...NOTHING, marker: SKIPPED })

      return 'Retry'
    })
    await carryPastSkip(win, () => reads.shift() ?? failedRead('read'))

    expect(world.events.slice(2).join(', ')).toBe(
      `ask, skip, ask, read again, load handover, find, ask, ${CARRIED_AGAIN}`
    )
    expect(left(win)).toStrictEqual(CARRIED)
  })

  it.each([
    [['Retry'], 'ask'],
    [['Continue without', 'Retry'], 'ask, skip, ask']
  ])('honours a skip an earlier start left, on %j', async (answers, events) => {
    expect.assertions(2)

    const win = new FakeWindow().when('find', never).when('skip', never)
    win.saved.set(ORIGIN_HANDOVER_KEY, SKIPPED)
    world.answers.push(...answers)
    const carried = carry(win)
    await passBound(answers.length)
    await carried

    expect(world.events.slice(2).join(', ')).toBe(
      `${events}, read again, load handover, find, flush, load page`
    )
    expect(left(win)).toStrictEqual({ ...NOTHING, marker: SKIPPED })
  })

  it('stays with a Continue without that succeeded when the page then did not open', async () => {
    expect.assertions(2)

    const win = new FakeWindow().when('load page', throwing('ERR_FAILED'))
    world.answers.push('Continue without', 'Retry')
    await carry(win, { read: failedRead('copy') })

    expect(world.events.slice(3).join(', ')).toBe(
      `skip, flush, status ${STATUS_FILE}, load page, ask, read again, load handover, find, flush, load page`
    )
    expect(left(win)).toStrictEqual(SKIPPED_OVER)
  })
})

interface ClosedCase {
  when: string
  events: string
  read?: (close: () => void) => HandoverRead | Promise<HandoverRead>
  setUp?: (win: FakeWindow, close: () => void) => unknown
}

const CLOSED: ClosedCase[] = [
  {
    when: 'while the handover page loads',
    events: 'load handover',
    setUp: (win, close) => win.when('load handover', close)
  },
  {
    when: 'cutting that load off',
    events: 'load handover',
    setUp: (win, close) =>
      win.when('load handover', () => {
        close()
        throw new Error('ERR_ABORTED (-3)')
      })
  },
  {
    when: 'before the look for a marker',
    events: 'load handover, find',
    setUp: (win, close) => win.when('find', close)
  },
  {
    when: 'while the read runs',
    events: 'load handover, find',
    read: async (close) => {
      // Lets the look for a marker finish first
      await setImmediate()
      close()
      return goodRead()
    }
  },
  {
    when: 'before the write',
    events: 'load handover, find, write',
    setUp: (win, close) => win.when('write', close)
  },
  {
    when: 'while the user decides',
    events: 'load handover, find, ask',
    read: () => failedRead('copy'),
    setUp: (_win, close) => {
      world.answers.push(() => {
        close()
        return 'Continue without'
      })
    }
  },
  {
    when: 'before the marker of Continue without',
    events: 'load handover, find, ask, skip',
    read: () => failedRead('copy'),
    setUp: (win, close) => {
      world.answers.push('Continue without')
      win.when('skip', close)
    }
  }
]

describe('window closed', () => {
  beforeEach(prepare)

  afterEach(finish)

  afterAll(afterAllTests(handoverProblems))

  it.each(CLOSED)(
    '$when ends the handover silently, with nothing written',
    async ({ events, read = goodRead, setUp }) => {
      expect.assertions(3)

      const win = new FakeWindow()
      const close = (): void => {
        win.isGone = true
      }
      setUp?.(win, close)
      await carry(win, { read: read(close) })

      expect(world.events.join(', ')).toBe(events)
      expect(left(win)).toStrictEqual(NOTHING)
      // The failed copy is what the question of the last two cases is about
      expect(
        logLines().filter((line) => /failed at (?!copy: copy broke)/.test(line))
      ).toStrictEqual([])
    }
  )

  it('after the write leaves the marker and no status file, so the next start confirms', async () => {
    expect.assertions(2)

    const win = new FakeWindow()
    win.when('write done', () => {
      win.isGone = true
    })
    await carry(win)

    expect(world.events).toStrictEqual(['load handover', 'find', 'write'])
    expect(left(win)).toStrictEqual(CARRIED)
  })

  it('while the app page loads asks nothing', async () => {
    expect.assertions(1)

    const win = new FakeWindow()
    win.when('load page', () => {
      win.isGone = true
      throw new Error('ERR_ABORTED (-3)')
    })
    await carry(win)

    expect(world.boxes).toStrictEqual([])
  })
})

describe('handover page', () => {
  afterAll(afterAllTests(handoverProblems))

  it('runs, styles and loads nothing', () => {
    const page = readFileSync('src/renderer/public/storage-handover.html', 'utf8')

    expect(page).toContain('<title>MZ Plugin Studio</title>')
    expect(page.match(/<\w+/g)).toStrictEqual(['<meta', '<title'])
  })
})
