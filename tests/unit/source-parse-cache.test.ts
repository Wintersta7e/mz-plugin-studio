// Raw mode reads where added code goes from the imported file's syntax tree. Typing in an added
// parameter's name regenerates the plugin on every key while the file itself is unchanged, so
// the file is parsed once and its placement reused; the reuse must not change a single byte.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PluginParser } from '../../src/main/services/plugin-parser'
import type * as GeneratorModule from '../../src/renderer/src/lib/generator'
import {
  createEmptyParameter,
  toBaseline,
  type PluginBaseline,
  type PluginDefinition
} from '../../src/shared/types/plugin'

const parsed = vi.hoisted(() => [] as string[])

vi.mock(import('acorn'), async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    parse: (...args: Parameters<typeof real.parse>) => {
      parsed.push(args[0])
      return real.parse(...args)
    }
  }
})

type Generator = typeof GeneratorModule

/**
The generator with nothing cached yet: a module instance of its own.
*/
async function freshGenerator(): Promise<Generator> {
  vi.resetModules()
  return import('../../src/renderer/src/lib/generator')
}

const HEADER =
  '/*:\n * @target MZ\n * @plugindesc Probe\n * @param A\n * @type number\n * @default 1\n */\n'

// No parameters variable and no PLUGIN_NAME: added code declares both, by a name the file
// does not use
const NO_PARAMETERS = "(() => {\n    'use strict';\n    window.__x = 1;\n})();\n"

const SOURCE = HEADER + NO_PARAMETERS
const UNPARSABLE = `${HEADER}(() => {\n    const = 1;\n})();\n`

/**
`source` opened as an imported file with a parameter `name` added, and the values it was
opened with.
*/
function withAddedParameter(
  source: string,
  name: string
): { edited: PluginDefinition; baseline: PluginBaseline } {
  const opened = { ...PluginParser.parsePlugin(source, 'P.js'), importedFrom: 'P.js' }
  const added = { ...createEmptyParameter(), id: 'p-added', name }
  return {
    edited: { ...opened, parameters: [...opened.parameters, added] },
    baseline: toBaseline(opened)
  }
}

const parsesOf = (source: string): number => parsed.filter((code) => code === source).length

describe('raw mode source parse cache', () => {
  beforeEach(() => {
    parsed.length = 0
  })

  it('parses an unchanged source once across renames of an added parameter', async () => {
    expect.hasAssertions()

    const edits = ['Alpha', 'Beta'].map((name) => withAddedParameter(SOURCE, name))

    const uncached: string[] = []
    for (const { edited, baseline } of edits) {
      const generator = await freshGenerator()
      uncached.push(generator.generateRawMode(edited, baseline))
    }

    const generator = await freshGenerator()
    parsed.length = 0
    const cached = edits.map(({ edited, baseline }) => generator.generateRawMode(edited, baseline))

    const count = parsesOf(SOURCE)

    expect(count, `parses of the source over ${String(edits.length)} generations`).toBe(1)
    expect(cached).toStrictEqual(uncached)
  })

  it('generates the same edited plugin twice in a row to the same bytes', async () => {
    expect.hasAssertions()

    const { edited, baseline } = withAddedParameter(SOURCE, 'Alpha')
    const generator = await freshGenerator()

    const first = generator.generateRawMode(edited, baseline)
    const second = generator.generateRawMode(edited, baseline)

    expect(first).toContain('const params = PluginManager.parameters(PLUGIN_NAME);')
    expect(second).toBe(first)
  })

  it('refuses a source that does not parse on every generation and parses it once', async () => {
    expect.hasAssertions()

    const { edited, baseline } = withAddedParameter(UNPARSABLE, 'Alpha')
    const generator = await freshGenerator()
    parsed.length = 0

    for (const attempt of [1, 2]) {
      expect(
        () => generator.generateRawMode(edited, baseline),
        `generation ${String(attempt)}`
      ).toThrow(generator.RawModeParseError)
    }

    const count = parsesOf(UNPARSABLE)

    expect(count, 'parses of the source over 2 generations').toBe(1)
  })

  it('reads why a source does not parse from the same cache', async () => {
    expect.hasAssertions()

    const { edited, baseline } = withAddedParameter(UNPARSABLE, 'Alpha')
    const generator = await freshGenerator()
    parsed.length = 0

    let thrown: unknown
    try {
      generator.generateRawMode(edited, baseline)
    } catch (error) {
      thrown = error
    }
    const error = generator.sourceParseError(UNPARSABLE)

    expect(thrown).toBeInstanceOf(generator.RawModeParseError)
    expect(error).toBe(
      thrown instanceof generator.RawModeParseError ? thrown.parseError : 'not thrown'
    )
    expect(generator.sourceParseError(SOURCE)).toBeUndefined()

    const count = parsesOf(UNPARSABLE)

    expect(count, 'parses of the source over a generation and a check').toBe(1)
  })
})
