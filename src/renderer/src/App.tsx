import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  type ComponentProps,
  type Dispatch,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type SetStateAction
} from 'react'
import { HostSkeleton } from './components/layout/HostSkeleton'
import { TitleBar } from './components/layout/TitleBar'
import { Sidebar } from './components/layout/Sidebar'
import { StatusBar } from './components/layout/StatusBar'
import { MetaEditor } from './components/plugin/MetaEditor'
import { ParameterBuilder } from './components/plugin/ParameterBuilder'
import { CommandBuilder } from './components/plugin/CommandBuilder'
import { StructBuilder } from './components/plugin/StructBuilder'
import { AnalysisView } from './components/analysis/AnalysisView'
import { ProjectBrowser } from './components/project/ProjectBrowser'
import { PluginBrowser } from './components/plugin/PluginBrowser'
import { QuickCreate } from './components/plugin/QuickCreate'
import { PreviewToggle } from './components/preview/PreviewToggle'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs'
import {
  useProjectStore,
  usePluginStore,
  useUIStore,
  useHistoryStore,
  useMcpStatusStore,
  useSettingsStore,
  useToastStore
} from './stores'
import {
  damagedTexts,
  EXPORT_ORIGINAL,
  formatRestoreReport,
  isCloseHeldByFailedWrite,
  releaseDamagedText,
  releaseDamagedTexts,
  takeRestoreReport
} from './stores/persist'
import { startHistoryRecording } from './stores/history-store'
import { SettingsDialog, type SettingsTab } from './components/settings/SettingsDialog'
import { ShortcutsDialog } from './components/settings/ShortcutsDialog'
import { ToastContainer } from './components/ui/toast'
import { closeTabAsking } from './lib/close-tab'
import { exportText } from './lib/export-text'
import { isPreviewFocused, PREVIEW_PLACE, toggleCodePreview } from './lib/preview-toggle'
import { shortcutToHandle, type CommandId } from './lib/shortcuts'
import { createEmptyPlugin, type PluginDefinition } from './types/plugin'
import type { MZProject } from './types/mz'
import { hasUnsavedTab, saveAllPlugins, savePlugin } from './lib/save-plugin'
import { ViewPresenceContext } from './lib/view-presence'
import { NOTICE_MS } from './stores/toast-store'
import {
  EDITOR_WIDTH_MIN,
  PREVIEW_WIDTH_DEFAULT,
  PREVIEW_WIDTH_MAX,
  PREVIEW_WIDTH_MIN
} from './stores/ui-store'
import { offerReloadFromProject } from './lib/raw-mode'
import { FolderOpen, FilePlus, Sparkles } from 'lucide-react'
import { motion, AnimatePresence, MotionConfig, stagger, useIsPresent } from 'framer-motion'
import { cn, refusalReason, userMessage } from './lib/utilities'
import { stepZoom } from './lib/zoom'
import { PROJECT_OPEN_CANCELLED } from '../../shared/ipc-types'

// The code editor loads with the first view that shows one, not at start
const CodeEditor = lazy(async () => {
  const editorModule = await import('./components/plugin/CodeEditor')
  return { default: editorModule.CodeEditor }
})
const CodePreview = lazy(async () => {
  const previewModule = await import('./components/preview/CodePreview')
  return { default: previewModule.CodePreview }
})

const pluginFade = { duration: 0.12 }
const viewFade = { duration: 0.1 }
const tabTransition = { duration: 0.1, ease: [0.25, 0.46, 0.45, 0.94] as const }
// How far one arrow key moves the divider between the editor and the code preview
const PREVIEW_RESIZE_STEP = 20

type EditorTab = ReturnType<typeof useUIStore.getState>['activeTab']

const EDITOR_TABS: readonly EditorTab[] = [
  'meta',
  'parameters',
  'commands',
  'structs',
  'code',
  'preview'
]

// Applies the theme to the document root and the zoom level to the whole window. The level is set
// at every start, also when it is the plain one, so none the browser engine kept can stay
function useAppearance(): void {
  const theme = useSettingsStore((s) => s.theme)
  useEffect(() => {
    document.documentElement.dataset['theme'] = theme
  }, [theme])

  const zoomFactor = useSettingsStore((s) => s.zoomFactor)
  // Before the first paint, so the window does not show the plain size first
  useLayoutEffect(() => {
    globalThis.api.window.setZoomFactor(zoomFactor)
  }, [zoomFactor])
}

// Shows `message` with a button that saves the data no backup was made of; closing it drops the data
function offerDamagedTexts(message: string): void {
  useToastStore.getState().addToast({
    type: 'warning',
    message,
    duration: 0,
    action: {
      label: EXPORT_ORIGINAL,
      run: () => void exportDamagedTexts(),
      onDismiss: releaseDamagedTexts
    }
  })
}

// Saves each held text to a file of its own, one dialog after another, and offers again what a
// cancelled dialog or a failed write left
async function exportDamagedTexts(): Promise<void> {
  const texts = damagedTexts()
  for (const held of texts) {
    const ofStore = texts.filter(({ name }) => name === held.name)
    const number = ofStore.length > 1 ? `-${String(ofStore.indexOf(held) + 1)}` : ''
    const filePath = await exportText({
      text: held.text,
      defaultPath: `${held.name}-original${number}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (filePath === undefined) continue
    releaseDamagedText(held)
    useToastStore
      .getState()
      .addToast({ type: 'success', message: `${held.area} data exported to ${filePath}` })
  }
  const areas = new Set(damagedTexts().map(({ area }) => area))
  if (areas.size === 0) return
  offerDamagedTexts(
    `Not saved to a file yet: ${[...areas].join(', ')}. The app keeps this data only until you close this message or the app.`
  )
}

// Reports saved state that could not be loaded as stored, once per startup, with the way to the
// copies kept of it or, for what was not copied, to a file
function useRestoreReport(openSettings: (tab: SettingsTab) => void): void {
  useEffect(() => {
    const entries = takeRestoreReport()
    if (entries.length === 0) return
    const message = formatRestoreReport(entries)
    if (damagedTexts().length > 0) {
      offerDamagedTexts(message)
      return
    }
    useToastStore.getState().addToast({
      type: 'warning',
      message,
      duration: 0,
      action: {
        label: 'Open backups',
        run: () => {
          openSettings('data')
        }
      }
    })
  }, [openSettings])
}

interface SettingsWindow {
  dialog: ComponentProps<typeof SettingsDialog>
  statusBar: ComponentProps<typeof StatusBar>
  openSettings: (tab: SettingsTab) => void
}

// Whether the settings are open, and on which tab they open
function useSettingsWindow(): SettingsWindow {
  // The MCP server may be on from the last run, and the status bar says so
  useEffect(() => {
    void useMcpStatusStore.getState().refresh()
  }, [])
  const [isOpen, setIsOpen] = useState(false)
  const [tab, setTab] = useState<SettingsTab>('editor')
  const openSettings = useCallback((next: SettingsTab) => {
    setTab(next)
    setIsOpen(true)
  }, [])
  const onOpenMcpSettings = (): void => {
    openSettings('mcp')
  }
  return {
    dialog: { open: isOpen, initialTab: tab, onOpenChange: setIsOpen },
    statusBar: { onOpenMcpSettings },
    openSettings
  }
}

interface PreviewResize {
  previewWidth: number
  startResize: (event: React.MouseEvent, shownWidth: number) => void
  resizeByKey: (event: React.KeyboardEvent, shownWidth: number) => void
  resetWidth: () => void
}

// The width to keep for the preview once the divider moves it by `delta`. A narrow window shows the
// preview narrower than the user chose: it shrinks from what is shown, and as it has no room to
// grow, asking for more keeps the choice.
function resizedWidth(chosen: number, shown: number, delta: number): number {
  return shown < chosen && delta >= 0 ? chosen : shown + delta
}

// Resizes the code preview by dragging the divider or by the arrow keys, Home and End on it; a
// double-click on it resets the width
function usePreviewResize(): PreviewResize {
  const previewWidth = useUIStore((s) => s.previewWidth)
  const setPreviewWidth = useUIStore((s) => s.setPreviewWidth)
  const [isResizing, setIsResizing] = useState(false)
  const resizeRef = useRef<{ startX: number; chosen: number; shown: number } | null>(null)

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      if (!isResizing || !resizeRef.current) return
      const { startX, chosen, shown } = resizeRef.current
      setPreviewWidth(resizedWidth(chosen, shown, startX - event.clientX))
    }

    const handleMouseUp = () => {
      setIsResizing(false)
      resizeRef.current = null
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }

    if (isResizing) {
      document.addEventListener('mousemove', handleMouseMove)
      document.addEventListener('mouseup', handleMouseUp)
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'
    }

    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isResizing, setPreviewWidth])

  const startResize = (event: React.MouseEvent, shownWidth: number) => {
    event.preventDefault()
    setIsResizing(true)
    resizeRef.current = { startX: event.clientX, chosen: previewWidth, shown: shownWidth }
  }

  // The preview sits right of the divider, so moving the divider left widens it
  const resizeByKey = (event: React.KeyboardEvent, shownWidth: number) => {
    switch (event.key) {
      case 'ArrowLeft': {
        setPreviewWidth(resizedWidth(previewWidth, shownWidth, PREVIEW_RESIZE_STEP))
        break
      }
      case 'ArrowRight': {
        setPreviewWidth(resizedWidth(previewWidth, shownWidth, -PREVIEW_RESIZE_STEP))
        break
      }
      case 'Home': {
        setPreviewWidth(PREVIEW_WIDTH_MAX)
        break
      }
      case 'End': {
        setPreviewWidth(PREVIEW_WIDTH_MIN)
        break
      }
      default: {
        return
      }
    }
    event.preventDefault()
  }

  const resetWidth = () => {
    setPreviewWidth(PREVIEW_WIDTH_DEFAULT)
  }

  return { previewWidth, startResize, resizeByKey, resetWidth }
}

// Says in a toast why the window the user is closing stays open
function notifyKeptOpen(message: string): void {
  useToastStore.getState().addToast({ type: 'warning', message, duration: NOTICE_MS })
}

// Saves every unsaved tab and then closes the window. It stays open, saying why, while a tab is
// still unsaved or the app cannot write its own saved state
async function saveAllAndClose(): Promise<void> {
  await saveAllPlugins({ isClosing: true })
  if (hasUnsavedTab()) return
  if (isCloseHeldByFailedWrite()) {
    notifyKeptOpen(
      'The window stayed open: your plugin files are saved, but the app could not save its open tabs and settings for the next start. Close the window again to close it anyway.'
    )
    return
  }
  globalThis.api.window.close()
}

// Holding back the unload while any tab is unsaved makes main ask before the window closes,
// however it is closed; main tells the page when the answer is to save everything first
function useWindowClosing(isSavingRef: RefObject<boolean>): void {
  useEffect(() => {
    return globalThis.api.window.onSaveAllAndClose(() => {
      if (isSavingRef.current) {
        notifyKeptOpen(
          'A save is still running, so the window stayed open. Close it again when the save has finished.'
        )
        return
      }
      runSave(isSavingRef, saveAllAndClose)
    })
  }, [isSavingRef])

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (hasUnsavedTab()) event.preventDefault()
    }

    addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      removeEventListener('beforeunload', handleBeforeUnload)
    }
  }, [])
}

// Why a folder picked in Open Project opened nothing
const NOT_A_PROJECT =
  'no RPG Maker MZ project in this folder or the two above it — choose the folder that holds data and js.'

// Shows why the folder at `path` could not be opened as a project
function notifyOpenFailure(path: string, detail: string): void {
  useToastStore.getState().addToast({
    type: 'error',
    message: `Could not open "${path}": ${detail}`,
    duration: NOTICE_MS
  })
}

// The game data a loaded project already holds, so none is read again
function gameDataOf(
  projectData: MZProject
): Parameters<ReturnType<typeof useProjectStore.getState>['setAllGameData']>[0] {
  return {
    switches: projectData.switches,
    variables: projectData.variables,
    actors: projectData.actors,
    items: projectData.items,
    skills: projectData.skills,
    weapons: projectData.weapons,
    armors: projectData.armors,
    enemies: projectData.enemies,
    states: projectData.states,
    animations: projectData.animations,
    tilesets: projectData.tilesets,
    commonEvents: projectData.commonEvents,
    classes: projectData.classes,
    troops: projectData.troops
  }
}

interface ProjectOpening {
  openProject: () => Promise<void>
  openRecentProject: (path: string) => Promise<void>
}

// Opens a project folder, chosen in the dialog or from the recent list
function useProjectOpening(): ProjectOpening {
  const setProject = useProjectStore((s) => s.setProject)
  const addRecentProject = useProjectStore((s) => s.addRecentProject)
  const setLoading = useProjectStore((s) => s.setLoading)
  const setError = useProjectStore((s) => s.setError)
  const setAllGameData = useProjectStore((s) => s.setAllGameData)
  const scanDependencies = useProjectStore((s) => s.scanDependencies)
  const recentProjects = useProjectStore((s) => s.recentProjects)
  // Guard: prevent concurrent loadProject calls (BUG-10)
  const isLoadingRef = useRef(false)

  const loadProject = useCallback(
    async (path: string) => {
      if (isLoadingRef.current) return
      isLoadingRef.current = true
      setLoading(true)
      setError(null)

      try {
        const validation = await globalThis.api.project.validate(path)
        if (!validation.valid) {
          const reason =
            validation.error === undefined || validation.error === ''
              ? 'Invalid project'
              : validation.error
          setError(reason)
          notifyOpenFailure(path, `not an RPG Maker MZ project (${reason}).`)
          setLoading(false)
          return
        }

        const projectData = await globalThis.api.project.load(path)
        setProject(projectData)
        // The folder main loaded, so every way of opening a project keeps one recent entry
        addRecentProject(projectData.path)

        // Use data already loaded by parseProject — avoids 14 redundant IPC file reads
        setAllGameData(gameDataOf(projectData))

        // Scan after all game data is loaded (not via setTimeout in setProject)
        await scanDependencies()
        await offerReloadFromProject(projectData.path)
      } catch (error) {
        const refused = refusalReason(error)
        // The user chose Cancel in main's confirm: nothing went wrong
        if (refused === PROJECT_OPEN_CANCELLED) return
        setError(String(error))
        const detail = refused === null ? userMessage(error) : `${refused}.`
        notifyOpenFailure(path, detail)
      } finally {
        setLoading(false)
        isLoadingRef.current = false
      }
    },
    [setLoading, setError, setProject, addRecentProject, setAllGameData, scanDependencies]
  )

  const openProject = useCallback(async () => {
    // Opens beside the most recent project, so its siblings show
    const recent = recentProjects.at(0)
    const found = await globalThis.api.dialog.openFolder(
      recent === undefined ? {} : { defaultPath: recent }
    )
    if (found === null) return
    if (found.kind === 'not-project') {
      notifyOpenFailure(found.picked, NOT_A_PROJECT)
      return
    }
    await loadProject(found.root)
  }, [loadProject, recentProjects])

  const openRecentProject = useCallback(
    async (path: string) => {
      await loadProject(path)
    },
    [loadProject]
  )

  return { openProject, openRecentProject }
}

// Puts a plugin from the history in the editor. History strips rawSource to save memory, so
// the current plugin's is kept.
function restoreFromHistory(snapshot: Omit<PluginDefinition, 'rawSource'> | null): void {
  if (snapshot === null) return
  const restored = { ...snapshot }
  const currentRawSource = currentPlugin().rawSource
  usePluginStore
    .getState()
    .setPlugin(
      currentRawSource === undefined ? restored : { ...restored, rawSource: currentRawSource },
      true
    )
}

// The plugin shown in the editor; an empty one while none is
function currentPlugin(): PluginDefinition {
  return usePluginStore.getState().plugin
}

function hasShownPlugin(): boolean {
  return usePluginStore.getState().activePluginId !== null
}

// Runs one save at a time: a save asked for while one runs is dropped
function runSave(isSavingRef: RefObject<boolean>, save: () => Promise<void>): void {
  if (isSavingRef.current) return
  isSavingRef.current = true
  void save().finally(() => {
    isSavingRef.current = false
  })
}

interface ShortcutHandlers {
  isSavingRef: RefObject<boolean>
  openProject: () => Promise<void>
  setPluginBrowserOpen: Dispatch<SetStateAction<boolean>>
  openSettings: (tab: SettingsTab) => void
  setShortcutsOpen: Dispatch<SetStateAction<boolean>>
  setQuickCreateOpen: Dispatch<SetStateAction<boolean>>
}

type CommandActions = Readonly<Record<CommandId, () => void>>

type FileCommand =
  'save' | 'save-all' | 'new-plugin' | 'new-from-template' | 'open-project' | 'close-plugin'

function fileActions({
  isSavingRef,
  openProject,
  setQuickCreateOpen
}: ShortcutHandlers): Pick<CommandActions, FileCommand> {
  return {
    save: () => {
      if (!hasShownPlugin()) return
      runSave(isSavingRef, async () => {
        await savePlugin(currentPlugin().id, 'save')
      })
    },
    'save-all': () => {
      runSave(isSavingRef, saveAllPlugins)
    },
    'new-plugin': () => {
      const newPlugin = createEmptyPlugin(useSettingsStore.getState().defaultAuthor)
      usePluginStore.getState().openPlugin(newPlugin)
    },
    'new-from-template': () => {
      setQuickCreateOpen(true)
    },
    'open-project': () => {
      void openProject()
    },
    'close-plugin': () => {
      const { activePluginId } = usePluginStore.getState()
      if (activePluginId !== null) void closeTabAsking(activePluginId, { isByKeyboard: true })
    }
  }
}

// Shows one of the editor's tabs
function showTab(tab: EditorTab): () => void {
  return () => {
    useUIStore.getState().setActiveTab(tab)
  }
}

// Shows the whole window one size larger (1) or smaller (-1)
function zoomBy(direction: 1 | -1): () => void {
  return () => {
    const { zoomFactor, setZoomFactor } = useSettingsStore.getState()
    setZoomFactor(stepZoom(zoomFactor, direction))
  }
}

// What each command does
function shortcutActions(handlers: ShortcutHandlers): CommandActions {
  return {
    ...fileActions(handlers),
    undo: () => {
      restoreFromHistory(useHistoryStore.getState().undo(currentPlugin()))
    },
    redo: () => {
      restoreFromHistory(useHistoryStore.getState().redo(currentPlugin()))
    },
    'regenerate-preview': () => {
      if (hasShownPlugin()) usePluginStore.getState().setPlugin({ ...currentPlugin() })
    },
    'open-settings': () => {
      handlers.openSettings('editor')
    },
    'toggle-preview': toggleCodePreview,
    'toggle-plugin-browser': () => {
      handlers.setPluginBrowserOpen((isOpen) => !isOpen)
    },
    'zoom-in': zoomBy(1),
    'zoom-out': zoomBy(-1),
    'zoom-reset': () => {
      useSettingsStore.getState().setZoomFactor(1)
    },
    'tab-meta': showTab('meta'),
    'tab-parameters': showTab('parameters'),
    'tab-commands': showTab('commands'),
    'tab-structs': showTab('structs'),
    'tab-code': showTab('code'),
    'show-shortcuts': () => {
      handlers.setShortcutsOpen(true)
    },
    'open-menu': focusMenuRow
  }
}

// Whether a dialog of the app is open; every one is a Radix dialog, which marks itself so
function isDialogOpen(): boolean {
  return document.querySelector('[role="dialog"][data-state="open"]') !== null
}

// Puts the focus on the first menu of the menu row. An open menu, list or dialog keeps it: the
// arrow keys work there, and a dialog would take the focus straight back.
function focusMenuRow(): void {
  const popup = document.querySelector(
    ':is([role="dialog"], [role="menu"], [role="listbox"])[data-state="open"]'
  )
  if (popup !== null) return
  document.querySelector<HTMLElement>('[role="menubar"] [role="menuitem"]')?.focus()
}

// The commands and their keys: listens for the keys, and gives what runs a command by its id
function useCommands(handlers: ShortcutHandlers): (id: CommandId) => void {
  const {
    isSavingRef,
    openProject,
    setPluginBrowserOpen,
    openSettings,
    setShortcutsOpen,
    setQuickCreateOpen
  } = handlers
  const runCommand = useCallback(
    (id: CommandId) => {
      const actions = shortcutActions({
        isSavingRef,
        openProject,
        setPluginBrowserOpen,
        openSettings,
        setShortcutsOpen,
        setQuickCreateOpen
      })
      actions[id]()
    },
    [
      isSavingRef,
      openProject,
      setPluginBrowserOpen,
      openSettings,
      setShortcutsOpen,
      setQuickCreateOpen
    ]
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      const shortcut = shortcutToHandle(event)
      if (!shortcut) return

      event.preventDefault()
      // A key held down closes one plugin, not one after another, and none behind an open dialog
      if (shortcut.id === 'close-plugin' && (event.repeat || isDialogOpen())) return
      runCommand(shortcut.id)
    }

    addEventListener('keydown', handleKeyDown)
    return () => {
      removeEventListener('keydown', handleKeyDown)
    }
  }, [runCommand])

  return runCommand
}

function App(): ReactElement {
  const project = useProjectStore((s) => s.project)

  useAppearance()
  const settings = useSettingsWindow()
  useRestoreReport(settings.openSettings)

  // Guard: prevent concurrent save operations (BUG-03)
  const isSavingRef = useRef(false)

  const [projectBrowserOpen, setProjectBrowserOpen] = useState(false)
  const [pluginBrowserOpen, setPluginBrowserOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [quickCreateOpen, setQuickCreateOpen] = useState(false)
  const resize = usePreviewResize()

  useEffect(() => startHistoryRecording(usePluginStore), [])
  useWindowClosing(isSavingRef)
  const { openProject, openRecentProject } = useProjectOpening()
  const runCommand = useCommands({
    isSavingRef,
    openProject,
    setPluginBrowserOpen,
    openSettings: settings.openSettings,
    setShortcutsOpen,
    setQuickCreateOpen
  })
  return (
    <MotionConfig reducedMotion="user">
      <div className="animated-bg flex h-screen flex-col">
        <TitleBar onCommand={runCommand} />

        <div className="flex flex-1 overflow-hidden">
          <Sidebar
            onOpenProject={() => {
              void openProject()
            }}
            onToggleProjectBrowser={() => {
              setProjectBrowserOpen(!projectBrowserOpen)
            }}
            projectBrowserOpen={projectBrowserOpen}
            onTogglePluginBrowser={() => {
              setPluginBrowserOpen(!pluginBrowserOpen)
            }}
            pluginBrowserOpen={pluginBrowserOpen}
            onOpenSettings={() => {
              settings.openSettings('editor')
            }}
            onOpenShortcuts={() => {
              setShortcutsOpen(true)
            }}
          />

          {pluginBrowserOpen && project && (
            <PluginBrowser
              onClose={() => {
                setPluginBrowserOpen(false)
              }}
            />
          )}

          <MainArea>
            <MainContent
              onCommand={runCommand}
              onOpenRecentProject={(path) => {
                void openRecentProject(path)
              }}
              resize={resize}
            />
          </MainArea>

          {/* Project Data Browser */}
          {projectBrowserOpen && project && (
            <ProjectBrowser
              onClose={() => {
                setProjectBrowserOpen(false)
              }}
            />
          )}
        </div>

        <StatusBar {...settings.statusBar} />
        <SettingsDialog {...settings.dialog} />
        <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
        <QuickCreate open={quickCreateOpen} onOpenChange={setQuickCreateOpen} />
        <ToastContainer />
      </div>
    </MotionConfig>
  )
}

// The main view; it takes the focus when the last plugin closes from the keyboard
function MainArea({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <main
      tabIndex={-1}
      className="flex flex-1 flex-col overflow-hidden outline-ring focus-visible:outline-2 focus-visible:-outline-offset-2"
    >
      {children}
    </main>
  )
}

interface MainContentProps {
  readonly onCommand: (id: CommandId) => void
  readonly onOpenRecentProject: (path: string) => void
  readonly resize: PreviewResize
}

// The welcome screen with nothing shown, a hint with a project but no plugin, else the editor
function MainContent({ onCommand, onOpenRecentProject, resize }: MainContentProps): ReactElement {
  const project = useProjectStore((s) => s.project)
  const recentProjects = useProjectStore((s) => s.recentProjects)
  // A tab opened in the background is not shown until the user chooses it
  const isNoneShown = usePluginStore((s) => s.activePluginId === null)

  if (!project && isNoneShown) {
    return (
      <WelcomeScreen
        onCommand={onCommand}
        recentProjects={recentProjects}
        onOpenRecentProject={onOpenRecentProject}
      />
    )
  }
  if (isNoneShown) return <NoPluginScreen />
  return <PluginWorkspace resize={resize} />
}

// Puts the focus on the chosen editor tab in `view`, or on its first button where it shows no tabs
function focusChosenTab(view: Element): void {
  const target =
    view.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ??
    view.querySelector('button')
  // With its ring even after a mouse click: the app moved the focus, so it shows where to
  target?.focus({ focusVisible: true })
}

// Moves the focus between plugin views. A view that starts to fade out lets go of the focus it
// holds, as nothing in it takes input any more; `isFocusOwedRef` keeps that for the view shown
// next, which puts the focus on its chosen editor tab, or on its first button when it shows the
// analysis. Focus that is outside the view, or was moved elsewhere during the fade, stays there.
function useFocusHandover(isFocusOwedRef: RefObject<boolean>): {
  viewRef: RefObject<HTMLDivElement | null>
  isPresent: boolean
} {
  const viewRef = useRef<HTMLDivElement>(null)
  const isPresent = useIsPresent()

  useLayoutEffect(() => {
    const view = viewRef.current
    if (view === null) return
    const focused = document.activeElement
    if (!isPresent) {
      if (focused instanceof HTMLElement && view.contains(focused)) {
        isFocusOwedRef.current = true
        focused.blur()
      }
      return
    }
    if (!isFocusOwedRef.current) return
    isFocusOwedRef.current = false
    if (focused !== document.body) return
    focusChosenTab(view)
  }, [isPresent, isFocusOwedRef])

  return { viewRef, isPresent }
}

// The view of one plugin, fading in and out as tabs change. While it fades out it already shows
// the next plugin's data, so it takes no input.
function PluginView({
  isFocusOwedRef,
  children
}: {
  readonly isFocusOwedRef: RefObject<boolean>
  readonly children: ReactNode
}): ReactElement {
  const { viewRef, isPresent } = useFocusHandover(isFocusOwedRef)

  return (
    <motion.div
      ref={viewRef}
      inert={!isPresent}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={pluginFade}
      className="flex flex-1 flex-col overflow-hidden"
      data-testid="plugin-view"
    >
      <ViewPresenceContext value={isPresent}>{children}</ViewPresenceContext>
    </motion.div>
  )
}

// The open plugin: the editor and code preview, or the analysis view
function PluginWorkspace({ resize }: { readonly resize: PreviewResize }): ReactElement {
  const project = useProjectStore((s) => s.project)
  const activePluginId = usePluginStore((s) => s.activePluginId)
  const mainView = useUIStore((s) => s.mainView)
  const isPreviewCollapsed = useUIStore((s) => s.previewCollapsed)
  const isFocusOwedRef = useRef(false)

  return (
    <AnimatePresence mode="wait">
      <PluginView key={activePluginId ?? 'none'} isFocusOwedRef={isFocusOwedRef}>
        {/* View switch tabs — only when project is loaded */}
        {project && <ViewSwitch />}

        <AnimatePresence mode="popLayout">
          {mainView === 'analysis' && project ? (
            <motion.div
              key="analysis"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={viewFade}
              className="flex-1 overflow-hidden"
            >
              <AnalysisView />
            </motion.div>
          ) : (
            <motion.div
              key="editor"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={viewFade}
              className="@container flex flex-1 overflow-hidden"
            >
              <EditorTabs />
              {isPreviewCollapsed ? <CollapsedPreview /> : <PreviewPanel resize={resize} />}
            </motion.div>
          )}
        </AnimatePresence>
      </PluginView>
    </AnimatePresence>
  )
}

// Switches between the editor and the analysis view
function ViewSwitch(): ReactElement {
  const mainView = useUIStore((s) => s.mainView)
  const setMainView = useUIStore((s) => s.setMainView)

  return (
    <div className="flex border-b border-border px-4 pt-2">
      <button
        type="button"
        className={cn(
          'px-3 py-1.5 text-sm font-medium transition-colors',
          mainView === 'editor'
            ? 'border-b-2 border-primary text-primary'
            : 'text-muted-foreground hover:text-foreground'
        )}
        onClick={() => {
          setMainView('editor')
        }}
      >
        Editor
      </button>
      <button
        type="button"
        className={cn(
          'px-3 py-1.5 text-sm font-medium transition-colors',
          mainView === 'analysis'
            ? 'border-b-2 border-primary text-primary'
            : 'text-muted-foreground hover:text-foreground'
        )}
        onClick={() => {
          setMainView('analysis')
        }}
        data-testid="main-view-analysis"
      >
        Analysis
      </button>
    </div>
  )
}

// Editor panels
function EditorTabs(): ReactElement {
  const activeTab = useUIStore((s) => s.activeTab)
  const setActiveTab = useUIStore((s) => s.setActiveTab)

  return (
    <div
      className="flex-1 overflow-hidden border-r border-border transition-shadow duration-300 focus-within:shadow-[inset_0_0_20px_hsl(var(--primary)/0.04)]"
      style={{ minWidth: `min(100%, ${String(EDITOR_WIDTH_MIN)}px)` }}
    >
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          const chosen = EDITOR_TABS.find((tab) => tab === value)
          if (chosen !== undefined) setActiveTab(chosen)
        }}
        className="flex h-full flex-col"
      >
        {/* Scrolls where the editor is narrower than the tabs, its scrollbar below them */}
        <TabsList className="mx-4 mt-4 h-auto min-h-10 w-fit max-w-[calc(100%-2rem)] shrink-0 justify-start overflow-x-auto">
          <TabsTrigger value="meta" data-testid="editor-tab-meta">
            Metadata
          </TabsTrigger>
          <TabsTrigger value="parameters" data-testid="editor-tab-parameters">
            Parameters
          </TabsTrigger>
          <TabsTrigger value="commands" data-testid="editor-tab-commands">
            Commands
          </TabsTrigger>
          <TabsTrigger value="structs">Structs</TabsTrigger>
          <TabsTrigger value="code" data-testid="editor-tab-code">
            Code
          </TabsTrigger>
        </TabsList>

        <AnimatePresence mode="popLayout">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, x: 8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -8 }}
            transition={tabTransition}
            className="flex-1 overflow-hidden"
          >
            <TabsContent value={activeTab} forceMount className="mt-0 h-full">
              {activeTab === 'meta' && <MetaEditor />}
              {activeTab === 'parameters' && <ParameterBuilder />}
              {activeTab === 'commands' && <CommandBuilder />}
              {activeTab === 'structs' && <StructBuilder />}
              {activeTab === 'code' && (
                <Suspense fallback={<HostSkeleton />}>
                  <CodeEditor />
                </Suspense>
              )}
            </TabsContent>
          </motion.div>
        </AnimatePresence>
      </Tabs>
    </div>
  )
}

const DIVIDER_WIDTH = 6
// Hides the divider and the preview, or the button that shows them, where the editor's least width,
// the divider and the preview's least width do not fit side by side; the stylesheet needs their sum
// written out
const HIDDEN_WITHOUT_ROOM = '@max-[626px]:hidden'

// How wide the preview can be beside the editor, for what the divider says and does; the layout
// itself is the stylesheet's. `placeRef` is the divider, or what stands in the preview's place: when
// it goes for want of room, the focus held there goes to the chosen editor tab.
function usePreviewRoom(placeRef: RefObject<HTMLDivElement | null>): number {
  const [room, setRoom] = useState(PREVIEW_WIDTH_MAX)

  useEffect(() => {
    const row = placeRef.current?.parentElement
    if (!row) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return
      const next = Math.floor(entry.contentRect.width) - EDITOR_WIDTH_MIN - DIVIDER_WIDTH
      setRoom(Math.max(PREVIEW_WIDTH_MIN, next))
      if (next < PREVIEW_WIDTH_MIN && isPreviewFocused()) focusChosenTab(row)
    })
    observer.observe(row)
    return () => {
      observer.disconnect()
    }
  }, [placeRef])

  return room
}

// What a hidden preview leaves in its place: the button that shows it again
function CollapsedPreview(): ReactElement {
  const placeRef = useRef<HTMLDivElement>(null)
  usePreviewRoom(placeRef)

  return (
    <div
      {...PREVIEW_PLACE}
      ref={placeRef}
      data-testid="collapsed-preview"
      className={cn('shrink-0 px-2 py-4', HIDDEN_WITHOUT_ROOM)}
    >
      <PreviewToggle />
    </div>
  )
}

// The resize handle and the code preview
function PreviewPanel({ resize }: { readonly resize: PreviewResize }): ReactElement {
  const { previewWidth, startResize, resizeByKey, resetWidth } = resize
  const dividerRef = useRef<HTMLDivElement>(null)
  const shownWidth = Math.min(previewWidth, usePreviewRoom(dividerRef))

  return (
    <>
      {/* Resize handle: its value is how far the divider sits right of its
          leftmost position, so the arrow keys move it the way they point */}
      <div
        {...PREVIEW_PLACE}
        ref={dividerRef}
        role="slider"
        tabIndex={0}
        aria-label="Divider between editor and code preview"
        aria-orientation="horizontal"
        aria-valuenow={PREVIEW_WIDTH_MAX - shownWidth}
        aria-valuemin={0}
        aria-valuemax={PREVIEW_WIDTH_MAX - PREVIEW_WIDTH_MIN}
        aria-valuetext={`Code preview ${String(shownWidth)} pixels wide`}
        className={cn(
          'shrink-0 cursor-col-resize bg-border hover:bg-primary/50 focus-visible:bg-primary focus-visible:outline-none active:bg-primary',
          HIDDEN_WITHOUT_ROOM
        )}
        style={{ width: DIVIDER_WIDTH }}
        onMouseDown={(event) => {
          startResize(event, shownWidth)
        }}
        onKeyDown={(event) => {
          resizeByKey(event, shownWidth)
        }}
        onDoubleClick={resetWidth}
      />

      {/* Code preview: gives up its chosen width before the editor falls under its least one */}
      <div
        {...PREVIEW_PLACE}
        className={cn(
          'overflow-hidden transition-shadow duration-300 focus-within:shadow-[inset_0_0_20px_hsl(var(--primary)/0.04)]',
          HIDDEN_WITHOUT_ROOM
        )}
        style={{ width: previewWidth, minWidth: PREVIEW_WIDTH_MIN }}
      >
        <Suspense fallback={<HostSkeleton />}>
          <CodePreview />
        </Suspense>
      </div>
    </>
  )
}

interface WelcomeScreenProps {
  readonly onCommand: (id: CommandId) => void
  readonly recentProjects: string[]
  readonly onOpenRecentProject: (path: string) => void
}

const staggerChild = {
  hidden: { opacity: 0, y: 16 },
  visible: { opacity: 1, y: 0 }
}
const staggerSpring = { type: 'spring' as const, stiffness: 300, damping: 25 }

function WelcomeScreen({
  onCommand,
  recentProjects,
  onOpenRecentProject
}: WelcomeScreenProps): ReactElement {
  return (
    <div className="flex flex-1 items-center justify-center">
      <motion.div
        className="flex max-w-lg flex-col items-center gap-6 text-center"
        initial="hidden"
        animate="visible"
        variants={{
          hidden: {},
          visible: { transition: { delayChildren: stagger(0.08) } }
        }}
      >
        {/* MZ logo */}
        <motion.div
          variants={staggerChild}
          transition={staggerSpring}
          className="flex justify-center"
        >
          <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-primary/20">
            <span className="text-4xl font-bold text-primary">MZ</span>
          </div>
        </motion.div>

        {/* Title */}
        <motion.h1
          variants={staggerChild}
          transition={staggerSpring}
          className="text-2xl font-bold"
        >
          MZ Plugin Studio
        </motion.h1>

        {/* Description */}
        <motion.p
          variants={staggerChild}
          transition={staggerSpring}
          className="text-muted-foreground"
        >
          Create RPG Maker MZ plugins without writing code
        </motion.p>

        <WelcomeActions onCommand={onCommand} />

        {recentProjects.length > 0 && (
          <RecentProjects
            recentProjects={recentProjects}
            onOpenRecentProject={onOpenRecentProject}
          />
        )}
      </motion.div>
    </div>
  )
}

const WELCOME_CARDS = [
  {
    id: 'open-project',
    icon: FolderOpen,
    title: 'Open Project',
    text: 'Load an existing MZ project'
  },
  { id: 'new-plugin', icon: FilePlus, title: 'New Plugin', text: 'Start with a blank plugin' },
  {
    id: 'new-from-template',
    icon: Sparkles,
    title: 'New from template',
    text: 'Start a plugin from a ready-made feature'
  }
] as const

// Action cards
function WelcomeActions({ onCommand }: Pick<WelcomeScreenProps, 'onCommand'>): ReactElement {
  return (
    <motion.div
      variants={staggerChild}
      transition={staggerSpring}
      className="grid w-full grid-cols-3 gap-3"
    >
      {WELCOME_CARDS.map(({ id, icon: Icon, title, text }) => (
        <button
          key={id}
          type="button"
          data-testid={`welcome-${id}`}
          onClick={() => {
            onCommand(id)
          }}
          className="flex flex-col items-center gap-2 rounded-lg border border-border bg-card p-4 text-sm transition-colors hover:bg-accent"
        >
          <Icon className="h-6 w-6 text-primary" />
          <span className="font-medium">{title}</span>
          <span className="text-xs text-muted-foreground">{text}</span>
        </button>
      ))}
    </motion.div>
  )
}

// Recent projects
function RecentProjects({
  recentProjects,
  onOpenRecentProject
}: Pick<WelcomeScreenProps, 'recentProjects' | 'onOpenRecentProject'>): ReactElement {
  return (
    <motion.div variants={staggerChild} transition={staggerSpring} className="mt-2 w-full">
      <h3 className="mb-3 text-sm font-medium text-muted-foreground">Recent Projects</h3>
      <div className="space-y-2">
        {recentProjects.slice(0, 5).map((path) => (
          <button
            type="button"
            key={path}
            onClick={() => {
              onOpenRecentProject(path)
            }}
            data-testid="recent-project"
            className="w-full truncate rounded-md border border-border bg-card px-4 py-2 text-left text-sm hover:bg-accent"
          >
            {path.split(/[/\\]/).pop()}
            <span className="block truncate text-xs text-muted-foreground">{path}</span>
          </button>
        ))}
      </div>
    </motion.div>
  )
}

function NoPluginScreen(): ReactElement {
  const isAnyOpen = usePluginStore((s) => s.openPlugins.length > 0)
  return (
    <div className="flex flex-1 items-center justify-center">
      <div className="text-center text-muted-foreground">
        <p className="mb-2">{isAnyOpen ? 'No plugin shown' : 'No plugin open'}</p>
        <p className="text-sm">
          {isAnyOpen
            ? 'Choose an open plugin in the sidebar'
            : 'Create a new plugin or load one from the sidebar'}
        </p>
      </div>
    </div>
  )
}

export default App
