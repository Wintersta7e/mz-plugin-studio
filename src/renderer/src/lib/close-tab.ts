import { usePluginStore } from '../stores'

// Moves the focus of the tab just closed, which was at `index`: to the tab of the plugin shown now
// when the closed one was shown, else to the tab that took its place or the last one. With no tab
// left it goes to the main view.
function focusNeighbour(index: number, wasShown: boolean): void {
  const { openPlugins, activePluginId } = usePluginStore.getState()
  const shown = openPlugins.find((plugin) => plugin.id === activePluginId)
  const neighbour = wasShown ? shown : (openPlugins[index] ?? openPlugins.at(-1))
  const target =
    neighbour === undefined
      ? document.querySelector('main')
      : [...document.querySelectorAll<HTMLElement>('[data-plugin-id]')].find(
          (tab) => tab.dataset['pluginId'] === neighbour.id
        )
  // With its ring: the app moved the focus, so it shows where to
  target?.focus({ focusVisible: true })
}

/**
Closes an open plugin, asking first when it has unsaved changes. Closed from the keyboard, it hands
the focus to a neighbouring tab, or with no plugin left to the main view, so the next key press
starts from there and not from the top of the page.
*/
export async function closeTabAsking(
  id: string,
  { isByKeyboard }: { readonly isByKeyboard: boolean }
): Promise<void> {
  const asked = usePluginStore.getState()
  const closing = asked.openPlugins.find((plugin) => plugin.id === id)
  if (closing === undefined) return
  if (asked.dirtyByPluginId[id] === true) {
    const answer = await globalThis.api.dialog.message({
      type: 'question',
      title: 'Unsaved Changes',
      message: `"${closing.meta.name || 'Untitled'}" has unsaved changes. Close anyway?`,
      buttons: ['Cancel', 'Close Without Saving']
    })
    if (answer === 0) return
  }

  const { openPlugins, activePluginId, closePlugin } = usePluginStore.getState()
  const index = openPlugins.findIndex((plugin) => plugin.id === id)
  closePlugin(id)
  if (isByKeyboard) focusNeighbour(index, id === activePluginId)
}
