// Where inserted template code goes in the plugin's own code when no editor places it: after a
// blank line below code already there, or as the whole text when there is none.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { appendTemplateCode, replacedCode } from '../../src/renderer/src/lib/generator/custom-code'

const CODE = 'const inserted = 1;'

describe(appendTemplateCode, () => {
  it.each([
    { before: '', after: CODE },
    { before: '  \n', after: CODE },
    { before: 'a', after: `a\n\n${CODE}` },
    { before: 'a\n', after: `a\n\n\n${CODE}` }
  ])('appends to $before as $after', ({ before, after }) => {
    expect(appendTemplateCode(before, CODE)).toBe(after)
  })

  it('reads no other module', () => {
    const source = readFileSync('src/renderer/src/lib/generator/custom-code.ts', 'utf8')
    const imports = source.match(/\bimport\b|\brequire\s*\(|\bfrom\s+['"]/g) ?? []

    expect(imports, `imports: ${String(imports.length)}`).toStrictEqual([])
  })
})

/**
Every place of `sought` in `code`, by looking at each one
*/
const placesIn = (code: string, sought: string): number[] =>
  Array.from({ length: code.length }, (_, start) => start).filter((start) =>
    code.startsWith(sought, start)
  )

/**
Every text of `a` and `b` of at most `length` characters
*/
const textsUpTo = (length: number): string[] =>
  length === 0 ? [''] : ['', ...textsUpTo(length - 1).flatMap((rest) => [`a${rest}`, `b${rest}`])]

describe(replacedCode, () => {
  it.each([
    { title: 'closing braces', code: '}\n}\n}', oldText: '}\n}', matches: 2 },
    { title: 'braces with CRLF', code: '}\r\n}\r\n}', oldText: '}\n}', matches: 2 },
    { title: 'both line ends', code: '}\r\n}\n}\r\n}', oldText: '}\r\n}', matches: 3 },
    { title: 'one character', code: 'aaaa', oldText: 'aa', matches: 3 },
    { title: 'a shared end', code: 'abababa', oldText: 'aba', matches: 3 },
    { title: 'more than there is', code: 'ab', oldText: 'abab', matches: 0 }
  ])('counts places that overlap: $title, $matches', ({ code, oldText, matches }) => {
    expect(replacedCode(code, oldText, 'x')).toStrictEqual({ matches, code })
  })

  it('counts each place there is and replaces the only one, in all short codes', () => {
    const pieces = textsUpTo(4).filter((piece) => piece !== '')
    const cases = textsUpTo(7).flatMap((code) => pieces.map((piece) => ({ code, piece })))
    const wrong = cases.filter(({ code, piece }) => {
      const places = placesIn(code, piece)
      const [start = 0] = places
      const after =
        places.length === 1 ? `${code.slice(0, start)}-${code.slice(start + piece.length)}` : code
      const found = replacedCode(code, piece, '-')
      return found.matches !== places.length || found.code !== after
    })

    expect(cases).toHaveLength(255 * 30)
    expect(wrong).toStrictEqual([])
  })

  it('counts a long text that repeats itself in time', () => {
    const code = 'a'.repeat(1_000_000)

    expect(replacedCode(code, 'a'.repeat(500_000), 'x').matches).toBe(500_001)
    expect(replacedCode(code, `${'a'.repeat(500_000)}b`, 'x').matches).toBe(0)
  })
})
