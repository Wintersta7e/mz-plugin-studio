// The bundled code editor's setup: the editor instance handed to the React wrapper, its themes,
// the preview's highlighting-only language, and the workers it starts, each named after its
// label, as classic workers on the app's own page and as modules under the dev server
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DARK_EDITOR_THEME,
  darkEditorTheme,
  editorTheme,
  LIGHT_EDITOR_THEME,
  lightEditorTheme
} from '../../src/renderer/src/lib/editor-theme'
import { APP_PAGE_URL } from '../../src/shared/app-origin'
import { PREVIEW_LANGUAGE_ID } from '../../src/renderer/src/lib/preview-language'

const h = vi.hoisted(() => ({
  config: vi.fn<(options: unknown) => void>(),
  defineTheme: vi.fn<(name: string, data: unknown) => void>(),
  register: vi.fn<(language: unknown) => void>(),
  onLanguage: vi.fn<(id: string, callback: () => void) => void>(),
  setMonarchTokensProvider: vi.fn<(id: string, language: unknown) => void>(),
  setLanguageConfiguration: vi.fn<(id: string, config: unknown) => void>(),
  configuration: { comments: { lineComment: '//' } },
  language: { tokenPostfix: '.js' },
  editorWorkerUrl: './assets/editor.worker-a1.js',
  tsWorkerUrl: './assets/ts.worker-b2.js'
}))

vi.mock<Record<'editor' | 'languages', unknown>>(import('monaco-editor/editor'), () => ({
  editor: { name: 'editor namespace', defineTheme: h.defineTheme },
  languages: {
    register: h.register,
    onLanguage: h.onLanguage,
    setMonarchTokensProvider: h.setMonarchTokensProvider,
    setLanguageConfiguration: h.setLanguageConfiguration
  }
}))
vi.mock(import('monaco-editor/features/register.all'), () => ({}))
vi.mock(import('monaco-editor/languages/definitions/javascript/register'), () => ({}))
vi.mock<Record<'conf' | 'language', unknown>>(
  import('monaco-editor/languages/definitions/javascript/javascript'),
  () => ({ conf: h.configuration, language: h.language })
)
vi.mock(import('monaco-editor/editor/editor.worker?worker&url'), () => ({
  default: h.editorWorkerUrl
}))
vi.mock(import('monaco-editor/languages/features/typescript/ts.worker?worker&url'), () => ({
  default: h.tsWorkerUrl
}))
vi.mock<Record<'loader', unknown>>(import('@monaco-editor/react'), () => ({
  loader: { config: h.config }
}))

const DEV_PAGE = 'http://localhost:5173/'

class FakeWorker {
  readonly url: string
  readonly options: { type?: string; name?: string } | undefined
  constructor(url: string, options?: { type?: string; name?: string }) {
    this.url = url
    this.options = options
  }
}

// The dark theme and, beside it, the light one the hosts pass for the light app theme
const EDITOR_THEME_NAMES = [DARK_EDITOR_THEME, LIGHT_EDITOR_THEME]
const EDITOR_THEMES = [
  [DARK_EDITOR_THEME, darkEditorTheme],
  [LIGHT_EDITOR_THEME, lightEditorTheme]
]
const APP_LOCATION = { href: APP_PAGE_URL, protocol: 'app:' }
const madeUrls: unknown[] = []
const configCalls: unknown[][] = []
const themeCalls: unknown[][] = []
const registerCalls: unknown[][] = []
const languageCallbacks: [string, () => void][] = []

function getWorker(label: string): FakeWorker {
  const worker = globalThis.MonacoEnvironment?.getWorker?.('', label)
  if (!(worker instanceof FakeWorker)) throw new TypeError('the setup set no editor environment')
  return worker
}

/**
What the page's default Trusted Types policy answers to the address of each label's worker
*/
async function admittedAddresses(labels: string[]): Promise<unknown[]> {
  const { installDefaultPolicy } = await import('../../src/renderer/src/lib/trusted-types')
  const createPolicy = vi.fn<typeof trustedTypes.createPolicy>()
  vi.stubGlobal('location', APP_LOCATION)
  vi.stubGlobal('trustedTypes', { createPolicy })
  installDefaultPolicy()
  const rules = createPolicy.mock.calls[0]?.[1]
  return labels.map((label) => rules?.createScriptURL(getWorker(label).url))
}

/**
Loads the setup under the app's own page, with workers and object URLs recorded, and keeps the
calls it made while loading
*/
async function loadSetup(): Promise<void> {
  vi.stubGlobal('MonacoEnvironment', undefined)
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('location', APP_LOCATION)
  vi.spyOn(URL, 'createObjectURL').mockImplementation((source) => {
    madeUrls.push(source)
    return `blob:test/${String(madeUrls.length)}`
  })
  await import('../../src/renderer/src/lib/monaco-setup')
  // Vitest clears call records before each test
  configCalls.push(...h.config.mock.calls)
  themeCalls.push(...h.defineTheme.mock.calls)
  registerCalls.push(...h.register.mock.calls)
  languageCallbacks.push(...h.onLanguage.mock.calls)
}

function restoreGlobals(): void {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
}

describe('code editor setup', () => {
  beforeAll(loadSetup)

  beforeEach(() => {
    vi.unstubAllEnvs()
  })

  afterAll(restoreGlobals)

  it('hands the bundled editor to the React wrapper', async () => {
    expect.hasAssertions()

    const monaco = await import('monaco-editor/editor')
    const options = configCalls.at(0)?.at(0)

    expect(configCalls).toHaveLength(1)
    expect(options).toStrictEqual({ monaco })
    expect(typeof options === 'object' && options !== null && Reflect.get(options, 'monaco')).toBe(
      monaco
    )
  })

  it('defines the dark theme the editor hosts pass for the dark app theme', () => {
    expect(themeCalls).toStrictEqual(EDITOR_THEMES)
    expect([editorTheme('dark'), editorTheme('light')]).toStrictEqual(EDITOR_THEME_NAMES)
  })

  it('starts each built worker as a classic worker from its app URL', () => {
    vi.stubEnv('DEV', false)
    vi.stubGlobal('location', APP_LOCATION)
    const cases: [string, string][] = [
      ['typescript', h.tsWorkerUrl],
      ['javascript', h.tsWorkerUrl],
      ['css', h.editorWorkerUrl],
      ['editorWorkerService', h.editorWorkerUrl]
    ]
    // Per label: the address the worker starts from, and its options, which name it after its
    // label and no type: a worker without one is classic
    const started = cases.map(([label]) => {
      const { url, options } = getWorker(label)
      return [label, url, options]
    })
    process.stdout.write(`monaco setup: built worker labels ${String(cases.length)}\n`)

    expect(started).toStrictEqual(cases.map(([label, url]) => [label, url, { name: label }]))
    expect(madeUrls).toStrictEqual([])
  })

  it('starts classic workers on the app page even in a dev-flagged build', () => {
    vi.stubEnv('DEV', true)
    vi.stubGlobal('location', APP_LOCATION)
    const ts = getWorker('typescript')

    expect([ts.url, ts.options]).toStrictEqual([h.tsWorkerUrl, { name: 'typescript' }])
    expect(madeUrls).toStrictEqual([])
  })

  it('starts every worker from an address the page policy admits', async () => {
    expect.hasAssertions()

    await expect(admittedAddresses(['typescript', 'css'])).resolves.toStrictEqual([
      h.tsWorkerUrl,
      h.editorWorkerUrl
    ])
  })

  it('refuses the editor a second policy under a name the page policy admits once', () => {
    const environment = globalThis.MonacoEnvironment

    expect(Object.keys(environment ?? {})).toContain('createTrustedTypesPolicy')
    expect(environment?.createTrustedTypesPolicy?.('defaultWorkerFactory', {})).toBeUndefined()
  })

  it('starts module workers from their URL under the dev server', () => {
    vi.stubEnv('DEV', true)
    vi.stubGlobal('location', { href: DEV_PAGE, protocol: 'http:' })
    const ts = getWorker('typescript')

    expect([ts.url, ts.options]).toStrictEqual([
      h.tsWorkerUrl,
      { type: 'module', name: 'typescript' }
    ])

    const editor = getWorker('css')

    expect([editor.url, editor.options]).toStrictEqual([
      h.editorWorkerUrl,
      { type: 'module', name: 'css' }
    ])
  })

  it('highlights the preview language as JavaScript, with no language features', () => {
    expect(registerCalls).toStrictEqual([[{ id: PREVIEW_LANGUAGE_ID }]])
    expect(languageCallbacks.map(([id]) => id)).toStrictEqual([PREVIEW_LANGUAGE_ID])

    // The highlighting is set the first time a model of the language is made
    for (const [, callback] of languageCallbacks) callback()

    expect(h.setMonarchTokensProvider.mock.calls).toStrictEqual([[PREVIEW_LANGUAGE_ID, h.language]])
    expect(h.setLanguageConfiguration.mock.calls).toStrictEqual([
      [PREVIEW_LANGUAGE_ID, h.configuration]
    ])
  })
})
