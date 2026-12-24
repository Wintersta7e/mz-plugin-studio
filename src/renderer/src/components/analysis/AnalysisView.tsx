import { useState, type ReactNode } from 'react'
import { useProjectStore, useToastStore } from '../../stores'
import {
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Info,
  CheckCircle,
  AlertCircle,
  Download,
  RefreshCw
} from 'lucide-react'
import { Button } from '../ui/button'
import {
  conflictText,
  formatAnalysisReport,
  issueText,
  NO_CONFLICTS,
  NO_ISSUES,
  notReadText,
  skippedText
} from '../../lib/analysis-report'
import { exportText } from '../../lib/export-text'
import { cn } from '../../lib/utilities'
import type { ConflictReport, PluginConflict } from '../../lib/conflict-detector'
import type { DependencyIssue, DependencyReport } from '../../lib/dependency-analyzer'
import type { SkippedPluginFile } from '../../../../shared/ipc-types'

// Each entry keyed by its text and how often it came before, so a repeat keeps a key of its own
function keyedByText<T>(
  entries: readonly T[],
  textOf: (entry: T) => string
): { key: string; entry: T }[] {
  const seen = new Map<string, number>()
  return entries.map((entry) => {
    const text = textOf(entry)
    const count = seen.get(text) ?? 0
    seen.set(text, count + 1)
    return { key: `${text}#${String(count)}`, entry }
  })
}

function NoProject() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <div className="text-center text-muted-foreground">
        <p className="mb-2">No project loaded</p>
        <p className="text-sm">Open an RPG Maker MZ project to see plugin analysis</p>
      </div>
    </div>
  )
}

function ScanSkeleton() {
  return (
    <div className="space-y-4 p-6">
      <div className="shimmer h-8 w-48 rounded-lg bg-muted" />
      <div className="flex gap-4">
        <div className="shimmer h-24 flex-1 rounded-lg bg-muted" />
        <div className="shimmer h-24 flex-1 rounded-lg bg-muted" />
        <div className="shimmer h-24 flex-1 rounded-lg bg-muted" />
        <div className="shimmer h-24 flex-1 rounded-lg bg-muted" />
      </div>
      <div className="shimmer h-48 rounded-lg bg-muted" />
      <div className="shimmer h-48 rounded-lg bg-muted" />
    </div>
  )
}

function OverviewCard({
  pluginCount,
  totalOverrides,
  conflictCount,
  dependencyIssueCount
}: Readonly<{
  pluginCount: number
  totalOverrides: number
  conflictCount: number
  dependencyIssueCount: number
}>) {
  return (
    <div className="mb-4 rounded-lg border border-border bg-card p-4">
      <div className="flex gap-8">
        <div>
          <div className="text-sm text-muted-foreground">Plugins</div>
          <div className="text-2xl font-semibold">{pluginCount}</div>
        </div>
        <div>
          <div className="text-sm text-muted-foreground">Overrides</div>
          <div className="text-2xl font-semibold">{totalOverrides}</div>
        </div>
        <div>
          <div className="text-sm text-muted-foreground">Conflicts</div>
          <div
            className={cn(
              'text-2xl font-semibold',
              conflictCount > 0
                ? 'text-amber-500 light:text-warning-text'
                : 'text-green-500 light:text-success-text'
            )}
          >
            {conflictCount}
          </div>
        </div>
        <div>
          <div className="text-sm text-muted-foreground">Dependency Issues</div>
          <div
            className={cn(
              'text-2xl font-semibold',
              dependencyIssueCount > 0
                ? 'text-amber-500 light:text-warning-text'
                : 'text-green-500 light:text-success-text'
            )}
          >
            {dependencyIssueCount}
          </div>
        </div>
      </div>
    </div>
  )
}

// A card whose header button shows or hides its body; the badge sits after the title
function AnalysisCard({
  title,
  isOpen,
  setIsOpen,
  badge,
  children
}: Readonly<{
  title: string
  isOpen: boolean
  setIsOpen: (isOpen: boolean) => void
  badge: ReactNode
  children: ReactNode
}>) {
  return (
    <div className="mb-4 rounded-lg border border-border bg-card">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-4 py-3 text-left font-medium"
        onClick={() => {
          setIsOpen(!isOpen)
        }}
        aria-expanded={isOpen}
      >
        {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        {title}
        {badge}
      </button>
      {isOpen && <div className="border-t border-border px-4 pb-4">{children}</div>}
    </div>
  )
}

function NoneFound({ text }: Readonly<{ text: string }>) {
  return (
    <div className="flex items-center gap-2 pt-3 text-sm text-muted-foreground">
      <CheckCircle className="h-4 w-4 text-green-500" />
      {text}
    </div>
  )
}

// Nothing found among the plugins read while other files could not be: no all-clear, so no check mark
function NoneAmongRead({ text }: Readonly<{ text: string }>) {
  return (
    <div className="pt-3 text-sm text-muted-foreground">{`${text} among the plugins read`}</div>
  )
}

// How many plugin files the conflict check could not cover, as the scan could not read them
function NotReadNote({ count }: Readonly<{ count: number }>) {
  return (
    <div className="flex items-center gap-2 pt-3 text-sm text-amber-500 light:text-warning-text">
      <AlertTriangle className="h-4 w-4" />
      {notReadText(count)}
    </div>
  )
}

function ConflictList({
  conflicts,
  notRead
}: Readonly<{ conflicts: readonly PluginConflict[]; notRead: number }>) {
  if (notRead === 0 && conflicts.length === 0) return <NoneFound text={NO_CONFLICTS} />
  if (conflicts.length === 0) {
    return (
      <>
        <NoneAmongRead text="No conflicts" />
        <NotReadNote count={notRead} />
      </>
    )
  }
  return (
    <div className="divide-y divide-border">
      {notRead > 0 && <NotReadNote count={notRead} />}
      {keyedByText(conflicts, (conflict) => conflict.method).map(({ key, entry: conflict }) => (
        <div key={key} className="py-3">
          <div className="flex items-center gap-2">
            {conflict.severity === 'warning' ? (
              <AlertTriangle className="h-4 w-4 text-amber-500" />
            ) : (
              <Info className="h-4 w-4 text-blue-500" />
            )}
            <code className="text-sm font-medium">{conflictText(conflict).title}</code>
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-xs',
                conflict.severity === 'warning'
                  ? 'bg-amber-500/20 text-amber-500 light:text-warning-text'
                  : 'bg-blue-500/20 text-primary-text'
              )}
            >
              {conflict.severity}
            </span>
          </div>
          <div className="pl-6 pt-1 text-sm text-muted-foreground">
            {conflictText(conflict).detail}
          </div>
        </div>
      ))}
    </div>
  )
}

function IssueList({
  issues,
  notRead
}: Readonly<{ issues: readonly DependencyIssue[]; notRead: number }>) {
  if (issues.length === 0) {
    return notRead === 0 ? <NoneFound text={NO_ISSUES} /> : <NoneAmongRead text={NO_ISSUES} />
  }
  const keyed = keyedByText(issues, (issue) => `${issue.type}:${issue.pluginName}:${issue.message}`)
  return (
    <div className="divide-y divide-border">
      {keyed.map(({ key, entry: issue }) => (
        <div key={key} className="py-3">
          <div className="flex items-center gap-2">
            {issue.severity === 'error' ? (
              <AlertCircle className="h-4 w-4 text-red-500" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-amber-500" />
            )}
            <span className="text-sm">{issueText(issue).title}</span>
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-xs',
                issue.severity === 'error'
                  ? 'bg-red-500/20 text-destructive-text'
                  : 'bg-amber-500/20 text-amber-500 light:text-warning-text'
              )}
            >
              {issue.severity}
            </span>
          </div>
          {issueText(issue).detail !== '' && (
            <div className="pl-6 pt-1 text-xs text-muted-foreground">{issueText(issue).detail}</div>
          )}
        </div>
      ))}
    </div>
  )
}

// The plugin files the last scan could not read, each with why
function SkippedCard({ skipped }: Readonly<{ skipped: readonly SkippedPluginFile[] }>) {
  const [isOpen, setIsOpen] = useState(true)
  return (
    <AnalysisCard
      title="Plugin Files Not Read"
      isOpen={isOpen}
      setIsOpen={setIsOpen}
      badge={
        <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-xs text-amber-500 light:text-warning-text">
          {skipped.length}
        </span>
      }
    >
      <ul className="space-y-1 pt-3 text-sm">
        {skipped.map((file) => (
          <li key={file.filename} className="text-amber-500 light:text-warning-text">
            {skippedText(file)}
          </li>
        ))}
      </ul>
    </AnalysisCard>
  )
}

// A scan that failed as a whole: nothing was read, so no report is shown
function ScanFailed({ reason }: Readonly<{ reason: string }>) {
  return (
    <div
      role="alert"
      className="mb-4 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-destructive-text"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p>
          {"The project's plugins could not be scanned; no claim about dependencies or conflicts."}
        </p>
        <p className="pt-1 text-xs">{reason}</p>
      </div>
    </div>
  )
}

// The overview and the conflicts and dependencies cards of the last scan, and the files it
// could not read
function AnalysisReport({
  conflictReport,
  dependencyReport,
  skipped,
  isConflictsOpen,
  setIsConflictsOpen,
  isDependenciesOpen,
  setIsDependenciesOpen
}: Readonly<{
  conflictReport: ConflictReport | undefined
  dependencyReport: DependencyReport | undefined
  skipped: readonly SkippedPluginFile[]
  isConflictsOpen: boolean
  setIsConflictsOpen: (isOpen: boolean) => void
  isDependenciesOpen: boolean
  setIsDependenciesOpen: (isOpen: boolean) => void
}>) {
  const conflicts = conflictReport?.conflicts ?? []
  const issues = dependencyReport?.issues ?? []
  const conflictCount = conflicts.length
  const dependencyIssueCount = issues.length

  return (
    <>
      <OverviewCard
        pluginCount={dependencyReport?.pluginNames.length ?? 0}
        totalOverrides={conflictReport?.totalOverrides ?? 0}
        conflictCount={conflictCount}
        dependencyIssueCount={dependencyIssueCount}
      />
      <AnalysisCard
        title="Conflicts"
        isOpen={isConflictsOpen}
        setIsOpen={setIsConflictsOpen}
        badge={
          conflictCount > 0 && (
            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-xs text-amber-500 light:text-warning-text">
              {conflictCount}
            </span>
          )
        }
      >
        <ConflictList conflicts={conflicts} notRead={skipped.length} />
      </AnalysisCard>
      <AnalysisCard
        title="Dependencies"
        isOpen={isDependenciesOpen}
        setIsOpen={setIsDependenciesOpen}
        badge={
          dependencyIssueCount > 0 && (
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-xs',
                dependencyReport?.health === 'errors'
                  ? 'bg-red-500/20 text-destructive-text'
                  : 'bg-amber-500/20 text-amber-500 light:text-warning-text'
              )}
            >
              {dependencyIssueCount}
            </span>
          )
        }
      >
        <IssueList issues={issues} notRead={skipped.length} />
      </AnalysisCard>
      {skipped.length > 0 && <SkippedCard skipped={skipped} />}
    </>
  )
}

// The analysis as a Markdown file, saved where the user chooses
async function exportReport(report: Parameters<typeof formatAnalysisReport>[0]): Promise<void> {
  const filePath = await exportText({
    text: formatAnalysisReport(report),
    defaultPath: 'plugin-analysis.md',
    filters: [{ name: 'Markdown Files', extensions: ['md'] }]
  })
  if (filePath === undefined) return
  useToastStore
    .getState()
    .addToast({ type: 'success', message: `Analysis report exported to ${filePath}` })
}

// The view's title and its actions; without a finished scan there is no report to export
function AnalysisHeader({ projectPath }: Readonly<{ projectPath: string }>) {
  const conflictReport = useProjectStore((s) => s.conflictReport)
  const dependencyReport = useProjectStore((s) => s.dependencyReport)
  const skipped = useProjectStore((s) => s.scanSkipped)
  const isScanning = useProjectStore((s) => s.isScanning)
  const scanDependencies = useProjectStore((s) => s.scanDependencies)

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">Plugin Analysis</h2>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            if (!conflictReport || !dependencyReport) return
            void exportReport({
              conflicts: conflictReport.conflicts,
              dependencies: dependencyReport,
              scanned: dependencyReport.pluginNames.length,
              skipped,
              projectPath
            })
          }}
          disabled={isScanning || !conflictReport || !dependencyReport}
        >
          <Download className="mr-1 h-4 w-4" />
          Export report
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void scanDependencies()
          }}
          disabled={isScanning}
        >
          <RefreshCw className={cn('mr-1 h-4 w-4', isScanning && 'animate-spin')} />
          Rescan
        </Button>
      </div>
    </div>
  )
}

export function AnalysisView() {
  const project = useProjectStore((s) => s.project)
  const conflictReport = useProjectStore((s) => s.conflictReport)
  const dependencyReport = useProjectStore((s) => s.dependencyReport)
  const scanSkipped = useProjectStore((s) => s.scanSkipped)
  const scanFailure = useProjectStore((s) => s.scanFailure)
  const isScanning = useProjectStore((s) => s.isScanning)

  // The cards' open state outlives a rescan and a project change, as the view does
  const [isConflictsOpen, setIsConflictsOpen] = useState(true)
  const [isDependenciesOpen, setIsDependenciesOpen] = useState(true)

  if (!project) return <NoProject />

  const isInitialScan = isScanning && !conflictReport && !dependencyReport

  return (
    <div className="flex-1 overflow-auto p-6" data-testid="analysis-view">
      <AnalysisHeader projectPath={project.path} />

      {/* Loading state during initial scan */}
      {isInitialScan && <ScanSkeleton />}

      {!isInitialScan && scanFailure !== null && <ScanFailed reason={scanFailure} />}

      {!isInitialScan && scanFailure === null && (
        <AnalysisReport
          conflictReport={conflictReport ?? undefined}
          dependencyReport={dependencyReport ?? undefined}
          skipped={scanSkipped}
          isConflictsOpen={isConflictsOpen}
          setIsConflictsOpen={setIsConflictsOpen}
          isDependenciesOpen={isDependenciesOpen}
          setIsDependenciesOpen={setIsDependenciesOpen}
        />
      )}
    </div>
  )
}
