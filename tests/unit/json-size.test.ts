// The size of what the MCP server hands a client: the bytes of its JSON, not its characters.
import { describe, expect, it } from 'vitest'
import { jsonBytes } from '../../src/shared/json-size'

describe(jsonBytes, () => {
  it.each([
    ['plain letters', 'abc', 5],
    ['a quote and a line end, which take two each', '"\n', 6],
    ['Japanese', '街の人', 11],
    ['a character of four bytes', '𠮷', 6],
    ['half a pair, which JSON escapes', '𠮷'.charAt(0), 8],
    ['an object', { a: ['é'] }, 12]
  ])('counts the bytes of %s', (_, value, size) => {
    expect(jsonBytes(value)).toBe(size)
    expect(Buffer.byteLength(JSON.stringify(value))).toBe(size)
  })

  it('is over any limit for what has no JSON', () => {
    const cycle: Record<string, unknown> = {}
    cycle['self'] = cycle

    expect(jsonBytes(cycle)).toBe(Infinity)
    expect(jsonBytes({ big: 1n })).toBe(Infinity)
  })
})
