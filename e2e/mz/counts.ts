// What a level's summary counts must reach before its run is taken as whole.

export type MzLevel = 'browser' | 'nwjs'

/**
Every way the counts fall short: a count of 0, fewer templates than the registry holds, fewer
plugins authored than there are categories, fewer reports read than boots started. The stock
project may boot without an error in the engine it is made for, so 0 baseline errors pass there:
a planted plugin proves at that level that a logged error is seen.
*/
export function shortfalls(
  level: MzLevel,
  counts: Readonly<Record<string, number>>,
  needed: { readonly templates: number; readonly categories: number }
): string[] {
  const { templates = 0, categories = 0, launches = 0, reports = 0 } = counts
  return [
    ...Object.entries(counts)
      .filter(([name, count]) => count === 0 && !(level === 'nwjs' && name === 'baseline-errors'))
      .map(([name]) => `${name} 0`),
    ...(templates < needed.templates
      ? [`templates ${String(templates)}/${String(needed.templates)}`]
      : []),
    ...(categories < needed.categories
      ? [`categories ${String(categories)}/${String(needed.categories)}`]
      : []),
    ...(reports === launches ? [] : [`reports ${String(reports)} launches ${String(launches)}`])
  ]
}
