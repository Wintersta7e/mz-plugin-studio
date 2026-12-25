// What can be told of a value nothing is known about: read from a file, sent by another process, or
// thrown.

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
The message of a thrown value, which need not be an error
*/
export const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)
