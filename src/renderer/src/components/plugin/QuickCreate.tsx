import { lazy, Suspense, useState, type ReactElement } from 'react'
import { HostSkeleton } from '../layout/HostSkeleton'
import { loadTemplateRegistry } from '../../lib/generator/template-registry-loader'
import type { CodeTemplate } from '../../lib/generator/templates'
import { usePluginStore, useSettingsStore, useToastStore, useUIStore } from '../../stores'
import { createEmptyPlugin, type PluginDefinition } from '../../types/plugin'

// The dialog brings every template with it, so it loads when it is first asked for
const TemplateInserter = lazy(async () => {
  const inserterModule = await import('./TemplateInserter')
  return { default: inserterModule.TemplateInserter }
})

// Opens the plugin as an unsaved tab, on its metadata with the name ready to type
function openCreated(plugin: PluginDefinition): void {
  const { openPlugin, setDirty } = usePluginStore.getState()
  openPlugin(plugin)
  setDirty(true)
  const { setMainView, setActiveTab, requestNameFocus } = useUIStore.getState()
  setMainView('editor')
  setActiveTab('meta')
  requestNameFocus(plugin.id)
}

async function announceCreated(templateId: string): Promise<void> {
  const { getTemplate } = await loadTemplateRegistry()
  useToastStore.getState().addToast({
    type: 'success',
    message: `Created a plugin from ${getTemplate(templateId)?.name ?? templateId}`
  })
}

// Mounted while the dialog is open, so each time it makes a plugin of its own
function QuickCreateDialog({ onClose }: Readonly<{ onClose: () => void }>): ReactElement {
  const [plugin] = useState(() => createEmptyPlugin(useSettingsStore.getState().defaultAuthor))

  const create = (code: string, template: CodeTemplate, values: Record<string, unknown>): void => {
    const command = template.declaredCommand?.(values)
    openCreated({
      ...plugin,
      customCode: code,
      commands: command === undefined ? [] : [command]
    })
    void announceCreated(template.id)
  }

  return (
    <div className="fixed inset-0 z-50">
      <Suspense fallback={<HostSkeleton />}>
        <TemplateInserter open onClose={onClose} onInsert={create} pluginName={plugin.meta.name} />
      </Suspense>
    </div>
  )
}

/**
The template dialog without a plugin to insert into: Insert opens a new plugin that holds the code,
and leaving the dialog makes nothing
*/
export function QuickCreate({
  open,
  onOpenChange
}: Readonly<{ open: boolean; onOpenChange: (isOpen: boolean) => void }>): ReactElement | undefined {
  if (!open) return undefined
  return (
    <QuickCreateDialog
      onClose={() => {
        onOpenChange(false)
      }}
    />
  )
}
