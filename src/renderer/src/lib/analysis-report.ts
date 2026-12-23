// The texts of the project analysis: what each finding says, in the Analysis view and in the
// Markdown report made from the same scan.
import type { SkippedPluginFile } from '../../../shared/ipc-types'
import type { PluginConflict } from './conflict-detector'
import type { DependencyIssue, DependencyReport } from './dependency-analyzer'

const EM_DASH = '\u{2014}'
const RIGHT_ARROW = '\u{2192}'

export const NO_CONFLICTS = 'No conflicts detected'
export const NO_ISSUES = 'No dependency issues'

/**
What a finding says: the line that names it, and what is known beyond that, or nothing
*/
interface FindingText {
  title: string
  detail: string
}

export function conflictText({ method, plugins }: PluginConflict): FindingText {
  return {
    title: method,
    detail: plugins.map((name) => name || '(unnamed)').join(` ${RIGHT_ARROW} `)
  }
}

export function issueText({ message, details = '' }: DependencyIssue): FindingText {
  return { title: message, detail: details }
}

export function skippedText({ filename, reason }: SkippedPluginFile): string {
  return `${filename} ${EM_DASH} ${reason}`
}

/**
How many plugin files the conflict check could not cover, as the scan could not read them
*/
export function notReadText(count: number): string {
  return count === 1
    ? '1 plugin file could not be read and was not checked for conflicts'
    : `${String(count)} plugin files could not be read and were not checked for conflicts`
}

// The text with every character escaped that Markdown would take for formatting; an underscore
// inside a word formats nothing and stays as it is
function markdownText(text: string): string {
  return text.replaceAll(/[\\`*~<[\]]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, String.raw`\$&`)
}

function findingLines(severity: string, { title, detail }: FindingText): string[] {
  const line = `- **${severity}** ${markdownText(title)}`
  // Two spaces keep the detail in the list item, a paragraph of its own
  return detail === '' ? [line] : [line, '', `  ${markdownText(detail)}`]
}

/**
The last scan of the project at `projectPath` as Markdown. Only the project folder's own name is in
it, no path. With a file the scan could not read, it claims nothing about that file.
*/
export function formatAnalysisReport({
  conflicts,
  dependencies,
  scanned,
  skipped,
  projectPath
}: Readonly<{
  conflicts: readonly PluginConflict[]
  dependencies: DependencyReport
  scanned: number
  skipped: readonly SkippedPluginFile[]
  projectPath: string
}>): string {
  const { issues } = dependencies
  const folder = projectPath.split(/[/\\]/).findLast((part) => part !== '') ?? ''
  const noneFound = (text: string): string[] => [
    skipped.length === 0 ? text : 'None found among the plugins read'
  ]
  const lines = [
    '# Plugin analysis',
    '',
    `- Project folder: ${markdownText(folder)}`,
    `- Plugins scanned: ${String(scanned)}`,
    `- Plugin files not read: ${String(skipped.length)}`,
    `- Conflicts: ${String(conflicts.length)}`,
    `- Dependency issues: ${String(issues.length)}`,
    '',
    '## Conflicts',
    '',
    ...(skipped.length > 0 ? [notReadText(skipped.length), ''] : []),
    ...(conflicts.length > 0
      ? conflicts.flatMap((conflict) => findingLines(conflict.severity, conflictText(conflict)))
      : noneFound(NO_CONFLICTS)),
    '',
    '## Dependencies',
    '',
    ...(issues.length > 0
      ? issues.flatMap((issue) => findingLines(issue.severity, issueText(issue)))
      : noneFound(NO_ISSUES)),
    ...(skipped.length > 0
      ? [
          '',
          '## Plugin files not read',
          '',
          ...skipped.map((file) => `- ${markdownText(skippedText(file))}`)
        ]
      : [])
  ]
  return `${lines.join('\n')}\n`
}
