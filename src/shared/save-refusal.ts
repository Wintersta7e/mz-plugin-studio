import type { SaveConflict } from './ipc-types'

/**
Why no file can be built for a plugin
*/
const OUTPUT_REFUSALS = [
  'source-missing',
  'header-without-main-block',
  'unparsable-source',
  'invalid-output',
  'duplicate-struct'
] as const

export type OutputRefusal = (typeof OUTPUT_REFUSALS)[number]

/**
Why a save is refused before it writes: no file can be built, or a regenerating save is unconfirmed
*/
export type SaveRefusal = OutputRefusal | 'needs-confirmation'

/**
Why a plugin was not saved: refused before the write, or refused by the check of the file there.
'unconfirmed' when its tab cannot tell whether that file changed since it was read or saved.
*/
export type NotSavedKind = SaveRefusal | SaveConflict | 'unconfirmed'

/**
Each of those reasons, to check an answer against
*/
export const NOT_SAVED_KINDS = [
  ...OUTPUT_REFUSALS,
  'needs-confirmation',
  'exists-unrelated',
  'changed-on-disk',
  'would-break',
  'unconfirmed'
] as const satisfies readonly NotSavedKind[]
