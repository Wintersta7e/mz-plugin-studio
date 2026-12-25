import log from 'electron-log/renderer'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { checkArrayOf, checkString, definePersist, type MigrationStep } from './persist'
import type {
  MZProject,
  MZSwitch,
  MZVariable,
  MZActor,
  MZItem,
  MZSkill,
  MZWeapon,
  MZArmor,
  MZEnemy,
  MZState,
  MZAnimation,
  MZTileset,
  MZCommonEvent,
  MZClass,
  MZTroop
} from '../types/mz'
import { validateDependencies, type DependencyReport } from '../lib/dependency-analyzer'
import { detectConflicts, type ConflictReport } from '../lib/conflict-detector'
import mzClasses from '../data/mz-classes.json'
import type { SkippedPluginFile } from '../../../shared/ipc-types'
import { reasonOf } from '../../../shared/unknown-value'

/**
A loaded project's game data: the project's lists, without its path, title and map list
*/
type GameData = Omit<MZProject, 'path' | 'gameTitle' | 'maps'>

interface ProjectState extends GameData {
  project: MZProject | null
  recentProjects: string[]
  isLoading: boolean
  error: string | null
  dependencyReport: DependencyReport | null
  conflictReport: ConflictReport | null
  /**
  The plugin files the last scan could not read, with why; kept in memory only
  */
  scanSkipped: readonly SkippedPluginFile[]
  /**
  Why the last scan failed as a whole, or null; kept in memory only
  */
  scanFailure: string | null
  /**
  True while the open project is scanned; a scan of a project open before does not count
  */
  isScanning: boolean
  /**
  The folders being scanned now, each at most once: the open project's and those open before it
  */
  scanningPaths: readonly string[]

  setProject: (project: MZProject | null) => void
  addRecentProject: (path: string) => void
  setLoading: (isLoading: boolean) => void
  setError: (error: string | null) => void
  setSwitches: (switches: MZSwitch[]) => void
  setVariables: (variables: MZVariable[]) => void
  setActors: (actors: MZActor[]) => void
  setItems: (items: MZItem[]) => void
  setSkills: (skills: MZSkill[]) => void
  setWeapons: (weapons: MZWeapon[]) => void
  setArmors: (armors: MZArmor[]) => void
  setEnemies: (enemies: MZEnemy[]) => void
  setStates: (states: MZState[]) => void
  setAnimations: (animations: MZAnimation[]) => void
  setTilesets: (tilesets: MZTileset[]) => void
  setCommonEvents: (commonEvents: MZCommonEvent[]) => void
  setClasses: (classes: MZClass[]) => void
  setTroops: (troops: MZTroop[]) => void
  /**
  Batch-set all game data in a single store update (avoids 14 re-renders)
  */
  setAllGameData: (data: GameData) => void
  clearProject: () => void
  scanDependencies: () => Promise<void>
  clearDependencyReport: () => void
}

// A project's game data before one is loaded: every list empty, fresh on each call
const noGameData = (): GameData => ({
  switches: [],
  variables: [],
  actors: [],
  items: [],
  skills: [],
  weapons: [],
  armors: [],
  enemies: [],
  states: [],
  animations: [],
  tilesets: [],
  commonEvents: [],
  classes: [],
  troops: []
})

// The findings of no scan
const noFindings = (): Pick<
  ProjectState,
  'dependencyReport' | 'conflictReport' | 'scanSkipped' | 'scanFailure'
> => ({ dependencyReport: null, conflictReport: null, scanSkipped: [], scanFailure: null })

// Reads and checks the plugins of the project at `path`. A failed scan reads nothing, so no
// earlier findings may stand for it.
async function scanFindings(path: string): Promise<ReturnType<typeof noFindings>> {
  try {
    const { headers, skipped } = await globalThis.api.plugin.scanHeaders(path)
    return {
      dependencyReport: validateDependencies(headers, skipped),
      conflictReport: detectConflicts(headers, mzClasses),
      scanSkipped: skipped,
      scanFailure: null
    }
  } catch (error) {
    log.error('Dependency scan failed:', error)
    return { ...noFindings(), scanFailure: reasonOf(error) }
  }
}

const PROJECT_MIGRATIONS: readonly MigrationStep[] = [(state) => state]

const PROJECT_PERSIST = definePersist<ProjectState, Pick<ProjectState, 'recentProjects'>>({
  name: 'mz-plugin-studio-project',
  area: 'Recent projects',
  migrations: PROJECT_MIGRATIONS,
  fields: { recentProjects: checkArrayOf(checkString) },
  labels: { recentProjects: { all: 'recent projects', one: 'recent project' } },
  partialize: (state) => ({ recentProjects: state.recentProjects })
})

export const useProjectStore = create<ProjectState>()(
  persist(
    (set, get) => ({
      project: null,
      recentProjects: [],
      isLoading: false,
      error: null,
      ...noGameData(),
      ...noFindings(),
      isScanning: false,
      scanningPaths: [],

      setProject: (project) =>
        set((state) => ({
          project,
          error: null,
          // Findings belong to the project they were read from
          ...((project === null || project.path !== state.project?.path) && noFindings()),
          isScanning: project !== null && state.scanningPaths.includes(project.path)
        })),
      addRecentProject: (path) =>
        set((state) => ({
          recentProjects: [path, ...state.recentProjects.filter((p) => p !== path)].slice(0, 10)
        })),
      setLoading: (isLoading) => set({ isLoading }),
      setError: (error) => set({ error }),
      setSwitches: (switches) => set({ switches }),
      setVariables: (variables) => set({ variables }),
      setActors: (actors) => set({ actors }),
      setItems: (items) => set({ items }),
      setSkills: (skills) => set({ skills }),
      setWeapons: (weapons) => set({ weapons }),
      setArmors: (armors) => set({ armors }),
      setEnemies: (enemies) => set({ enemies }),
      setStates: (states) => set({ states }),
      setAnimations: (animations) => set({ animations }),
      setTilesets: (tilesets) => set({ tilesets }),
      setCommonEvents: (commonEvents) => set({ commonEvents }),
      setClasses: (classes) => set({ classes }),
      setTroops: (troops) => set({ troops }),
      setAllGameData: (data) => set(data),
      clearProject: () =>
        set({
          project: null,
          ...noGameData(),
          ...noFindings(),
          isScanning: false,
          error: null
        }),
      scanDependencies: async () => {
        const { project, scanningPaths } = get()
        if (!project || scanningPaths.includes(project.path)) return
        const { path } = project

        set({ isScanning: true, scanningPaths: [...scanningPaths, path] })
        const findings = await scanFindings(path)
        set((state) => ({
          scanningPaths: state.scanningPaths.filter((scanning) => scanning !== path),
          // By now another project may be open, or none
          ...(state.project?.path === path && { ...findings, isScanning: false })
        }))
      },
      clearDependencyReport: () => set({ dependencyReport: null, conflictReport: null })
    }),
    PROJECT_PERSIST
  )
)
