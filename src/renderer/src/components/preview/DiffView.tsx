// The editor setup runs before the wrapper below can mount an editor
import '../../lib/monaco-setup'
import { useMemo } from 'react'
import { DiffEditor } from '@monaco-editor/react'
import { useSettingsStore } from '../../stores'
import { editorTheme } from '../../lib/editor-theme'
import { PREVIEW_LANGUAGE_ID } from '../../lib/preview-language'

interface DiffViewProps {
  original: string
  modified: string
}

export function DiffView({ original, modified }: Readonly<DiffViewProps>) {
  const theme = useSettingsStore((s) => s.theme)
  const editorFontSize = useSettingsStore((s) => s.editorFontSize)

  const diffOptions = useMemo(
    () => ({
      readOnly: true,
      fontSize: editorFontSize,
      minimap: { enabled: false },
      renderSideBySide: true,
      scrollBeyondLastLine: false,
      automaticLayout: true
    }),
    [editorFontSize]
  )

  return (
    <DiffEditor
      height="100%"
      original={original}
      modified={modified}
      language={PREVIEW_LANGUAGE_ID}
      theme={editorTheme(theme)}
      options={diffOptions}
    />
  )
}
