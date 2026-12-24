// Cuts what a read tool answers into parts that fit. A size is counted in characters of JSON, as
// that is what a client gets: a quote or a line end in a text takes two.
import type { LineWindow, McpLineWindow, McpPage, McpTextInfo } from '../../../../shared/mcp-tools'

export const jsonLength = (value: unknown): number => JSON.stringify(value).length

/**
The lines of a text, each with its line end; an empty text has none
*/
const linesOf = (text: string): string[] => (text === '' ? [] : text.split(/(?<=\n)/))

export const textInfo = (text: string): McpTextInfo => ({
  length: text.length,
  lineCount: linesOf(text).length
})

/**
The first of `parts` that fit into `budget` together
*/
function fitting<T>(parts: readonly T[], budget: number, sizeOf: (part: T) => number): T[] {
  let left = budget
  const end = parts.findIndex((part) => {
    left -= sizeOf(part)
    return left < 0
  })
  return end === -1 ? [...parts] : parts.slice(0, end)
}

/**
The entries from `offset` on that fit into `budget` characters with the page around them. With no
room for the first one the page is empty, and its `nextOffset` is its own offset.
*/
export function pageWithin<T>(items: readonly T[], offset: number, budget: number): McpPage<T> {
  const total = items.length
  const around = jsonLength({ total, offset, nextOffset: total, items: [] })
  // One more for the comma after it
  const held = fitting(items.slice(offset), budget - around, (item) => jsonLength(item) + 1)
  const nextOffset = offset + held.length
  return { total, offset, ...(nextOffset < total && { nextOffset }), items: held }
}

/**
The lines asked for that fit into `budget` characters with the window around them. With no room for
the first one the window is empty, and its `nextLine` is its own first line.
*/
export function lineWindow(
  text: string,
  { fromLine, lineCount }: LineWindow,
  budget: number
): McpLineWindow {
  const lines = linesOf(text)
  const around = jsonLength({ fromLine, lineCount, text: '', nextLine: lines.length })
  const start = fromLine - 1
  const wanted = lines.slice(start, start + lineCount)
  // Without the quotes around each: the lines become one text
  const held = fitting(wanted, budget - around, (line) => jsonLength(line) - 2)
  const nextLine = fromLine + held.length
  return {
    fromLine,
    lineCount: held.length,
    text: held.join(''),
    ...(nextLine <= lines.length && { nextLine })
  }
}
