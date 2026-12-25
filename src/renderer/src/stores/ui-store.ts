import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  checkBoolean,
  checkFiniteNumber,
  checkRecordOf,
  checkString,
  definePersist,
  type MigrationStep
} from './persist'
import { isRecord } from '../../../shared/unknown-value'

/**
What a requested diff compares the plugin's code with, and the line above it that says so
*/
export interface DiffLeft {
  readonly text: string
  readonly label: string
}

interface UIState {
  sidebarWidth: number
  previewWidth: number
  activeTab: 'meta' | 'parameters' | 'commands' | 'structs' | 'code' | 'preview'
  selectedParameterId: string | null
  selectedCommandId: string | null
  selectedStructId: string | null
  mainView: 'editor' | 'analysis'
  rawModeByPluginId: Record<string, boolean>
  // Imported plugins whose save without raw mode was confirmed this session (not persisted)
  structuralSaveConfirmedByPluginId: Record<string, true>
  // A plugin whose diff the preview opens next (not persisted)
  diffRequestPluginId: string | null
  // What that diff compares with; null for the plugin's saved file (not persisted)
  diffRequestLeft: DiffLeft | null
  // A plugin whose name field takes the focus next (not persisted)
  nameFocusPluginId: string | null
  previewCollapsed: boolean
  // The preview or the button in its place went with the focus, and what comes next takes it
  // (not persisted)
  isPreviewFocusOwed: boolean
  lastTemplateCategory: string

  setSidebarWidth: (width: number) => void
  setPreviewWidth: (width: number) => void
  setActiveTab: (tab: UIState['activeTab']) => void
  setSelectedParameterId: (id: string | null) => void
  setSelectedCommandId: (id: string | null) => void
  setSelectedStructId: (id: string | null) => void
  setMainView: (view: UIState['mainView']) => void
  setLastTemplateCategory: (cat: string) => void
  setPreviewCollapsed: (isCollapsed: boolean) => void
  togglePreview: (isFocusOwed: boolean) => void
  clearPreviewFocus: () => void
  setRawModeForPlugin: (pluginId: string, isEnabled: boolean) => void
  clearRawModeForPlugin: (pluginId: string) => void
  confirmStructuralSave: (pluginId: string) => void
  requestDiff: (pluginId: string, left?: DiffLeft) => void
  clearDiffRequest: () => void
  requestNameFocus: (pluginId: string) => void
  clearNameFocus: () => void
}

type PersistedField =
  | 'sidebarWidth'
  | 'previewWidth'
  | 'previewCollapsed'
  | 'lastTemplateCategory'
  | 'rawModeByPluginId'

/**
The record without `key`; the same record when it has no such key.
*/
function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  return Object.hasOwn(record, key)
    ? Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key))
    : record
}

const UI_MIGRATIONS: readonly MigrationStep[] = [
  (state) => state,
  // Raw mode is on for imported plugins unless the user turns it off; v1.6.0 stored false
  // for plugins it had restored without their file text, so those entries are dropped.
  (state) =>
    isRecord(state['rawModeByPluginId'])
      ? {
          ...state,
          rawModeByPluginId: Object.fromEntries(
            Object.entries(state['rawModeByPluginId']).filter(([, on]) => on !== false)
          )
        }
      : state
]

const UI_PERSIST = definePersist<UIState, Pick<UIState, PersistedField>>({
  name: 'mz-plugin-studio-ui',
  area: 'Layout',
  migrations: UI_MIGRATIONS,
  fields: {
    sidebarWidth: checkFiniteNumber,
    previewWidth: checkFiniteNumber,
    previewCollapsed: checkBoolean,
    lastTemplateCategory: checkString,
    rawModeByPluginId: checkRecordOf(checkBoolean)
  },
  labels: {
    sidebarWidth: 'sidebar width',
    previewWidth: 'preview width',
    previewCollapsed: 'collapsed preview',
    lastTemplateCategory: 'last template category',
    rawModeByPluginId: { all: 'raw mode switches', one: 'raw mode switch of tab' }
  },
  partialize: (state) => ({
    sidebarWidth: state.sidebarWidth,
    previewWidth: state.previewWidth,
    previewCollapsed: state.previewCollapsed,
    lastTemplateCategory: state.lastTemplateCategory,
    rawModeByPluginId: state.rawModeByPluginId
  })
})

// The narrowest and widest the code preview can be made, by drag or keyboard
export const PREVIEW_WIDTH_MIN = 300
export const PREVIEW_WIDTH_MAX = 1200
// The editor keeps this width; where the preview's narrowest does not fit beside it, only the
// editor shows
export const EDITOR_WIDTH_MIN = 320
// The width a fresh install shows, and a double-click on the divider brings back
export const PREVIEW_WIDTH_DEFAULT = 500

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      sidebarWidth: 280,
      previewWidth: PREVIEW_WIDTH_DEFAULT,
      activeTab: 'meta',
      selectedParameterId: null,
      selectedCommandId: null,
      selectedStructId: null,
      mainView: 'editor',
      rawModeByPluginId: {},
      structuralSaveConfirmedByPluginId: {},
      diffRequestPluginId: null,
      diffRequestLeft: null,
      nameFocusPluginId: null,
      previewCollapsed: false,
      isPreviewFocusOwed: false,
      lastTemplateCategory: 'method-alias',

      setSidebarWidth: (sidebarWidth) => set({ sidebarWidth }),
      setPreviewWidth: (previewWidth) =>
        set({
          previewWidth: Math.max(PREVIEW_WIDTH_MIN, Math.min(PREVIEW_WIDTH_MAX, previewWidth))
        }),
      setActiveTab: (activeTab) => set({ activeTab }),
      setSelectedParameterId: (selectedParameterId) => set({ selectedParameterId }),
      setSelectedCommandId: (selectedCommandId) => set({ selectedCommandId }),
      setSelectedStructId: (selectedStructId) => set({ selectedStructId }),
      setMainView: (mainView) => set({ mainView }),
      setLastTemplateCategory: (lastTemplateCategory) => set({ lastTemplateCategory }),
      setPreviewCollapsed: (previewCollapsed) => set({ previewCollapsed }),
      togglePreview: (isPreviewFocusOwed) =>
        set((state) => ({ previewCollapsed: !state.previewCollapsed, isPreviewFocusOwed })),
      clearPreviewFocus: () => set({ isPreviewFocusOwed: false }),
      setRawModeForPlugin: (pluginId, isEnabled) =>
        set((state) => {
          const next: Partial<UIState> = {}
          if (state.rawModeByPluginId[pluginId] !== isEnabled) {
            next.rawModeByPluginId = { ...state.rawModeByPluginId, [pluginId]: isEnabled }
          }
          // Turning raw mode off asks again before the next save regenerates the file
          if (!isEnabled && Object.hasOwn(state.structuralSaveConfirmedByPluginId, pluginId)) {
            next.structuralSaveConfirmedByPluginId = without(
              state.structuralSaveConfirmedByPluginId,
              pluginId
            )
          }
          return next
        }),
      clearRawModeForPlugin: (pluginId) =>
        set((state) => {
          if (
            !Object.hasOwn(state.rawModeByPluginId, pluginId) &&
            !Object.hasOwn(state.structuralSaveConfirmedByPluginId, pluginId)
          ) {
            return {}
          }
          return {
            rawModeByPluginId: without(state.rawModeByPluginId, pluginId),
            structuralSaveConfirmedByPluginId: without(
              state.structuralSaveConfirmedByPluginId,
              pluginId
            )
          }
        }),
      confirmStructuralSave: (pluginId) =>
        set((state) => ({
          structuralSaveConfirmedByPluginId: {
            ...state.structuralSaveConfirmedByPluginId,
            [pluginId]: true
          }
        })),
      // The preview shows the diff, so it opens when collapsed
      requestDiff: (pluginId, left) =>
        set({
          diffRequestPluginId: pluginId,
          diffRequestLeft: left ?? null,
          previewCollapsed: false
        }),
      clearDiffRequest: () => set({ diffRequestPluginId: null, diffRequestLeft: null }),
      requestNameFocus: (nameFocusPluginId) => set({ nameFocusPluginId }),
      clearNameFocus: () => set({ nameFocusPluginId: null })
    }),
    UI_PERSIST
  )
)
