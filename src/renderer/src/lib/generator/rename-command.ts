import type { PluginCommand } from '../../types/plugin'
import { scanLiterals } from '../../../../shared/override-extractor'
import { registrationCall, skeletonLines } from './body'
import { escapeJSString } from './escape'

/**
Custom code after a rename, and where in it each renamed registration starts
*/
export interface RenamedCode {
  readonly code: string
  readonly calls: readonly number[]
}

interface CommandRename {
  readonly command: PluginCommand
  readonly name: string
  readonly pluginName: string
  /**
  The plugin's commands that have the old name, in list order
  */
  readonly namesakes: readonly PluginCommand[]
}

/**
The texts the app writes into custom code that hold a command's name
*/
interface CommandTexts {
  readonly skeleton: ReturnType<typeof skeletonLines>
  readonly templateCall: string
}

const commandTexts = (name: string, pluginName: string): CommandTexts => ({
  skeleton: skeletonLines(name),
  templateCall: registrationCall(`'${escapeJSString(pluginName)}'`, name)
})

/**
Where `call` starts a line of code that runs: not in a comment or a longer string.
*/
function callPlaces(code: string, call: string): number[] {
  const literals = scanLiterals(code)
  return code
    .matchAll(/^[\t ]*(?=PluginManager\.)/gm)
    .map((match) => match.index + match[0].length)
    .filter((at) => code.startsWith(call, at))
    .filter((at) => literals.every(({ start, end }) => at < start || end <= at))
    .toArray()
}

interface Calls {
  readonly skeletons: readonly number[]
  readonly templates: readonly number[]
}

/**
The registrations in `code` that are the command's own. After `last`, the rename that left this
very code, they are the ones it renamed: another command can have the name by now, as happens while
a longer name is typed. Otherwise all of them are when no other command has the name. Commands that
share a name own the skeletons in list order, as both are added in that order; a template's
registration could be anyone's, and so could a skeleton when their number differs.
*/
function ownCalls(
  code: string,
  texts: CommandTexts,
  { command, namesakes }: CommandRename,
  last?: RenamedCode
): Calls {
  const skeletons = callPlaces(code, texts.skeleton.call)
  const templates = callPlaces(code, texts.templateCall)
  if (last?.code === code) {
    const renamed = new Set(last.calls)
    return {
      skeletons: skeletons.filter((at) => renamed.has(at)),
      templates: templates.filter((at) => renamed.has(at))
    }
  }
  if (namesakes.length === 1) return { skeletons, templates }
  if (skeletons.length !== namesakes.length) return { skeletons: [], templates: [] }
  const place = namesakes.findIndex(({ id }) => id === command.id)
  return { skeletons: skeletons.slice(place, place + 1), templates: [] }
}

interface Edit {
  readonly at: number
  readonly from: string
  readonly to: string
}

/**
The edits that rename the skeleton whose registration starts at `at`: the comment above it, the
registration, and the comment in its body.
*/
function skeletonEdits(
  code: string,
  at: number,
  old: CommandTexts['skeleton'],
  now: CommandTexts['skeleton']
): Edit[] {
  const edits = [{ at, from: old.call, to: now.call }]
  const above = code.slice(0, at).trimEnd()
  if (above.endsWith(old.header)) {
    edits.unshift({ at: above.length - old.header.length, from: old.header, to: now.header })
  }
  const next = code.indexOf(old.call, at + 1)
  const todo = code.indexOf(old.todo, at)
  if (todo !== -1 && (next === -1 || todo < next)) {
    edits.push({ at: todo, from: old.todo, to: now.todo })
  }
  return edits
}

/**
The custom code with a command's new name in each registration the app wrote for it: its skeleton,
with the two comments that name it, and the one of an inserted command template. Every other use of
the name stays. Undefined when the code holds no such registration, or nothing tells which one is
the command's.
*/
export function renameCommandInCode(
  code: string,
  rename: CommandRename,
  last?: RenamedCode
): RenamedCode | undefined {
  const { command, name, pluginName } = rename
  const old = commandTexts(command.name, pluginName)
  const now = commandTexts(name, pluginName)
  const { skeletons, templates } = ownCalls(code, old, rename, last)
  const edits = [
    ...skeletons.flatMap((at) => skeletonEdits(code, at, old.skeleton, now.skeleton)),
    ...templates.map((at) => ({ at, from: old.templateCall, to: now.templateCall }))
  ].toSorted((a, b) => a.at - b.at)
  if (edits.length === 0) return undefined

  const ownPlaces = new Set([...skeletons, ...templates])
  const calls: number[] = []
  let renamed = ''
  let end = 0
  for (const { at, from, to } of edits) {
    renamed += code.slice(end, at)
    if (ownPlaces.has(at)) calls.push(renamed.length)
    renamed += to
    end = at + from.length
  }
  return { code: renamed + code.slice(end), calls }
}
