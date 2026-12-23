// The page's default Trusted Types policy: the browser asks it about every plain text that reaches
// a script or markup sink. It admits the two bundled worker files and two style texts of the
// component library, each as an exact constant, and refuses anything else.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  admitWorkerFiles,
  installDefaultPolicy,
  LIBRARY_STYLES
} from '../../src/renderer/src/lib/trusted-types'

const EDITOR_WORKER = 'app://bundle/assets/editor.worker-a1.js'
const TS_WORKER = 'app://bundle/assets/ts.worker-b2.js'

type Rules = Parameters<typeof trustedTypes.createPolicy>[1]

/**
Installs the policy on a recording factory and returns the one policy it made
*/
function installed(): { name: string; rules: Rules } {
  const made: { name: string; rules: Rules }[] = []
  vi.stubGlobal('trustedTypes', {
    createPolicy: (name: string, rules: Rules) => {
      made.push({ name, rules })
    }
  })
  installDefaultPolicy()
  const [policy] = made
  if (policy === undefined || made.length !== 1) {
    throw new Error(`policies made: ${String(made.length)}`)
  }
  return policy
}

describe('the default Trusted Types policy', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
  })

  it('is the default one and has no rule for script text', () => {
    const { name, rules } = installed()

    expect(name).toBe('default')
    expect(new Set(Object.keys(rules))).toStrictEqual(new Set(['createHTML', 'createScriptURL']))
  })

  it('admits exactly the two bundled worker files as script addresses', () => {
    const { rules } = installed()
    // Two files no other test names: nothing is admitted before the editor's setup names it
    const urls = [EDITOR_WORKER, TS_WORKER].map((url) => url.replace('assets', 'fresh'))

    expect(urls.filter((url) => rules.createScriptURL(url) !== undefined)).toStrictEqual([])

    admitWorkerFiles(urls)

    expect(urls.map((url) => rules.createScriptURL(url))).toStrictEqual(urls)
  })

  it.each([
    ['the same path on another origin', 'https://bundle.invalid/assets/ts.worker-b2.js'],
    ['the same path under another scheme', 'file://bundle/assets/ts.worker-b2.js'],
    ['another bundled script', 'app://bundle/assets/index-c3.js'],
    ['a worker file with a query', `${TS_WORKER}?x`],
    ['a relative spelling', './assets/ts.worker-b2.js'],
    ['a blob', 'blob:app://bundle/0'],
    ['no address', '']
  ])('refuses %s as a script address', (_name, url) => {
    admitWorkerFiles([EDITOR_WORKER, TS_WORKER])

    expect(installed().rules.createScriptURL(url)).toBeUndefined()
  })

  it('admits exactly the style texts the installed component library injects', () => {
    const { rules } = installed()

    expect(LIBRARY_STYLES.size).toBe(2)

    // The library's own files hold each text: an upgrade that changes one fails here first
    const found = [...LIBRARY_STYLES].map(([name, style]) => {
      const source = readFileSync(`node_modules/${name}/dist/index.mjs`, 'utf8')
      const near = [`${style} `, ` ${style}`, style.slice(1)]
      return {
        copies: source.split(`__html: \`${style}\``).length - 1,
        isAdmitted: rules.createHTML(style) === style,
        admittedNear: near.filter((text) => rules.createHTML(text) !== undefined)
      }
    })
    const exact = { copies: 1, isAdmitted: true, admittedNear: [] }

    expect(found).toStrictEqual([exact, exact])
  })

  it('refuses any other markup, the empty text included', () => {
    const { rules } = installed()
    const texts = ['', '<b>x</b>', '<img src=x onerror=alert(1)>']

    expect(texts.filter((text) => rules.createHTML(text) !== undefined)).toStrictEqual([])
  })
})
