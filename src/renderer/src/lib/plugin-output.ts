import type { PluginBaseline, PluginDefinition } from '../types/plugin'
import {
  RawModeParseError,
  duplicateStructNames,
  generateHeaderOnly,
  generatePlugin,
  generateRawMode,
  hasMainBlock,
  sourceParseError,
  sourceResidual
} from './generator'
import { escapeJSDoubleQuote, escapeJSString } from './generator/escape'
import { withoutOwnName } from './generator/own-name'
import { residualFormsIn } from './generator/engine-residual'
import { parseScript } from './generator/parse'

export type OutputRefusal =
  | 'source-missing'
  | 'header-without-main-block'
  | 'unparsable-source'
  | 'invalid-output'
  | 'duplicate-struct'

/**
What the one parse of a code tells: why it does not parse as a classic script (null when it does),
and the syntax in it that parses but that MZ's engine lacks, by name.
*/
export interface ParseFindings {
  parseError: string | null
  engineResidual: readonly string[]
}

/**
The code a save writes with what its parse tells, or why raw mode cannot save it.
*/
export type PluginOutput =
  | ({ ok: true; code: string } & ParseFindings)
  | { ok: false; refusal: OutputRefusal; message: string }

/**
`code` parsed as MZ loads it, a classic script.
*/
function parseOutput(code: string): ParseFindings {
  try {
    return { parseError: null, engineResidual: residualFormsIn(parseScript(code)) }
  } catch (error) {
    if (error instanceof SyntaxError) return { parseError: error.message, engineResidual: [] }
    throw error
  }
}

/**
Loaded from a file, as opposed to created in the app.
*/
export function isImported(plugin: Pick<PluginDefinition, 'importedFrom'>): boolean {
  return plugin.importedFrom !== undefined
}

/**
Raw mode is on for an imported plugin unless the user turned it off.
*/
export function isRawMode(
  plugin: Pick<PluginDefinition, 'importedFrom'>,
  isChosen = true
): boolean {
  return isImported(plugin) && isChosen
}

/**
The `.js` file a save writes: the file an imported plugin came from, else one named after it.
*/
export const saveFileName = (plugin: Pick<PluginDefinition, 'importedFrom' | 'meta'>): string =>
  plugin.importedFrom ?? `${plugin.meta.name}.js`

/**
The last segment of `path`, with either separator.
*/
export const fileNameOf = (path: string): string => path.split(/[\\/]/).pop() ?? path

/**
What a plugin would lose in a game when `code`, the code a save writes, is saved to `filePath`:
MZ finds its commands by the exact file name and its parameters by the file name in any letter
case. Null when nothing, and when the plugin's own code never quotes its name: generated code
reads the name from its file, as a loaded plugin's own may.
*/
export function fileNameMismatch(
  plugin: PluginDefinition,
  filePath: string,
  code: string
): { commands: boolean; parameters: boolean } | null {
  const name = plugin.meta.name
  if (!name) return null
  const quoted = [`'${escapeJSString(name)}'`, `"${escapeJSDoubleQuote(name)}"`, `\`${name}\``]
  // In code generated whole, only the Code tab's text can name the plugin
  const own = code === generatePlugin(plugin) ? (plugin.customCode ?? '') : code
  const ownCode = withoutOwnName(own, name)
  if (quoted.every((literal) => !ownCode.includes(literal))) return null
  const stem = fileNameOf(filePath).replace(/\.js$/i, '')
  const isCommands = plugin.commands.length > 0 && stem !== name
  const isParameters = plugin.parameters.length > 0 && stem.toLowerCase() !== name.toLowerCase()
  return isCommands || isParameters ? { commands: isCommands, parameters: isParameters } : null
}

/**
The file text raw mode builds on and the values it was read with; null when either is not
loaded, which is when raw mode refuses with `source-missing`.
*/
export function loadedSource(
  plugin: Pick<PluginDefinition, 'rawSource'>,
  baseline: PluginBaseline | null
): { rawSource: string; baseline: PluginBaseline } | null {
  return baseline === null || plugin.rawSource === undefined || plugin.rawSource === ''
    ? null
    : { rawSource: plugin.rawSource, baseline }
}

/**
The code a save writes, or why raw mode cannot save it.
*/
export function generatePluginOutput(
  plugin: PluginDefinition,
  isRaw: boolean,
  baseline: PluginBaseline | null
): PluginOutput {
  if (!isRaw) {
    const code = generatePlugin(plugin)
    return { ok: true, code, ...parseOutput(code) }
  }
  const source = loadedSource(plugin, baseline)
  if (source === null) {
    return {
      ok: false,
      refusal: 'source-missing',
      message: `Not saved: the original file ${saveFileName(plugin)} is not loaded. Reload it from the project, or turn raw mode off to save regenerated code.`
    }
  }
  const { rawSource } = source
  if (
    !hasMainBlock(rawSource) &&
    generateHeaderOnly(plugin) !== generateHeaderOnly(source.baseline)
  ) {
    return {
      ok: false,
      refusal: 'header-without-main-block',
      message: `Header changes cannot be saved: ${saveFileName(plugin)} has no main annotation block (/*: or /*:en). Undo the header changes, or turn raw mode off to save regenerated code.`
    }
  }
  // Raw mode finds a struct's block in the file by its name, so two structs of one name would
  // both be written into the first one's block
  const [duplicate] = duplicateStructNames(plugin.structs)
  if (duplicate !== undefined) {
    return {
      ok: false,
      refusal: 'duplicate-struct',
      message: `Not saved: two structs are named ${duplicate}, so raw mode cannot tell which block of ${saveFileName(plugin)} each one is. Rename one of them, then save again.`
    }
  }
  let code: string
  try {
    code = generateRawMode(plugin, source.baseline)
  } catch (error) {
    if (!(error instanceof RawModeParseError)) throw error
    return {
      ok: false,
      refusal: 'unparsable-source',
      message: `Not saved: ${saveFileName(plugin)} is not valid JavaScript for RPG Maker MZ (${error.parseError}), so raw mode cannot place added parameters, commands or structs in it. Undo those additions, or turn raw mode off to save regenerated code.`
    }
  }
  // The file written back unchanged: raw mode's own read of it says what a parse would
  if (code === rawSource) {
    return {
      ok: true,
      code,
      parseError: sourceParseError(code) ?? null,
      engineResidual: sourceResidual(code)
    }
  }
  const parsed = parseOutput(code)
  // The game cannot run a plugin that does not parse; a file that did not parse before is
  // still written as edited
  if (parsed.parseError !== null && sourceParseError(rawSource) === undefined) {
    return {
      ok: false,
      refusal: 'invalid-output',
      message: `Not saved: the code raw mode built for ${saveFileName(plugin)} is not valid JavaScript for RPG Maker MZ (${parsed.parseError}), so the game cannot run it. Undo the last edits, or turn raw mode off to save regenerated code.`
    }
  }
  return { ok: true, code, ...parsed }
}
