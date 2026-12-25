import { useState, useEffect, useRef, type ReactNode } from 'react'
import { useMcpStatusStore, useProjectStore, usePluginStore } from '../../stores'
import { CheckCircle, AlertTriangle, Plug, XCircle } from 'lucide-react'
import { cn } from '../../lib/utilities'
import { MCP_COPY } from '../../lib/mcp-copy'
import type { DependencyIssue, DependencyReport } from '../../lib/dependency-analyzer'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog'
import { ScrollArea } from '../ui/scroll-area'
import type { SkippedPluginFile } from '../../../../shared/ipc-types'

const EM_DASH = '\u{2014}'

// Each issue keyed by its text and how often it came before, so a repeat keeps a key of its own
function keyedIssues(
  issues: readonly DependencyIssue[]
): { key: string; issue: DependencyIssue }[] {
  const seen = new Map<string, number>()
  return issues.map((issue) => {
    const text = `${issue.type}:${issue.pluginName}:${issue.message}`
    const count = seen.get(text) ?? 0
    seen.set(text, count + 1)
    return { key: `${text}#${String(count)}`, issue }
  })
}

function IssueRow({ issue }: Readonly<{ issue: DependencyIssue }>) {
  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded px-2 py-1.5 text-sm',
        issue.severity === 'error'
          ? 'bg-red-500/10 text-red-400 light:text-destructive-text'
          : 'bg-amber-500/10 text-amber-400 light:text-warning-text'
      )}
    >
      {issue.severity === 'error' ? (
        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      ) : (
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      )}
      <span>{issue.message}</span>
    </div>
  )
}

// A dialog listing what a status entry counts, scrolled once it outgrows the window
function StatusListDialog({
  isOpen,
  setIsOpen,
  title,
  description,
  children
}: Readonly<{
  isOpen: boolean
  setIsOpen: (isOpen: boolean) => void
  title: string
  description: ReactNode
  children: ReactNode
}>) {
  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-80">{children}</ScrollArea>
      </DialogContent>
    </Dialog>
  )
}

// How many plugin files the last scan could not read; a click lists each with why
function SkippedStatus({
  skipped,
  isShowingSkipped,
  setIsShowingSkipped
}: Readonly<{
  skipped: readonly SkippedPluginFile[]
  isShowingSkipped: boolean
  setIsShowingSkipped: (isShowing: boolean) => void
}>) {
  const count = skipped.length
  const text = `${String(count)} plugin${count === 1 ? '' : 's'} not read`

  return (
    <>
      <button
        type="button"
        className="flex items-center gap-1 text-amber-400 hover:text-amber-300 light:text-warning-text"
        onClick={() => {
          setIsShowingSkipped(true)
        }}
      >
        <AlertTriangle className="h-3 w-3" />
        {text}
      </button>
      <StatusListDialog
        isOpen={isShowingSkipped}
        setIsOpen={setIsShowingSkipped}
        title="Plugins Not Read"
        description={`${String(count)} plugin file${count === 1 ? '' : 's'} the scan could not read`}
      >
        <ul className="space-y-2 pr-4">
          {skipped.map((file) => (
            <li
              key={file.filename}
              className="rounded bg-amber-500/10 px-2 py-1.5 text-sm text-amber-400 light:text-warning-text"
            >
              {`${file.filename} ${EM_DASH} ${file.reason}`}
            </li>
          ))}
        </ul>
      </StatusListDialog>
    </>
  )
}

// The dependency health of the project's plugins; a click lists the issues, if any
function DependencyStatus({
  report,
  isShowingIssues,
  setIsShowingIssues
}: Readonly<{
  report: DependencyReport
  isShowingIssues: boolean
  setIsShowingIssues: (isShowing: boolean) => void
}>) {
  const count = report.issues.length
  const plural = count > 1 ? 's' : ''
  const isHealthy = report.health === 'healthy'
  const issuesText = `${String(count)} dependency issue${plural}`

  return (
    <>
      <button
        type="button"
        className={cn(
          'flex items-center gap-1',
          isHealthy && 'text-emerald-400 light:text-success-text',
          report.health === 'warnings' &&
            'text-amber-400 hover:text-amber-300 light:text-warning-text',
          report.health === 'errors' &&
            'text-red-400 hover:text-red-300 light:text-destructive-text'
        )}
        onClick={() => {
          if (count > 0) setIsShowingIssues(true)
        }}
      >
        {isHealthy && <CheckCircle className="h-3 w-3" />}
        {report.health === 'warnings' && <AlertTriangle className="h-3 w-3" />}
        {report.health === 'errors' && <XCircle className="h-3 w-3" />}
        {isHealthy ? 'Dependencies OK' : issuesText}
      </button>
      <StatusListDialog
        isOpen={isShowingIssues}
        setIsOpen={setIsShowingIssues}
        title="Dependency Issues"
        description={
          <>
            {count} issue
            {plural} found in project plugins
          </>
        }
      >
        <div className="space-y-2 pr-4">
          {keyedIssues(report.issues).map(({ key, issue }) => (
            <IssueRow key={key} issue={issue} />
          ))}
        </div>
      </StatusListDialog>
    </>
  )
}

// Whether to say "Saved": for a moment after the changes of the plugin shown are saved. Another
// plugin coming into view, saved or not, is no save, and an edit ends the moment early.
function useIsShowingSaved(): boolean {
  const isDirty = usePluginStore((s) => s.isDirty)
  const activePluginId = usePluginStore((s) => s.activePluginId)
  const [isShowingSaved, setIsShowingSaved] = useState(false)
  const previousRef = useRef({ isDirty, activePluginId })

  useEffect(() => {
    const previous = previousRef.current
    previousRef.current = { isDirty, activePluginId }
    if (isDirty || !previous.isDirty || previous.activePluginId !== activePluginId) return
    setIsShowingSaved(true)
    const timer = setTimeout(() => {
      setIsShowingSaved(false)
    }, 1500)
    return () => {
      clearTimeout(timer)
      setIsShowingSaved(false)
    }
  }, [isDirty, activePluginId])

  return isShowingSaved
}

// Says that programs on this computer can reach the plugins, or that they cannot although the server
// is turned on, and leads to where that is changed
function McpStatusButton({ onOpen }: Readonly<{ onOpen: () => void }>) {
  const state = useMcpStatusStore((s) => s.status?.state ?? 'off')
  if (state === 'off') return
  const isListening = state === 'listening'
  return (
    <button
      type="button"
      data-testid="status-mcp"
      className={cn(
        'flex items-center gap-1 hover:underline',
        isListening ? 'text-primary-text' : 'text-amber-400 light:text-warning-text'
      )}
      onClick={onOpen}
    >
      <Plug className="h-3 w-3" />
      {isListening ? MCP_COPY.statusBar : MCP_COPY.statusBarFailed}
    </button>
  )
}

export function StatusBar({ onOpenMcpSettings }: Readonly<{ onOpenMcpSettings: () => void }>) {
  const project = useProjectStore((s) => s.project)
  const isDirty = usePluginStore((s) => s.isDirty)
  const savedPath = usePluginStore((s) => s.savedPath)
  // With no plugin shown the store holds an empty one, which is not one to name
  const pluginName = usePluginStore((s) => (s.activePluginId === null ? '' : s.plugin.meta.name))
  const dependencyReport = useProjectStore((s) => s.dependencyReport)
  const scanSkipped = useProjectStore((s) => s.scanSkipped)

  const [isShowingIssues, setIsShowingIssues] = useState(false)
  const [isShowingSkipped, setIsShowingSkipped] = useState(false)
  const isShowingSaved = useIsShowingSaved()

  return (
    <div className="flex h-6 items-center justify-between border-t border-border bg-card px-3 text-[13px] text-muted-foreground">
      <div className="flex items-center gap-4">
        {project ? (
          <span data-testid="status-project">Project: {project.gameTitle}</span>
        ) : (
          <span>No project loaded</span>
        )}
        {pluginName && (
          <span>
            Plugin: {pluginName}
            {isDirty && (
              <span className="text-destructive light:text-destructive-text"> (modified)</span>
            )}
          </span>
        )}
        {dependencyReport && (
          <DependencyStatus
            report={dependencyReport}
            isShowingIssues={isShowingIssues}
            setIsShowingIssues={setIsShowingIssues}
          />
        )}
        {scanSkipped.length > 0 && (
          <SkippedStatus
            skipped={scanSkipped}
            isShowingSkipped={isShowingSkipped}
            setIsShowingSkipped={setIsShowingSkipped}
          />
        )}
        <McpStatusButton onOpen={onOpenMcpSettings} />
      </div>

      <div className="flex items-center gap-4">
        {isShowingSaved && (
          <span className="text-green-400 light:text-success-text animate-save-flash">Saved</span>
        )}
        {savedPath !== null && savedPath !== '' && (
          <span className="truncate max-w-[300px]">{savedPath}</span>
        )}
        <span data-testid="app-version">MZ Plugin Studio v{__APP_VERSION__}</span>
      </div>
    </div>
  )
}
