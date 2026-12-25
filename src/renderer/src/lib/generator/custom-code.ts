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
How many times the code has `oldText`, counted without overlaps, and the code with `newText` in its
place if that is once. Texts are compared whatever their line ends; the new one gets those of the
text it replaces, or of the code when that is within a line.
*/
export function replacedCode(
  code: string,
  oldText: string,
  newText: string
): { matches: number; code: string } {
  const sought = withLf(oldText)
  // Not a pattern, whose length has a limit, nor `replace`, which reads `$&` in the new text
  const [before = '', ...others] = withLf(code).split(sought)
  const matches = others.length
  if (matches !== 1) return { matches, code }
  const start = offsetIn(code, before.length)
  const end = offsetIn(code, before.length + sought.length)
  const replaced = code.slice(start, end)
  const isCrlf = (replaced.includes('\n') ? replaced : code).includes('\r\n')
  const inserted = isCrlf ? withLf(newText).replaceAll('\n', '\r\n') : withLf(newText)
  return { matches, code: code.slice(0, start) + inserted + code.slice(end) }
}
