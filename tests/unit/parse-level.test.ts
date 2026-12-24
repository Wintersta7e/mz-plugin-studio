// The app parses generated and imported code at the language level the game engine runs, as the
// engine probe recorded it: no form the engine accepts is refused, and a form of a later edition
// is. The few forms of the level's own edition the engine lacks still parse.
import { describe, expect, it } from 'vitest'
import { PluginParser } from '../../src/main/services/plugin-parser'
import { generatePluginOutput, type PluginOutput } from '../../src/renderer/src/lib/plugin-output'
import { createEmptyPlugin, toBaseline } from '../../src/shared/types/plugin'
import { ENGINE_PROBES, type EngineProbe } from '../helpers/engine-probes'

/**
The latest edition with a form the engine accepted: NW.js 0.48.4, Chromium 85.
*/
const LEVEL = 2022

/**
The forms up to that edition the engine did not accept.
*/
const RESIDUAL: readonly string[] = ['static-block', 'private-in', 'regexp-indices']

type ParseError = Extract<PluginOutput, { ok: true }>['parseError']

const HEADER = '/*:\n * @target MZ\n * @plugindesc Probe\n */\n'

const wrapped = ({ source }: EngineProbe): string => `(function(){${source}\n})();\n`

/**
Why the output of a plugin holding `code` in its Code tab does not parse; null when it does.
*/
function generatedError(code: string): ParseError {
  const plugin = { ...createEmptyPlugin(), customCode: code }
  const output = generatePluginOutput(plugin, false, toBaseline(plugin))
  if (!output.ok) throw new Error(output.message)
  return output.parseError
}

/**
Why the unedited file `source`, opened and written back, does not parse; null when it does.
*/
function importedError(source: string): ParseError {
  const plugin = { ...PluginParser.parsePlugin(source, 'P.js'), importedFrom: 'P.js' }
  const output = generatePluginOutput(plugin, true, toBaseline(plugin))
  if (!output.ok) throw new Error(output.message)
  return output.parseError
}

const parses = [
  { from: 'generated code', errorOf: (probe: EngineProbe) => generatedError(wrapped(probe)) },
  {
    from: 'an imported file',
    errorOf: (probe: EngineProbe) => importedError(HEADER + wrapped(probe))
  }
]

const within = ENGINE_PROBES.filter(({ year }) => year <= LEVEL)
const accepted = within.filter(({ id }) => !RESIDUAL.includes(id))
const residual = within.filter(({ id }) => RESIDUAL.includes(id))
const above = ENGINE_PROBES.filter(({ year }) => year > LEVEL)
const nextYear = Math.min(...above.map(({ year }) => year))

describe('the parse level', () => {
  it('has forms on both sides, and every form the engine lacks is in the probe table', () => {
    process.stdout.write(
      `parse level ${String(LEVEL)}: probes: ${String(ENGINE_PROBES.length)}, ` +
        `compiled: ${String(accepted.length)}, residual: ${String(residual.length)}, ` +
        `refused above level: ${String(above.length)}, first year above ${String(nextYear)}\n`
    )

    expect(residual.map(({ id }) => id)).toStrictEqual(RESIDUAL)
    expect(accepted.some(({ year }) => year === LEVEL)).toBe(true)
    expect(above.length, 'forms above the level').toBeGreaterThan(0)
  })

  it.each(parses)('accepts in $from every form the engine accepts', ({ errorOf }) => {
    const refused = accepted.filter((probe) => errorOf(probe) !== null).map(({ id }) => id)

    expect(refused, `forms checked: ${String(accepted.length)}`).toStrictEqual([])
  })

  it.each(parses)(
    'still accepts in $from the forms of its edition the engine lacks',
    ({ errorOf }) => {
      const refused = residual.filter((probe) => errorOf(probe) !== null).map(({ id }) => id)

      expect(refused, `forms checked: ${String(residual.length)}`).toStrictEqual([])
    }
  )

  it.each(parses)('refuses in $from every form of a later edition', ({ errorOf }) => {
    const passed = above.filter((probe) => errorOf(probe) === null).map(({ id }) => id)

    expect(passed, `forms checked: ${String(above.length)}`).toStrictEqual([])
  })

  it('accepts an imported file that starts with a hashbang line, which the engine skips', () => {
    expect(importedError(`#!/usr/bin/env node\n${HEADER}(() => {})();\n`)).toBeNull()
  })
})
