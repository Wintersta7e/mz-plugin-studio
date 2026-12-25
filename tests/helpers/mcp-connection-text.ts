// Takes apart the text Copy Connection puts on the clipboard: the lines a person reads, and the
// JSON between them, which a client's settings file has to take as it is.

/**
A JSON block from its line `{` to its line `}`
*/
const BLOCK = /^\{$.+?^\}$/gms

/**
`lines` is the text with `{}` in place of each JSON block, `blocks` what a program reads in them
*/
export function connectionParts(text: string): { lines: string; blocks: unknown[] } {
  return {
    lines: text.replaceAll(BLOCK, '{}'),
    blocks: Array.from(text.matchAll(BLOCK), ([block]): unknown => JSON.parse(block))
  }
}
