// A window for carrying saved work over to the page's own origin: its storage, what happens at
// each load and page task, and the parts of Electron around it. The page tasks run for real, in a
// context of their own. A test importing this file mocks `electron` with `fakeElectron`.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { MessageBoxOptions } from 'electron'
import { APP_PAGE_URL, ORIGIN_HANDOVER_KEY } from '../../src/shared/app-origin'
import { evaluatePlugin } from './evaluate-plugin'

type Hook = () => unknown

/**
What the running test set up and saw, outside the window
*/
interface World {
  userData: string
  /**
  Where the browser says it keeps its data
  */
  storagePath: string
  /**
  What happened, in order
  */
  events: string[]
  boxes: MessageBoxOptions[]
  /**
  The button each next message box gets, or what gives it later
  */
  answers: (string | (() => string | Promise<string>))[]
  flushFailures: Error[]
  statusFailures: Error[]
  importFailures: Error[]
}

const emptyWorld = (userData: string): World => ({
  userData,
  storagePath: userData,
  events: [],
  boxes: [],
  answers: [],
  flushFailures: [],
  statusFailures: [],
  importFailures: []
})

export const world = emptyWorld('')

/**
A new profile folder, and nothing seen yet
*/
export function openWorld(): void {
  const userData = mkdtempSync(path.join(tmpdir(), 'storage-handover-'))
  Object.assign(world, emptyWorld(userData))
}

export function closeWorld(): void {
  rmSync(world.userData, { recursive: true, force: true })
}

/**
Over every test: the times the app's page opened on an origin without the marker
*/
export const counted = { bareLoads: 0 }

async function showMessageBox(options: MessageBoxOptions): Promise<{ response: number }> {
  world.events.push('ask')
  world.boxes.push(options)
  const answer = world.answers.shift() ?? 'no answer'
  const label = typeof answer === 'string' ? answer : await answer()
  const response = options.buttons?.indexOf(label) ?? -1
  if (response === -1) throw new Error(`The message box has no button ${label}`)
  return { response }
}

/**
The parts of Electron a handover uses besides its window
*/
export const fakeElectron = {
  app: {
    getPath: (): string => world.userData,
    quit: (): void => {
      world.events.push('quit')
    }
  },
  dialog: { showMessageBox },
  session: {
    defaultSession: {
      getStoragePath: (): string => world.storagePath,
      flushStorageData: (): void => {
        const failure = world.flushFailures.shift()
        if (failure !== undefined) throw failure
        world.events.push('flush')
      }
    }
  }
}

function parseCall(code: string): { step: string; text: string } {
  const call = /\("(?<step>find|write|skip)", (?<text>".*"), (?:true|false)\)$/s.exec(code)?.groups
  if (call === undefined) throw new Error('Not a call of the page task')
  const { step = '', text = '' } = call
  return { step, text: String(JSON.parse(text)) }
}

/**
Runs `code` in a new context as a page with this storage and address would
*/
function runInPage(
  code: string,
  storage: Record<'read' | 'write' | 'remove', (...args: string[]) => unknown>,
  href: string
): unknown {
  const { context, compileProblem } = evaluatePlugin(
    `globalThis.page = ({ read, write, remove }, href) => {
      const localStorage = { getItem: (key) => read(key) ?? null, setItem: write, removeItem: remove }
      const location = { href }
      return ${code}
    }`,
    { mode: 'generator', filename: 'page-task.js' }
  )
  const page = context?.['page']
  if (typeof page !== 'function') throw new TypeError(compileProblem?.message ?? 'No page task')
  const result: unknown = Reflect.apply(page, undefined, [storage, href])
  return result
}

export class FakeWindow {
  readonly #hooks = new Map<string, Hook[]>()
  isGone = false
  address = ''
  /**
  What the origin's localStorage holds, each key in the order it was set, and what each page task
  was sent and answered
  */
  readonly saved = new Map<string, string>()
  readonly sets: string[] = []
  readonly sent: string[] = []
  readonly results: unknown[] = []
  readonly webContents = {
    executeJavaScript: async (code: string): Promise<unknown> => this.#execute(code)
  }

  /**
  Set to make the storage refuse a key, by the error given back, or keep another value
  */
  refuse: ((key: string, value: string) => Error | undefined) | undefined
  distort: (key: string, value: string) => string = (_key, value) => value

  async #reach(event: string): Promise<unknown> {
    return await this.#hooks.get(event)?.shift()?.()
  }

  async #execute(code: string): Promise<unknown> {
    const { step, text } = parseCall(code)
    world.events.push(step)
    await this.#reach(step)
    if (this.isGone) throw new Error('Object has been destroyed')
    this.sent.push(text)
    const result = this.#run(code)
    this.results.push(result)
    return (await this.#reach(`${step} done`)) ?? result
  }

  #run(code: string): unknown {
    const read = (key = ''): string | undefined => this.saved.get(key)
    const write = (key = '', value = ''): void => {
      const refusal = this.refuse?.(key, value)
      if (refusal !== undefined) throw refusal
      this.sets.push(key)
      this.saved.set(key, this.distort(key, value))
    }
    const remove = (key = ''): void => {
      this.saved.delete(key)
    }
    return runInPage(code, { read, write, remove }, this.address)
  }

  /**
  Runs `hook` the next time `event` is reached, before it takes effect. The events are the loads,
  `load handover` and `load page`, and the page tasks, `find`, `write` and `skip`; one with ` done`
  after it comes between a task's end and its answer, and may give another answer.
  */
  when(event: string, hook: Hook): this {
    this.#hooks.set(event, [...(this.#hooks.get(event) ?? []), hook])
    return this
  }

  isDestroyed(): boolean {
    return this.isGone
  }

  async loadURL(url: string): Promise<void> {
    const event = url === APP_PAGE_URL ? 'load page' : 'load handover'
    world.events.push(event)
    if (event === 'load page' && !this.saved.has(ORIGIN_HANDOVER_KEY)) counted.bareLoads += 1
    await this.#reach(event)
    this.address = url
  }
}
