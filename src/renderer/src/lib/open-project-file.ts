import { usePluginStore } from '../stores/plugin-store'
import { tabOfFile } from './raw-mode'

type OpenedFile = Readonly<{ tabId: string; alreadyOpen: boolean }>

/**
Reads `js/plugins/<filename>` of a project into a tab of its own and shows it, unless `activate` is
false. Rejects when main cannot read the file.
*/
export async function openProjectFile(
  projectPath: string,
  filename: string,
  { activate = true }: { readonly activate?: boolean } = {}
): Promise<OpenedFile> {
  const { plugin, path, sha256 } = await globalThis.api.plugin.load(projectPath, filename)
  const { openPlugin, setActivePlugin } = usePluginStore.getState()
  // Opened by someone else while the file was read: two tabs of one file would save over each other
  const open = tabOfFile(path)
  if (open === null) {
    openPlugin(plugin, { base: { path, sha256 }, activate })
    return { tabId: plugin.id, alreadyOpen: false }
  }
  if (activate) setActivePlugin(open)
  return { tabId: open, alreadyOpen: true }
}
