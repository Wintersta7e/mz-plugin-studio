// The code preview checks that the code a save would write parses as MZ loads a plugin. Each
// generation parses that code exactly once, in either mode; an imported file written back
// unchanged is checked from what raw mode already read of it. A very large imported file gets
// its preview once typing pauses, so its keys generate nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type * as Acorn from 'acorn'
import { PluginParser } from '../../src/main/services/plugin-parser'
import { CodePreview } from '../../src/renderer/src/components/preview/CodePreview'
import { generateRawMode, sourceParseError } from '../../src/renderer/src/lib/generator'
import { generatePluginOutput } from '../../src/renderer/src/lib/plugin-output'
import { usePluginStore } from '../../src/renderer/src/stores'
import {
  createEmptyParameter,
  createEmptyPlugin,
  toBaseline,
  type PluginDefinition
} from '../../src/renderer/src/types/plugin'
import { resetStores } from './support/reset-stores'

const parse = vi.hoisted(() => vi.fn<typeof Acorn.parse>())

vi.mock(import('acorn'), async (importOriginal) => {
  const actual = await importOriginal()
  parse.mockImplementation(actual.parse)
  return { ...actual, parse }
})

const FILE = 'Count.js'
const HEAD =
  '/*:\n * @target MZ\n * @plugindesc Count\n * @param A\n * @type number\n * @default 1\n */\n'
const IIFE = "(() => {\n    const params = PluginManager.parameters('Count');\n})();\n"
// A struct block inside a template literal: a backtick in an edit of it ends the literal
const STRUCT_IN_LITERAL =
  '(() => {\n    const help = `\n/*~struct~Pos:\n * @param x\n * @type number\n */\n`;\n})();\n'

const sources = { opened: 0 }

/**
A file no other test of this file opens, so raw mode has read nothing of it yet.
*/
function freshSource(body: string): string {
  sources.opened += 1
  return `${HEAD}// file ${String(sources.opened)}\n${body}`
}

function openImported(source: string): PluginDefinition {
  const plugin = { ...PluginParser.parsePlugin(source, FILE), importedFrom: FILE }
  usePluginStore.getState().openPlugin(plugin)
  return plugin
}

function firstStructField(plugin: PluginDefinition): { structId: string; fieldId: string } {
  const [struct] = plugin.structs
  const [field] = struct?.parameters ?? []
  if (struct === undefined || field === undefined) throw new Error('the file has no struct')
  return { structId: struct.id, fieldId: field.id }
}

function previewCode(): string {
  const editor = screen.getByTestId('monaco-editor')
  if (!(editor instanceof HTMLTextAreaElement)) throw new TypeError('the preview is no editor')
  return editor.value
}

const parsesOf = (code: string): number =>
  parse.mock.calls.filter(([input]) => input === code).length

describe('code preview: parses of the generated code', () => {
  beforeEach(() => {
    resetStores()
  })

  it('parses the raw mode output once when a parameter is added', () => {
    expect.hasAssertions()

    const source = freshSource(IIFE)
    openImported(source)
    usePluginStore.getState().addParameter({ ...createEmptyParameter(), name: 'Added' })
    parse.mockClear()
    render(<CodePreview />)
    const code = previewCode()
    const count = parsesOf(code)

    expect(code).not.toBe(source)
    expect(count, 'parses of the generated code').toBe(1)
  })

  it('parses the regenerated code once with raw mode off', () => {
    expect.hasAssertions()

    const plugin = createEmptyPlugin()
    usePluginStore.getState().openPlugin({
      ...plugin,
      meta: { ...plugin.meta, name: 'Count' },
      parameters: [{ ...createEmptyParameter(), name: 'Speed' }]
    })
    parse.mockClear()
    render(<CodePreview />)
    const count = parsesOf(previewCode())

    expect(count, 'parses of the generated code').toBe(1)
  })

  it('names code that does not parse from the one parse of its generation', () => {
    expect.hasAssertions()

    const plugin = createEmptyPlugin()
    usePluginStore.getState().openPlugin({
      ...plugin,
      meta: { ...plugin.meta, name: 'Count' },
      customCode: 'function ('
    })
    parse.mockClear()
    render(<CodePreview />)
    const count = parsesOf(previewCode())
    fireEvent.click(screen.getByRole('button', { name: /^1 error\b/u }))

    expect(
      screen.getByText(/^The generated code is not valid JavaScript for RPG Maker MZ/)
    ).toBeInTheDocument()
    expect(count, 'parses of the generated code').toBe(1)
    expect(parsesOf(previewCode()), 'parses once its error is listed').toBe(1)
  })

  it('refuses a raw mode output that does not parse after one parse, with its error', () => {
    expect.hasAssertions()

    const opened = openImported(freshSource(STRUCT_IN_LITERAL))
    const { structId, fieldId } = firstStructField(opened)
    usePluginStore.getState().updateStructParam(structId, fieldId, { desc: 'a`b' })
    const code = generateRawMode(usePluginStore.getState().plugin, toBaseline(opened))
    parse.mockClear()
    render(<CodePreview />)
    const count = parsesOf(code)
    const problem = sourceParseError(code) ?? 'parses'

    expect(count, 'parses of the generated code').toBe(1)
    expect(problem).not.toBe('parses')
    expect(document.body).toHaveTextContent(
      `is not valid JavaScript for RPG Maker MZ (${problem}), so the game cannot run it.`
    )
  })

  it('checks an unchanged file once, on its first generation only', () => {
    expect.hasAssertions()

    const source = freshSource(IIFE)
    openImported(source)
    parse.mockClear()
    const view = render(<CodePreview />)
    const code = previewCode()
    const filled = parsesOf(source)
    view.unmount()
    render(<CodePreview />)
    const again = parsesOf(source) - filled

    expect(code).toBe(source)
    expect(filled, 'parses of the file on its first generation').toBe(1)
    expect(again, 'parses of the file on its second generation').toBe(0)
  })
})

describe('code output: syntax the game engine lacks', () => {
  beforeEach(() => {
    resetStores()
  })

  it('is found in the one parse of the regenerated code', () => {
    const plugin = { ...createEmptyPlugin(), customCode: 'class A { static { this.a = 1 } }' }
    parse.mockClear()
    const output = generatePluginOutput(plugin, false, toBaseline(plugin))

    expect(output).toMatchObject({
      ok: true,
      engineResidual: ['a static { } block in a class']
    })
    expect(parse, 'parses in all').toHaveBeenCalledTimes(1)
  })

  it('is found in the one parse of a file written back unchanged, however often', () => {
    const opened = openImported(freshSource('(() => {\n    const word = /a/d;\n})();\n'))
    parse.mockClear()
    const outputs = [1, 2].map(() => generatePluginOutput(opened, true, toBaseline(opened)))
    const found = {
      ok: true,
      code: opened.rawSource,
      engineResidual: ['the regular expression flag d']
    }

    expect(outputs).toMatchObject([found, found])
    expect(parse, 'parses in all').toHaveBeenCalledTimes(1)
  })
})

// Comment lines that make an imported file very large: over 300,000 characters
const PADDING = '// a line of a very large imported file, read and kept as it is\n'.repeat(5000)
// The gap between two keys of someone typing, and a pause after the last
const KEY_GAP_MS = 100
const PAUSE_MS = 1000
const NAMES = ['Ab', 'Abc', 'Abcd']

function firstParameterId(plugin: PluginDefinition): string {
  const [parameter] = plugin.parameters
  if (parameter === undefined) throw new Error('the file has no parameter')
  return parameter.id
}

/**
Types each of `NAMES` into the first parameter's name, a key gap apart, and reports after each
key whether the preview still shows `before`.
*/
function typeNames(id: string, before: string): boolean[] {
  return NAMES.map((name) => {
    act(() => {
      usePluginStore.getState().updateParameter(id, { name })
      vi.advanceTimersByTime(KEY_GAP_MS)
    })
    return previewCode() === before
  })
}

describe('code preview: very large imported files', () => {
  beforeEach(() => {
    resetStores()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('follows each key typed into a small imported file', () => {
    expect.hasAssertions()

    const id = firstParameterId(openImported(freshSource(IIFE)))
    render(<CodePreview />)
    const shown = NAMES.map((name) => {
      act(() => {
        usePluginStore.getState().updateParameter(id, { name })
      })
      return previewCode().includes(` * @param ${name}\n`)
    })

    expect(shown, 'per key: whether the preview shows the typed name').toStrictEqual(
      NAMES.map(() => true)
    )
  })

  it('generates the preview of a very large imported file once, after typing pauses', () => {
    expect.hasAssertions()

    const id = firstParameterId(openImported(freshSource(PADDING + IIFE)))
    render(<CodePreview />)
    const before = previewCode()
    parse.mockClear()
    const unchangedPerKey = typeNames(id, before)
    const whileTyping = parse.mock.calls.length
    act(() => {
      vi.advanceTimersByTime(PAUSE_MS)
    })
    const after = previewCode()

    expect(
      unchangedPerKey,
      'per key: whether the preview still shows the code from before typing'
    ).toStrictEqual(NAMES.map(() => true))
    expect(whileTyping, 'parses while typing').toBe(0)
    expect(after).toContain(` * @param ${NAMES.at(-1) ?? ''}\n`)
    expect(parsesOf(after), 'parses of the generated code after the pause').toBe(1)
  })

  it('shows another very large imported file at once when its tab opens', () => {
    expect.hasAssertions()

    openImported(freshSource(PADDING + IIFE))
    render(<CodePreview />)
    const other = freshSource(PADDING + IIFE)
    act(() => {
      openImported(other)
    })

    expect(previewCode(), 'the preview shows the opened tab').toBe(other)
  })

  it('shows the refusal of a very large imported file once typing pauses', () => {
    expect.hasAssertions()

    const opened = openImported(freshSource(PADDING + STRUCT_IN_LITERAL))
    const { structId, fieldId } = firstStructField(opened)
    render(<CodePreview />)
    act(() => {
      usePluginStore.getState().updateStructParam(structId, fieldId, { desc: 'a`b' })
      vi.advanceTimersByTime(KEY_GAP_MS)
    })
    const whileTyping = screen.queryByRole('alert')
    act(() => {
      vi.advanceTimersByTime(PAUSE_MS)
    })

    expect(whileTyping, 'refusal shown while typing').not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('is not valid JavaScript for RPG Maker MZ')
  })
})

describe('code output: a parser failure that is not a syntax error', () => {
  beforeEach(() => {
    resetStores()
  })

  it('passes it on from reading the imported file', () => {
    expect.hasAssertions()

    const opened = openImported(freshSource(IIFE))
    usePluginStore.getState().addParameter({ ...createEmptyParameter(), name: 'Added' })
    parse.mockImplementationOnce(() => {
      throw new TypeError('parser failed')
    })

    expect(() =>
      generatePluginOutput(usePluginStore.getState().plugin, true, toBaseline(opened))
    ).toThrow(TypeError)
  })

  it('passes it on from checking the generated code', () => {
    expect.hasAssertions()

    const plugin = createEmptyPlugin()
    parse.mockImplementationOnce(() => {
      throw new TypeError('parser failed')
    })

    expect(() => generatePluginOutput(plugin, false, toBaseline(plugin))).toThrow(TypeError)
  })
})
