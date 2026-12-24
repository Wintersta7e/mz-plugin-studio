import { useState, useMemo, useEffect } from 'react'
import {
  X,
  Search,
  RefreshCw,
  FileCode,
  AlertCircle,
  AlertTriangle,
  Filter,
  ArrowDownAZ,
  ListOrdered,
  CircleDot
} from 'lucide-react'
import { Button } from '../ui/button'
import { ScrollArea } from '../ui/scroll-area'
import { Input } from '../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { useProjectStore, usePluginStore, useToastStore } from '../../stores'
import { NOTICE_MS } from '../../stores/toast-store'
import type { DependencyIssue } from '../../lib/dependency-analyzer'
import { closeTabAsking } from '../../lib/close-tab'
import { tabOfFile } from '../../lib/raw-mode'
import { cn, userMessage } from '../../lib/utilities'
import log from 'electron-log/renderer'

type PluginBrowserProps = Readonly<{ onClose: () => void }>

const SORT_MODES = ['name', 'order'] as const
type SortMode = (typeof SORT_MODES)[number]
const FILTER_MODES = ['all', 'open', 'dirty', 'errors'] as const
type FilterMode = (typeof FILTER_MODES)[number]

type OpenState = Readonly<{ id: string; isActive: boolean; isDirty: boolean }>

type RowCounts = Readonly<{ total: number; open: number; dirty: number; errors: number }>

interface PluginRow {
  key: string // the file's name for a file row, the tab's id for a tab row
  name: string // filename without .js
  filename: string
  fileOrder: number // index from list() — preserves on-disk order
  openId: string | null // pluginStore id if currently open
  isActive: boolean
  isDirty: boolean
  issues: DependencyIssue[]
  hasError: boolean
  hasWarning: boolean
  issueTitle: string | null
}

const NO_FILES: readonly string[] = []

// The plugin files of a project folder, or why they could not be listed
type Listing = Readonly<
  { path: string; files: readonly string[] } | { path: string; failure: string }
>

// A folder that cannot be listed is never taken for one with no plugins
async function listPluginFiles(projectPath: string): Promise<Listing> {
  try {
    return { path: projectPath, files: await globalThis.api.plugin.list(projectPath) }
  } catch (error) {
    log.error('PluginBrowser: failed to list plugins', error)
    return { path: projectPath, failure: userMessage(error) }
  }
}

/**
The plugin files of the open project. A list is kept with the folder it was read from, so the
list of one project is never shown for the next while that one's list loads. A listing that
failed shows no files, not even the ones an earlier listing found.
*/
function usePluginFiles(projectPath: string | undefined): {
  files: readonly string[]
  failure: string | null
  isLoading: boolean
  refresh: () => Promise<void>
} {
  const [listing, setListing] = useState<Listing | null>(null)
  // The project whose refresh runs: another project's list does not wait for it
  const [refreshingPath, setRefreshingPath] = useState<string | null>(null)
  const scanDependencies = useProjectStore((s) => s.scanDependencies)

  useEffect(() => {
    if (projectPath === undefined) return
    let isCancelled = false
    const load = async (): Promise<void> => {
      const next = await listPluginFiles(projectPath)
      if (!isCancelled) setListing(next)
    }
    void load()
    return () => {
      isCancelled = true
    }
  }, [projectPath])

  const refresh = async (): Promise<void> => {
    if (projectPath === undefined) return
    setRefreshingPath(projectPath)
    try {
      const next = await listPluginFiles(projectPath)
      // By now another project may be open, or none
      if (useProjectStore.getState().project?.path !== projectPath) return
      setListing(next)
      if ('files' in next) await scanDependencies()
    } finally {
      setRefreshingPath((path) => (path === projectPath ? null : path))
    }
  }

  const current = listing !== null && listing.path === projectPath ? listing : null
  return {
    files: current !== null && 'files' in current ? current.files : NO_FILES,
    failure: current !== null && 'failure' in current ? current.failure : null,
    isLoading: projectPath !== undefined && (current === null || refreshingPath === projectPath),
    refresh
  }
}

function buildRow(
  name: string,
  filename: string,
  fileOrder: number,
  openState: OpenState | undefined,
  issues: DependencyIssue[]
): Omit<PluginRow, 'key'> {
  return {
    name,
    filename,
    fileOrder,
    openId: openState?.id ?? null,
    isActive: openState?.isActive ?? false,
    isDirty: openState?.isDirty ?? false,
    issues,
    hasError: issues.some((issue) => issue.severity === 'error'),
    hasWarning: issues.some((issue) => issue.severity === 'warning'),
    issueTitle: issues.length > 0 ? issues.map((issue) => issue.message).join('\n') : null
  }
}

// The dependency issues of the project scan, by plugin name
function useIssuesByPlugin(): Map<string, DependencyIssue[]> {
  const dependencyReport = useProjectStore((s) => s.dependencyReport)
  return useMemo(
    () => Map.groupBy(dependencyReport?.issues ?? [], (issue) => issue.pluginName),
    [dependencyReport]
  )
}

// A plugin with no entry has no unsaved changes
const isDirtyPlugin = (
  dirtyByPluginId: Readonly<Partial<Record<string, boolean>>>,
  id: string
): boolean => dirtyByPluginId[id] === true

// One row per plugin file in list order, showing the tab read from or saved to that file; then
// each open tab no file row shows (new, unsaved, or from another folder), named by its plugin
function usePluginRows(files: readonly string[], projectPath: string | undefined): PluginRow[] {
  const openPlugins = usePluginStore((s) => s.openPlugins)
  const baseByPluginId = usePluginStore((s) => s.baseByPluginId)
  const activePluginId = usePluginStore((s) => s.activePluginId)
  const dirtyByPluginId = usePluginStore((s) => s.dirtyByPluginId)
  const issuesByPlugin = useIssuesByPlugin()
  return useMemo(() => {
    const openState = (id: string): OpenState => ({
      id,
      isActive: activePluginId === id,
      isDirty: isDirtyPlugin(dirtyByPluginId, id)
    })
    const shownIds = new Set<string>()
    const rows = files.map((filename, index) => {
      const name = filename.replace(/\.js$/, '')
      const id =
        projectPath === undefined
          ? null
          : tabOfFile(`${projectPath}/js/plugins/${filename}`, { openPlugins, baseByPluginId })
      if (id !== null) shownIds.add(id)
      const open = id === null ? undefined : openState(id)
      return {
        key: filename,
        ...buildRow(name, filename, index, open, issuesByPlugin.get(name) ?? [])
      }
    })
    for (const p of openPlugins) {
      if (shownIds.has(p.id)) continue
      const name = p.meta.name === '' ? '(unnamed)' : p.meta.name
      rows.push({
        key: `tab:${p.id}`,
        ...buildRow(name, `${p.meta.name}.js`, Number.MAX_SAFE_INTEGER, openState(p.id), [])
      })
    }
    return rows
  }, [
    files,
    projectPath,
    openPlugins,
    baseByPluginId,
    activePluginId,
    dirtyByPluginId,
    issuesByPlugin
  ])
}

function isInFilter(row: PluginRow, filterMode: FilterMode): boolean {
  switch (filterMode) {
    case 'open': {
      return row.openId !== null
    }
    case 'dirty': {
      return row.isDirty
    }
    case 'errors': {
      return row.hasError
    }
    case 'all': {
      return true
    }
  }
}

function filterAndSort(
  rows: PluginRow[],
  search: string,
  filterMode: FilterMode,
  sortMode: SortMode
): PluginRow[] {
  const needle = search.trim().toLowerCase()
  const kept = rows.filter(
    (row) => row.name.toLowerCase().includes(needle) && isInFilter(row, filterMode)
  )
  // Rows are already in file order
  return sortMode === 'name' ? kept.toSorted((a, b) => a.name.localeCompare(b.name)) : kept
}

function countRows(rows: PluginRow[]): RowCounts {
  return {
    total: rows.length,
    open: rows.filter((row) => row.openId !== null).length,
    dirty: rows.filter((row) => row.isDirty).length,
    errors: rows.filter((row) => row.hasError).length
  }
}

// Switches to an open plugin, or opens it from the project folder
async function openRow(row: PluginRow, projectPath: string | undefined): Promise<void> {
  const { openPlugin, setActivePlugin } = usePluginStore.getState()
  if (row.openId !== null) {
    setActivePlugin(row.openId)
    return
  }
  if (projectPath === undefined) return
  try {
    const loaded = await globalThis.api.plugin.load(projectPath, row.filename)
    openPlugin(loaded.plugin, { path: loaded.path, sha256: loaded.sha256 })
  } catch (error) {
    log.error(`PluginBrowser: failed to load ${row.filename}`, error)
    // Main's message names the file and says why it was not opened
    useToastStore.getState().addToast({
      type: 'error',
      message: userMessage(error),
      duration: NOTICE_MS
    })
  }
}

type BrowserHeaderProps = Readonly<{
  counts: RowCounts
  isLoading: boolean
  onRefresh: () => void
  onClose: () => void
}>

function BrowserHeader({ counts, isLoading, onRefresh, onClose }: BrowserHeaderProps) {
  return (
    <header className="flex items-center justify-between border-b border-border px-3 py-2">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">Plugins</h2>
        <span className="text-xs text-muted-foreground">
          {counts.open}/{counts.total}
        </span>
      </div>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 text-muted-foreground hover:text-foreground"
          onClick={onRefresh}
          disabled={isLoading}
          aria-label="Refresh plugin list"
          title="Refresh"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6"
          onClick={onClose}
          aria-label="Close plugin browser"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </header>
  )
}

type BrowserControlsProps = Readonly<{
  counts: RowCounts
  filterMode: FilterMode
  sortMode: SortMode
  onFilterMode: (mode: FilterMode) => void
  onSortMode: (mode: SortMode) => void
}>

function BrowserControls({
  counts,
  filterMode,
  sortMode,
  onFilterMode,
  onSortMode
}: BrowserControlsProps) {
  return (
    <div className="flex items-center gap-2 border-b border-border px-3 py-2">
      <div className="flex items-center gap-1 text-muted-foreground">
        <Filter className="h-3.5 w-3.5" />
      </div>
      <Select
        value={filterMode}
        onValueChange={(value) => {
          const mode = FILTER_MODES.find((m) => m === value)
          if (mode !== undefined) onFilterMode(mode)
        }}
      >
        <SelectTrigger className="h-7 flex-1 text-xs" aria-label="Filter plugins">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All ({counts.total})</SelectItem>
          <SelectItem value="open">Open ({counts.open})</SelectItem>
          <SelectItem value="dirty">Dirty ({counts.dirty})</SelectItem>
          <SelectItem value="errors">Errors ({counts.errors})</SelectItem>
        </SelectContent>
      </Select>
      <Select
        value={sortMode}
        onValueChange={(value) => {
          const mode = SORT_MODES.find((m) => m === value)
          if (mode !== undefined) onSortMode(mode)
        }}
      >
        <SelectTrigger className="h-7 w-24 text-xs" aria-label="Sort plugins">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="order">
            <div className="flex items-center gap-2">
              <ListOrdered className="h-3.5 w-3.5" />
              Order
            </div>
          </SelectItem>
          <SelectItem value="name">
            <div className="flex items-center gap-2">
              <ArrowDownAZ className="h-3.5 w-3.5" />
              A–Z
            </div>
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}

// The status glyphs of a row: errors, else warnings, and unsaved changes
function RowStatus({ row }: Readonly<{ row: PluginRow }>) {
  return (
    <span className="flex items-center gap-1">
      {row.hasError && <AlertCircle className="h-3.5 w-3.5 text-red-500" aria-label="has errors" />}
      {!row.hasError && row.hasWarning && (
        <AlertTriangle
          className="h-3.5 w-3.5 text-amber-500 light:text-warning-text"
          aria-label="has warnings"
        />
      )}
      {row.isDirty && (
        <CircleDot
          className="h-3 w-3 text-orange-500 light:text-warning-text"
          aria-label="unsaved changes"
        />
      )}
    </span>
  )
}

function PluginRowItem({
  row,
  projectPath
}: Readonly<{ row: PluginRow; projectPath: string | undefined }>) {
  const isOpen = row.openId !== null
  return (
    <li
      className={cn(
        'group relative flex items-center text-sm transition-colors',
        'hover:bg-muted/70 has-focus-visible:bg-muted/70',
        row.isActive && 'bg-primary/15 text-foreground',
        !row.isActive && isOpen && 'text-foreground',
        !isOpen && 'text-muted-foreground'
      )}
    >
      <button
        type="button"
        data-testid="plugin-browser-row"
        onClick={() => {
          void openRow(row, projectPath)
        }}
        className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left focus-visible:outline-hidden"
        aria-current={row.isActive ? 'page' : undefined}
        title={row.issueTitle ?? row.filename}
      >
        <FileCode
          className={cn(
            'h-4 w-4 shrink-0',
            row.isActive && 'text-primary',
            !row.isActive && isOpen && 'text-foreground/80',
            !isOpen && 'text-muted-foreground/60'
          )}
        />
        <span className={cn('flex-1 truncate', isOpen && 'font-medium')}>{row.name}</span>
        <RowStatus row={row} />
      </button>

      {/* Close-if-open button: takes its place in the row on hover and on keyboard focus only */}
      {row.openId !== null && <CloseRowButton openId={row.openId} name={row.name} />}
    </li>
  )
}

function CloseRowButton({ openId, name }: Readonly<{ openId: string; name: string }>) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation()
        // A click made with a key counts no clicks
        void closeTabAsking(openId, { isByKeyboard: event.detail === 0 })
      }}
      className="absolute right-0 mr-3 flex h-4 w-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-destructive hover:text-destructive-foreground opacity-0 group-hover:static group-hover:opacity-100 focus-visible:static focus-visible:opacity-100 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={`Close ${name}`}
    >
      <X className="h-3 w-3" />
    </button>
  )
}

type PluginListProps = Readonly<{
  rows: readonly PluginRow[]
  isFiltered: boolean
  projectPath: string | undefined
}>

function PluginList({ rows, isFiltered, projectPath }: PluginListProps) {
  if (rows.length === 0) {
    return (
      <div className="px-4 py-8 text-center text-sm text-muted-foreground">
        {isFiltered ? 'No plugins match the current filter.' : 'No plugins found in js/plugins.'}
      </div>
    )
  }
  return (
    <ul className="py-1">
      {rows.map((row) => (
        <PluginRowItem key={row.key} row={row} projectPath={projectPath} />
      ))}
    </ul>
  )
}

// A plugins folder that could not be listed: why, and no list
function ListingFailed({ reason }: Readonly<{ reason: string }>) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 px-4 py-8 text-sm text-red-500 light:text-destructive-text"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <p>The plugins folder could not be read: {reason}</p>
    </div>
  )
}

export function PluginBrowser({ onClose }: PluginBrowserProps) {
  const project = useProjectStore((s) => s.project)
  const projectPath = project === null || project.path === '' ? undefined : project.path
  const { files, failure, isLoading, refresh } = usePluginFiles(projectPath)
  const allRows = usePluginRows(files, projectPath)
  const [search, setSearch] = useState('')
  const [filterMode, setFilterMode] = useState<FilterMode>('all')
  const [sortMode, setSortMode] = useState<SortMode>('order')
  const shownRows = filterAndSort(allRows, search, filterMode, sortMode)
  const counts = countRows(allRows)

  return (
    <div
      data-testid="plugin-browser-panel"
      className="flex h-full w-72 flex-col border-l border-border bg-background"
    >
      <BrowserHeader
        counts={counts}
        isLoading={isLoading}
        onRefresh={() => {
          void refresh()
        }}
        onClose={onClose}
      />

      <div className="relative border-b border-border px-3 py-2">
        <Search className="absolute left-5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(event) => {
            setSearch(event.target.value)
          }}
          placeholder="Search plugins…"
          className="h-8 pl-7 text-sm"
        />
      </div>

      <BrowserControls
        counts={counts}
        filterMode={filterMode}
        sortMode={sortMode}
        onFilterMode={setFilterMode}
        onSortMode={setSortMode}
      />

      <ScrollArea className="flex-1">
        {failure === null ? (
          <PluginList
            rows={shownRows}
            isFiltered={filterMode !== 'all' || search.trim() !== ''}
            projectPath={projectPath}
          />
        ) : (
          <ListingFailed reason={failure} />
        )}
      </ScrollArea>

      <footer className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
        {counts.total} total
        {counts.dirty > 0 && (
          <span className="ml-2 text-orange-400 light:text-warning-text">
            • {counts.dirty} dirty
          </span>
        )}
        {counts.errors > 0 && (
          <span className="ml-2 text-red-400 light:text-destructive-text">
            • {counts.errors} errors
          </span>
        )}
      </footer>
    </div>
  )
}
