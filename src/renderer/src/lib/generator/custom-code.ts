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
How many places of `code` have `sought`, those that overlap included, and where the last one ends.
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
    if (held !== sought.length) continue
    matches += 1
    end = index + 1
  }
  return { matches, end }
}

/**
How many times the code has `oldText`, places that overlap included, and the code with `newText` in
its place if that is once. Texts are compared whatever their line ends; the new one gets those of the
text it replaces, or of the code when that is within a line.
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
  const replaced = code.slice(start, end)
  const isCrlf = (replaced.includes('\n') ? replaced : code).includes('\r\n')
  const inserted = isCrlf ? withLf(newText).replaceAll('\n', '\r\n') : withLf(newText)
  return { matches, code: code.slice(0, start) + inserted + code.slice(end) }
}
