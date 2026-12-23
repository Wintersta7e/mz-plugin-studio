// The code preview edits only the lines that changed between two generations. The changed line
// runs, applied to the old text, give the new text exactly, whatever ends its lines; a run holds
// no line both texts share at its edges; a long change gives up the diff instead.
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { PluginParser } from '../../src/main/services/plugin-parser'
import { generateRawMode } from '../../src/renderer/src/lib/generator'
import { previewHunks, toModelEdits, type LineHunk } from '../../src/renderer/src/lib/preview-hunks'
import { createEmptyParameter, toBaseline } from '../../src/shared/types/plugin'
import { propertyRuns } from '../helpers/property-runs'

const RUNS = propertyRuns('preview hunks')

// The most changed lines the preview diffs, each removed and each added line counted
const DIFF_LIMIT = 200

/**
The lines of `text`, each with its terminator, as the editor counts them.
*/
const linesOf = (text: string): string[] =>
  (text.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) ?? []).filter((line) => line !== '')

/**
`oldText` with each hunk applied, the last first so the earlier ones' line numbers hold.
*/
function applyHunks(oldText: string, hunks: readonly LineHunk[]): string {
  const lines = linesOf(oldText)
  for (const { start, deleteCount, lines: inserted } of hunks.toReversed()) {
    lines.splice(start, deleteCount, ...inserted)
  }
  return lines.join('')
}

// Few distinct lines, so two texts share many of them; every terminator, and none on the last
const line = fc.tuple(
  fc.constantFrom('a', 'b', 'c', '', 'const x = 1;'),
  fc.constantFrom('\n', '\r\n', '\r')
)
const text = fc
  .tuple(fc.array(line, { maxLength: 30 }), fc.constantFrom('', 'end'))
  .map(([lines, last]) => lines.map(([body, end]) => body + end).join('') + last)

/**
The old and new lines each hunk replaces, with the old lines read from `oldText`.
*/
function sides(oldText: string, hunks: readonly LineHunk[]): { old: string[]; next: string[] }[] {
  const old = linesOf(oldText)
  return hunks.map(({ start, deleteCount, lines }) => ({
    old: old.slice(start, start + deleteCount),
    next: [...lines]
  }))
}

const HEADER =
  '/*:\n * @target MZ\n * @plugindesc Rename\n * @param A\n * @type number\n * @default 1\n */\n'
const BODY = "(() => {\n    'use strict';\n    window.__rename = 1;\n})();\n"

/**
The raw mode output of a synthetic imported plugin with an added parameter called `name`.
*/
function rawOutput(name: string): string {
  const opened = {
    ...PluginParser.parsePlugin(HEADER + BODY, 'Rename.js'),
    importedFrom: 'Rename.js'
  }
  const added = { ...createEmptyParameter(), id: 'p-added', name }
  return generateRawMode(
    { ...opened, parameters: [...opened.parameters, added] },
    toBaseline(opened)
  )
}

describe('preview hunks', () => {
  it('applies the hunks to the old text to give the new text', () => {
    expect.hasAssertions()

    fc.assert(
      // Two texts of at most 30 lines each stay within the diff limit, so every pair has hunks
      fc.property(text, text, (oldText, newText) => {
        const hunks = previewHunks(oldText, newText) ?? []

        expect(applyHunks(oldText, hunks)).toBe(newText)
      }),
      RUNS
    )
  })

  it('covers only lines that differ', () => {
    expect.hasAssertions()

    fc.assert(
      fc.property(text, text, (oldText, newText) => {
        const hunks = previewHunks(oldText, newText) ?? []
        const shared = sides(oldText, hunks).filter(
          ({ old, next }) =>
            old.length + next.length === 0 ||
            (old.length > 0 && (old[0] === next[0] || old.at(-1) === next.at(-1)))
        )
        const touching = hunks.filter(
          (hunk, index) =>
            index > 0 &&
            hunk.start <= (hunks[index - 1]?.start ?? 0) + (hunks[index - 1]?.deleteCount ?? 0)
        )

        expect(shared, 'hunks with a shared line at an edge').toStrictEqual([])
        expect(touching, 'hunks touching the hunk before').toStrictEqual([])
        expect(oldText === newText ? hunks : [], 'hunks of equal texts').toStrictEqual([])
      }),
      RUNS
    )
  })

  it('turns hunks into model edits whose ranges are lines of the old text', () => {
    expect.hasAssertions()

    const edits = toModelEdits(
      [
        { start: 0, deleteCount: 1, lines: ['A\n'] },
        { start: 2, deleteCount: 1, lines: [] },
        { start: 3, deleteCount: 0, lines: ['d'] }
      ],
      3,
      2
    )

    expect(edits).toStrictEqual([
      {
        range: { startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 1 },
        text: 'A\n'
      },
      { range: { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 2 }, text: '' },
      { range: { startLineNumber: 3, startColumn: 2, endLineNumber: 3, endColumn: 2 }, text: 'd' }
    ])
  })

  it('renames an added parameter in raw mode with two hunks', () => {
    expect.hasAssertions()

    const before = rawOutput('Speed')
    const after = rawOutput('Speedy')
    const hunks = previewHunks(before, after) ?? []

    expect(hunks, 'hunks of the rename').toHaveLength(2)
    expect(applyHunks(before, hunks)).toBe(after)
  })

  it('gives up past the most changed lines it diffs', () => {
    expect.hasAssertions()

    // Lines added between a first and a last line both texts share
    const added = (count: number): string =>
      [
        'first\n',
        ...Array.from({ length: count }, (_, index) => `added ${String(index)}\n`),
        'last\n'
      ].join('')

    expect(
      previewHunks('first\nlast\n', added(DIFF_LIMIT)),
      `${String(DIFF_LIMIT)} added lines`
    ).toHaveLength(1)
    expect(
      previewHunks('first\nlast\n', added(DIFF_LIMIT + 1)),
      `${String(DIFF_LIMIT + 1)} added lines`
    ).toBeUndefined()
  })
})

// Two generated texts are equal in some runs only, so equal texts get a case of their own
describe('preview hunks of equal texts', () => {
  it('finds none', () => {
    const texts = ['', 'a\n', 'a\r\nb\nend']

    expect(texts.map((text) => previewHunks(text, text))).toStrictEqual([[], [], []])
  })
})
