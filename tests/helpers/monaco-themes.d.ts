// The editor's built-in themes ship without type declarations
declare module 'monaco-editor/editor/standalone/common/themes' {
  import type { editor } from 'monaco-editor'

  export const vs_dark: editor.IStandaloneThemeData
}
