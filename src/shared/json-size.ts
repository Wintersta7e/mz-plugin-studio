/**
The bytes `value` takes as JSON in UTF-8, or Infinity when it has none (a cycle, a BigInt)
*/
export function jsonBytes(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length
  } catch {
    return Infinity
  }
}
