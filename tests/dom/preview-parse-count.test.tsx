// The code preview checks that the code a save would write parses as MZ loads a plugin. Each
// generation parses that code exactly once, in either mode; an imported file written back
// unchanged is checked from what raw mode already read of it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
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
    expect(document.body).toHaveTextContent(`is not valid JavaScript (${problem})`)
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
