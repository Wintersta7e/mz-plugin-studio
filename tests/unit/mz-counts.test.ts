// The counts of a run of every case that say it was not whole: a check that ran on nothing counts 0
// and must not pass. Only the errors of the stock boot may be 0, and only in the game's own engine.
import { describe, expect, it } from 'vitest'
import { shortfalls, type MzLevel } from '../../e2e/mz/counts'

const LEVELS: readonly MzLevel[] = ['browser', 'nwjs']
const NEEDED = { templates: 3, categories: 2 }
const WHOLE = {
  templates: 3,
  corpus: 4,
  raw: 5,
  categories: 2,
  commands: 6,
  values: 7,
  hostile: 1,
  'baseline-errors': 1,
  'manifest-files': 8,
  launches: 9,
  reports: 9
}

describe(shortfalls, () => {
  it('takes a stock boot that logs no error in the game engine as no shortfall', () => {
    expect(shortfalls('nwjs', { ...WHOLE, 'baseline-errors': 0 }, NEEDED)).toStrictEqual([])
  })

  it('names a stock boot that logs no error in the browser', () => {
    expect(shortfalls('browser', { ...WHOLE, 'baseline-errors': 0 }, NEEDED)).toStrictEqual([
      'baseline-errors 0'
    ])
  })

  it.each(LEVELS)('finds nothing wrong with a whole run: %s', (level) => {
    expect(shortfalls(level, WHOLE, NEEDED)).toStrictEqual([])
  })

  it.each(LEVELS)('names every other count of 0: %s', (level) => {
    const others = Object.keys(WHOLE).filter((name) => name !== 'baseline-errors')
    const unnamed = others.filter(
      (name) => !shortfalls(level, { ...WHOLE, [name]: 0 }, NEEDED).includes(`${name} 0`)
    )

    expect(others).toHaveLength(10)
    expect(unnamed).toStrictEqual([])
  })

  it.each(LEVELS)('names templates, categories and reports that are missing: %s', (level) => {
    const partial = { ...WHOLE, templates: 2, categories: 1, reports: 8 }

    expect(shortfalls(level, partial, NEEDED)).toStrictEqual([
      'templates 2/3',
      'categories 1/2',
      'reports 8 launches 9'
    ])
  })
})
