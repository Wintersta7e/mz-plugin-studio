// Puts every store back to the state it was created with and empties persisted storage, so each
// test starts from a fresh app.
import type { StoreApi } from 'zustand'
import {
  useHistoryStore,
  useMcpStatusStore,
  usePluginStore,
  useProjectStore,
  useSettingsStore,
  useTemplateStore,
  useToastStore,
  useUIStore
} from '../../../src/renderer/src/stores'
import { flushPersistedState } from '../../../src/renderer/src/stores/persist'

function resetterOf<T>(store: StoreApi<T>): () => void {
  const initial = store.getInitialState()
  return () => {
    store.setState(initial, true)
  }
}

// Captured at module load, before any test changes a store.
const RESETTERS = [
  resetterOf(useHistoryStore),
  resetterOf(useMcpStatusStore),
  resetterOf(usePluginStore),
  resetterOf(useProjectStore),
  resetterOf(useSettingsStore),
  resetterOf(useTemplateStore),
  resetterOf(useToastStore),
  resetterOf(useUIStore)
]

export function resetStores(): void {
  // A toast's countdown outlives setState; left running, it re-renders a later test's toasts.
  useToastStore.getState().dismissAll()
  for (const reset of RESETTERS) reset()
  // A change still waiting to be written would land in the next test's storage
  flushPersistedState()
  localStorage.clear()
}
