// The Markdown report of the project analysis: it says what the Analysis view says, how many files
// the scan read and how many it could not, and where the project lies on the disk it keeps to itself.
import { describe, expect, it } from 'vitest'
import {
  conflictText,
  formatAnalysisReport,
  issueText,
  notReadText,
  skippedText
} from '../../src/renderer/src/lib/analysis-report'
import { detectConflicts } from '../../src/renderer/src/lib/conflict-detector'
import { validateDependencies } from '../../src/renderer/src/lib/dependency-analyzer'
import type { ScannedPluginHeader, SkippedPluginFile } from '../../src/shared/ipc-types'
import { EM_DASH, RIGHT_ARROW } from '../helpers/characters'

const PROJECT = '/games/Sample Game'
const SKIPPED: SkippedPluginFile[] = [
  { filename: 'Latin1.js', reason: 'not UTF-8' },
  { filename: 'Folder.js', reason: 'not a file' }
]
// Two plugins that override one method, one of them without a plugin it needs and loaded too early
const HEADERS = [
  header('Alpha', { base: ['Missing_Core', 'Beta'], overrides: ['Scene_Map.prototype.update'] }),
  header('Beta', { overrides: ['Scene_Map.prototype.update'] })
]

function header(name: string, rest: Partial<ScannedPluginHeader> = {}): ScannedPluginHeader {
  return {
    filename: `${name}.js`,
    name,
    base: [],
    orderAfter: [],
    orderBefore: [],
    overrides: [],
    ...rest
  }
}

function report(
  headers: ScannedPluginHeader[],
  skipped: SkippedPluginFile[] = [],
  projectPath = PROJECT
): string {
  return formatAnalysisReport({
    conflicts: detectConflicts(headers, {}).conflicts,
    dependencies: validateDependencies(headers, skipped),
    scanned: headers.length,
    skipped,
    projectPath
  })
}

describe('analysis report', () => {
  it('holds the text of every finding and of every file not read', () => {
    const { conflicts } = detectConflicts(HEADERS, {})
    const { issues } = validateDependencies(HEADERS)
    const findings = [
      ...conflicts.map((conflict) => conflictText(conflict)),
      ...issues.map((issue) => issueText(issue))
    ].flatMap(({ title, detail }) => [title, detail])
    // An issue without a detail gives an empty text
    const texts = [
      ...findings.filter((text) => text !== ''),
      ...SKIPPED.map((file) => skippedText(file))
    ]
    const text = report(HEADERS, SKIPPED)

    expect(texts.filter((each) => !text.includes(each))).toStrictEqual([])
    // One conflict and two issues, one of them with no detail, and the two files
    expect(texts).toHaveLength(7)
  })

  it('reads as one list per kind, under the counts of files read and not read', () => {
    expect(report(HEADERS, SKIPPED).split('\n')).toStrictEqual([
      '# Plugin analysis',
      '',
      '- Project folder: Sample Game',
      '- Plugins scanned: 2',
      '- Plugin files not read: 2',
      '- Conflicts: 1',
      '- Dependency issues: 2',
      '',
      '## Conflicts',
      '',
      '2 plugin files could not be read and were not checked for conflicts',
      '',
      '- **info** Scene_Map.prototype.update',
      '',
      `  Alpha ${RIGHT_ARROW} Beta`,
      '',
      '## Dependencies',
      '',
      '- **error** "Alpha" requires "Missing_Core" but it was not found in the project',
      '- **warning** "Alpha" depends on "Beta" but loads before it',
      '',
      '  Alpha is at position 1, Beta is at position 2',
      '',
      '## Plugin files not read',
      '',
      `- Latin1.js ${EM_DASH} not UTF-8`,
      `- Folder.js ${EM_DASH} not a file`,
      ''
    ])
  })

  it('never reads as no conflicts or no issues while a file was not read', () => {
    const [first] = SKIPPED
    const text = report([header('Alpha')], first && [first])

    expect(text).toContain('- Plugins scanned: 1\n- Plugin files not read: 1\n')
    expect(text).toContain(notReadText(1))
    expect(text).not.toMatch(/no conflicts|no dependency issues/i)
  })

  it('says no conflicts and no issues when every file was read and none was found', () => {
    const text = report([header('Alpha')])

    expect(text).toContain('## Conflicts\n\nNo conflicts detected\n')
    expect(text).toContain('## Dependencies\n\nNo dependency issues\n')
    expect(text).toContain('- Plugin files not read: 0\n')
  })

  it.each([PROJECT, `${PROJECT}/`, String.raw`C:\Games\Sample Game`])(
    'names the project folder of %s without its path',
    (projectPath) => {
      const text = report(HEADERS, SKIPPED, projectPath)

      expect(text).toContain('- Project folder: Sample Game\n')
      expect(text).not.toContain(projectPath)
      // Neither a drive nor a path from the root, of this project or another
      expect(text).not.toMatch(/\b[a-z]:[\\/]|(?:^|\s)[\\/]/im)
    }
  )

  it('keeps a name as it is where Markdown would take it for formatting', () => {
    const text = report([header('_Beta_', { base: ['<b>*Core*</b>'] })])

    expect(text).toContain(String.raw`"\_Beta\_" requires "\<b>\*Core\*\</b>"`)
  })
})
