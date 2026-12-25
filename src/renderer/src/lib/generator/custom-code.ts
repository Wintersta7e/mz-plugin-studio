/**
The plugin's own code with a template's code appended: after a blank line below code already
there, or as the whole text when there is none (whitespace only counts as none)
*/
export function appendTemplateCode(customCode: string, code: string): string {
  return customCode.trim() === '' ? code : customCode + '\n\n' + code
}

const withLf = (text: string): string => text.replaceAll('\r\n', '\n')

/**
Where the character at `offset` of `withLf(code)` is in `code`: one further for each CRLF before it
*/
function offsetIn(code: string, offset: number): number {
  const breaks = withLf(code).slice(0, offset).split('\n').length - 1
  return offset + code.split('\n', breaks).filter((line) => line.endsWith('\r')).length
}

/**
How much of the start of `sought` a text ends with after `char`, when it ended with `held`
characters of it before. `ends` has, for each start of `sought`, the longest shorter one that is
its end too: the next to try.
*/
const heldAfter = (sought: string, ends: readonly number[], held: number, char: string): number => {
  let length = held
  while (length > 0 && sought.charAt(length) !== char) length = ends[length - 1] ?? 0
  return sought.charAt(length) === char ? length + 1 : 0
}

/**
Whether `offset` is between the two halves of one character
*/
const isInCharacter = (text: string, offset: number): boolean =>
  (text.codePointAt(offset - 1) ?? 0) > 0xff_ff

/**
How many places of `code` have `sought`, those that overlap included, and where the last one ends.
None begins or ends within a character.
Reads each text once: to compare them at every place takes hours for long ones that repeat.
*/
const placesOf = (code: string, sought: string): { matches: number; end: number } => {
  const ends = [0]
  let held = 0
  for (let index = 1; index < sought.length; index += 1) {
    held = heldAfter(sought, ends, held, sought.charAt(index))
    ends.push(held)
  }
  held = 0
  let matches = 0
  let end = 0
  for (let index = 0; index < code.length; index += 1) {
    held = heldAfter(sought, ends, held, code.charAt(index))
    const start = index + 1 - sought.length
    if (held !== sought.length || isInCharacter(code, start) || isInCharacter(code, index + 1)) {
      continue
    }
    matches += 1
    end = index + 1
  }
  return { matches, end }
}

/**
The lines of a text, each with its line end
*/
const linesOf = (text: string): string[] => text.split(/(?<=\n)/)

/**
`newText` in place of `replaced`. A line both have, at the same place from the start or from the end,
stays as it was; any other gets the line end `end`.
*/
function withLineEnds(newText: string, replaced: string, end: string): string {
  const before = linesOf(replaced)
  const after = linesOf(withLf(newText))
  const isKept = (line: string, from: number): boolean => withLf(before[from] ?? '') === line
  const firstNew = after.findIndex((line, index) => !isKept(line, index))
  const shift = before.length - after.length
  return after
    .map((line, index) => {
      const from = firstNew === -1 || index < firstNew ? index : index + shift
      return isKept(line, from) ? before[from] : line.replaceAll('\n', () => end)
    })
    .join('')
}

/**
How many times the code has `oldText`, places that overlap included, and the code with `newText` in
its place if that is once. Texts are compared whatever their line ends. A line that stays the same
keeps its own; a new one gets the first there is in the text replaced or after it, else the last
one before it.
*/
export function replacedCode(
  code: string,
  oldText: string,
  newText: string
): { matches: number; code: string } {
  const sought = withLf(oldText)
  const { matches, end: endWithLf } = placesOf(withLf(code), sought)
  if (matches !== 1) return { matches, code }
  const start = offsetIn(code, endWithLf - sought.length)
  const end = offsetIn(code, endWithLf)
  const before = code.slice(0, start)
  const [lineEnd] = /\r?\n/.exec(code.slice(start)) ?? /\r?\n(?=[^\n]*$)/.exec(before) ?? ['\n']
  const inserted = withLineEnds(newText, code.slice(start, end), lineEnd)
  return { matches, code: before + inserted + code.slice(end) }
}
