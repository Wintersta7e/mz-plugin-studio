// Dependency analyzer for MZ plugin projects
// Builds dependency graphs and validates load order, missing deps, circular deps

import type { ScannedPluginHeader, SkippedPluginFile } from '../../../shared/ipc-types'

export interface DependencyIssue {
  type: 'missing' | 'not-read' | 'circular' | 'load-order' | 'duplicate'
  severity: 'error' | 'warning'
  pluginName: string
  message: string
  details?: string
}

export interface DependencyReport {
  issues: DependencyIssue[]
  health: 'healthy' | 'warnings' | 'errors'
  loadOrder: string[]
  pluginNames: string[]
}

/**
@internal exported for tests
*/
export interface DependencyGraph {
  plugins: Map<string, ScannedPluginHeader>
  edges: Map<string, string[]> // plugin -> its dependencies (base + orderAfter + reverse orderBefore)
}

/**
Build a directed dependency graph from scanned headers
@internal exported for tests
*/
export function buildDependencyGraph(headers: ScannedPluginHeader[]): DependencyGraph {
  const plugins = new Map<string, ScannedPluginHeader>()
  const edges = new Map<string, string[]>()

  for (const header of headers) {
    plugins.set(header.name, header)
    edges.set(header.name, [...header.base, ...header.orderAfter])
  }

  // @orderBefore creates reverse edges: if A has orderBefore: ['B'],
  // then B must load after A, so B depends on A
  for (const header of headers) {
    for (const target of header.orderBefore) {
      if (!plugins.has(target)) {
        continue
      }

      const targetEdges = edges.get(target) ?? []
      if (targetEdges.includes(header.name)) {
        continue
      }

      targetEdges.push(header.name)
      edges.set(target, targetEdges)
    }
  }

  return { plugins, edges }
}

/**
Validate the dependency graph and return a full report. `skipped` holds the plugin files the scan
could not read: they are in the project, so nothing that needs one is reported as missing it.
*/
export function validateDependencies(
  headers: ScannedPluginHeader[],
  skipped: readonly SkippedPluginFile[] = []
): DependencyReport {
  const graph = buildDependencyGraph(headers)
  const notRead = new Map(
    skipped.map(({ filename }) => [filename.replace(/\.js$/, ''), filename] as const)
  )
  const issues: DependencyIssue[] = [
    ...duplicateIssues(headers),
    ...headers.flatMap((header) => missingIssues(header, graph, notRead)),
    ...detectCycles(graph),
    ...loadOrderIssues(headers, graph)
  ]

  return {
    issues,
    health: healthOf(issues),
    loadOrder: headers.map((h) => h.name),
    pluginNames: headers.map((h) => h.name) // Same as loadOrder; kept for backward compat
  }
}

/**
1. Plugin names that more than one file declares
*/
function duplicateIssues(headers: ScannedPluginHeader[]): DependencyIssue[] {
  const nameCounts = new Map<string, string[]>()
  for (const header of headers) {
    const existing = nameCounts.get(header.name) ?? []
    existing.push(header.filename)
    nameCounts.set(header.name, existing)
  }
  const issues: DependencyIssue[] = []
  for (const [name, filenames] of nameCounts) {
    if (filenames.length > 1) {
      issues.push({
        type: 'duplicate',
        severity: 'warning',
        pluginName: name,
        message: `Duplicate plugin name "${name}" in: ${filenames.join(', ')}`,
        details: filenames.join(', ')
      })
    }
  }
  return issues
}

/**
2. Dependencies of one plugin that are not in the project, or whose file could not be read.
`notRead` gives the file of each plugin the scan left out, by name; names compare exactly, as RPG
Maker MZ compares them when it loads plugins.
*/
function missingIssues(
  header: ScannedPluginHeader,
  graph: DependencyGraph,
  notRead: ReadonlyMap<string, string>
): DependencyIssue[] {
  const issuesOf = (
    dependencies: string[],
    relation: string,
    severity: DependencyIssue['severity']
  ): DependencyIssue[] =>
    dependencies
      .filter((dependency) => !graph.plugins.has(dependency))
      .map((dependency) => {
        const claim = `"${header.name}" ${relation} "${dependency}" but`
        const filename = notRead.get(dependency)
        return filename === undefined
          ? {
              type: 'missing',
              severity,
              pluginName: header.name,
              message: `${claim} it was not found in the project`
            }
          : {
              type: 'not-read',
              severity: 'warning',
              pluginName: header.name,
              message: `${claim} ${filename} could not be read`
            }
      })
  const orderAfter = header.orderAfter.filter((dependency) => !header.base.includes(dependency))
  return [
    // @base = hard dependency (error if missing)
    ...issuesOf(header.base, 'requires', 'error'),
    // @orderAfter, @orderBefore = soft load order hints (warning if missing)
    ...issuesOf(orderAfter, 'should load after', 'warning'),
    ...issuesOf(header.orderBefore, 'should load before', 'warning')
  ]
}

/**
4. Plugins that load before one they depend on (graph edges include reverse @orderBefore)
*/
function loadOrderIssues(
  headers: ScannedPluginHeader[],
  graph: DependencyGraph
): DependencyIssue[] {
  const positionIndex = new Map<string, number>()
  for (const [index, header] of headers.entries()) {
    positionIndex.set(header.name, index)
  }
  const issues: DependencyIssue[] = []
  for (const header of headers) {
    const myPos = positionIndex.get(header.name)
    if (myPos === undefined) continue
    const allDependencies = [...new Set(graph.edges.get(header.name))]
    for (const dependency of allDependencies) {
      const dependencyPos = positionIndex.get(dependency)
      if (dependencyPos !== undefined && dependencyPos > myPos) {
        issues.push({
          type: 'load-order',
          severity: 'warning',
          pluginName: header.name,
          message: `"${header.name}" depends on "${dependency}" but loads before it`,
          details: `${header.name} is at position ${String(myPos + 1)}, ${dependency} is at position ${String(dependencyPos + 1)}`
        })
      }
    }
  }
  return issues
}

function healthOf(issues: DependencyIssue[]): DependencyReport['health'] {
  if (issues.some((issue) => issue.severity === 'error')) return 'errors'
  if (issues.some((issue) => issue.severity === 'warning')) return 'warnings'
  return 'healthy'
}

/**
3. Circular dependencies, found by DFS with three-color marking
*/
function detectCycles(graph: DependencyGraph): DependencyIssue[] {
  const issues: DependencyIssue[] = []
  const WHITE = 0,
    GRAY = 1,
    BLACK = 2
  const color = new Map<string, number>()
  const parent = new Map<string, string>()

  for (const name of graph.plugins.keys()) {
    color.set(name, WHITE)
  }

  function dfs(node: string): void {
    color.set(node, GRAY)
    const dependencies = graph.edges.get(node) ?? []
    for (const dependency of dependencies) {
      if (!graph.plugins.has(dependency)) continue // skip missing (handled elsewhere)
      if (color.get(dependency) === GRAY) {
        // Found cycle - reconstruct path
        const cycle = [dependency, node]
        let next = parent.get(node)
        while (next !== undefined && next !== dependency) {
          cycle.push(next)
          next = parent.get(next)
        }
        cycle.reverse()
        issues.push({
          type: 'circular',
          severity: 'error',
          pluginName: node,
          message: 'Circular dependency detected: ' + cycle.join(' -> '),
          details: cycle.join(' -> ')
        })
      } else if (color.get(dependency) === WHITE) {
        parent.set(dependency, node)
        dfs(dependency)
      }
    }
    color.set(node, BLACK)
  }

  for (const name of graph.plugins.keys()) {
    if (color.get(name) === WHITE) dfs(name)
  }
  return issues
}

export { type ScannedPluginHeader } from '../../../shared/ipc-types'
