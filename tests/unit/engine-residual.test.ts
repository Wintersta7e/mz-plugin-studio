// The parser accepts a few forms of its language level that the game engine lacks. Each is found in
// a syntax tree by its name; no form the engine accepts is, and no code the app generates holds one.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { residualFormsIn } from '../../src/renderer/src/lib/generator/engine-residual'
import { parseScript } from '../../src/renderer/src/lib/generator/parse'
import { ENGINE_PROBES } from '../helpers/engine-probes'

/**
The parse level: the latest edition with a form the engine accepted.
*/
const LEVEL = 2022

/**
The probes up to that level the engine did not accept, with the name a user reads.
*/
const RESIDUAL = [
  { id: 'static-block', year: 2022, forms: ['a static { } block in a class'] },
  { id: 'private-in', year: 2022, forms: ['#name in object'] },
  { id: 'regexp-indices', year: 2022, forms: ['the regular expression flag d'] }
]

const GOLDEN = path.join(import.meta.dirname, '../golden/__golden__')

const formsIn = (code: string): string[] => residualFormsIn(parseScript(code))

/**
Every generated output the golden files pin: a template's file holds one per case. The export
formats beside them, `*.exports.txt`, are no plugin code.
*/
function goldenOutputs(): { name: string; code: string }[] {
  return ['generator', 'raw-mode', 'templates'].flatMap((directory) =>
    readdirSync(path.join(GOLDEN, directory))
      .filter((file) => file.endsWith('.js'))
      .flatMap((file) =>
        readFileSync(path.join(GOLDEN, directory, file), 'utf8')
          .split(/^(?=\/\/ ==== case: )/mu)
          .map((code, index) => ({ name: `${directory}/${file}#${String(index)}`, code }))
      )
  )
}

describe(residualFormsIn, () => {
  it('names each form the engine lacks, and none it accepts', () => {
    const found = ENGINE_PROBES.filter(({ year }) => year <= LEVEL)
      .map(({ id, year, source }) => ({ id, year, forms: formsIn(`(function(){${source}\n})`) }))
      .filter(({ forms }) => forms.length > 0)

    expect(found).toStrictEqual(RESIDUAL)
  })

  it('names a form once however often the code holds it, wherever it stands', () => {
    const code = [
      'const first = /a/dg, second = { deep: [() => /b/d] };',
      'class A { #a; static { this.ready = true } has(o) { return #a in o && #a in this } }',
      'class B extends A { static { this.ready = false } }'
    ].join('\n')

    expect(formsIn(code)).toStrictEqual(RESIDUAL.flatMap(({ forms }) => forms))
  })

  it('leaves code alone that only looks like one', () => {
    const code = [
      "const text = 'static { } #a in o /a/d', d = 1;",
      'class A { static block = {}; static static() {} has(o) { return "a" in o } }',
      'const ratio = 4 / 2 /d; // /a/d',
      'const day = /d/g;'
    ].join('\n')

    expect(formsIn(code)).toStrictEqual([])
  })

  it('finds none in any output the golden files pin', () => {
    const outputs = goldenOutputs()
    const accepted = outputs.filter(({ code }) => !/^\/\/ rejects: /mu.test(code))
    const holding = accepted.filter(({ code }) => formsIn(code).length > 0).map(({ name }) => name)
    process.stdout.write(
      `golden outputs scanned: ${String(accepted.length)}, ` +
        `skipped as rejected: ${String(outputs.length - accepted.length)}, ` +
        `residual found: ${String(holding.length)}, left out: *.exports.txt\n`
    )

    expect(accepted.length, 'golden outputs scanned').toBeGreaterThan(0)
    expect(holding).toStrictEqual([])
  })
})
