import { diffArrays } from 'diff'

/**
Past this many changed lines (each removed and each added line counts) the preview replaces its
whole text instead of diffing further.
*/
const PREVIEW_MAX_EDIT_LENGTH = 200

/**
A run of lines replaced: from line `start` (0-based), `deleteCount` old lines give way to `lines`.
Every line keeps its terminator.
*/
export interface LineHunk {
  readonly start: number
  readonly deleteCount: number
  readonly lines: readonly string[]
}

/**
An edit of the editor's text model: the range is in the text before any of the edits.
*/
export interface ModelEdit {
  range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
  text: string
}

/**
The lines of `text`, each with its terminator; `\r\n`, `\r` and `\n` each end a line, as the
editor counts lines.
*/
function linesOf(text: string): string[] {
  // The match at the very end is empty; every other match holds a character at least
  return (text.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) ?? []).filter((line) => line !== '')
}

function commonPrefix(old: readonly string[], next: readonly string[]): number {
  const limit = Math.min(old.length, next.length)
  let count = 0
  while (count < limit && old[count] === next[count]) count += 1
  return count
}

function commonSuffix(old: readonly string[], next: readonly string[], prefix: number): number {
  const limit = Math.min(old.length, next.length) - prefix
  let count = 0
  while (count < limit && old[old.length - 1 - count] === next[next.length - 1 - count]) count += 1
  return count
}

/**
The changed line runs that turn `oldText` into `newText`, or `undefined` when more lines changed
than `PREVIEW_MAX_EDIT_LENGTH` allows.
*/
export function previewHunks(oldText: string, newText: string): readonly LineHunk[] | undefined {
  const old = linesOf(oldText)
  const next = linesOf(newText)
  const prefix = commonPrefix(old, next)
  const suffix = commonSuffix(old, next, prefix)
  const changes = diffArrays(
    old.slice(prefix, old.length - suffix),
    next.slice(prefix, next.length - suffix),
    { maxEditLength: PREVIEW_MAX_EDIT_LENGTH }
  )
  if (changes === undefined) return undefined

  const hunks: LineHunk[] = []
  let line = prefix
  let open: { start: number; deleteCount: number; lines: string[] } | undefined
  for (const change of changes) {
    if (!change.added && !change.removed) {
      if (open !== undefined) hunks.push(open)
      open = undefined
      line += change.count
      continue
    }
    open ??= { start: line, deleteCount: 0, lines: [] }
    if (change.removed) {
      open.deleteCount += change.count
      line += change.count
    } else {
      open.lines.push(...change.value)
    }
  }
  if (open !== undefined) hunks.push(open)
  return hunks
}

/**
The hunks as edits of a model holding their old text, one edit per hunk. Line `n` (0-based)
starts at the model's line `n + 1`; a run that ends with the text ends at the last column.
*/
export function toModelEdits(
  hunks: readonly LineHunk[],
  lineCount: number,
  lastLineMaxColumn: number
): ModelEdit[] {
  const at = (line: number): { lineNumber: number; column: number } =>
    line + 1 <= lineCount
      ? { lineNumber: line + 1, column: 1 }
      : { lineNumber: lineCount, column: lastLineMaxColumn }
  return hunks.map(({ start, deleteCount, lines }) => {
    const from = at(start)
    const to = at(start + deleteCount)
    return {
      range: {
        startLineNumber: from.lineNumber,
        startColumn: from.column,
        endLineNumber: to.lineNumber,
        endColumn: to.column
      },
      text: lines.join('')
    }
  })
}
