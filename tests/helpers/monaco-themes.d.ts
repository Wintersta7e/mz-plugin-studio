// The editor's built-in themes and its list of default colours ship without type declarations
declare module 'monaco-editor/editor/standalone/common/themes' {
  import type { editor } from 'monaco-editor'

  export const vs: editor.IStandaloneThemeData
  export const vs_dark: editor.IStandaloneThemeData
}

declare module 'monaco-editor/editor/common/core/editorColorRegistry'

declare module 'monaco-editor/platform/theme/common/colorUtils' {
  export const Extensions: { readonly ColorContribution: string }
}

declare module 'monaco-editor/platform/registry/common/platform' {
  interface ColorRegistry {
    getColors: () => { readonly id: string }[]
    resolveDefaultColor: (
      id: string,
      theme: { readonly type: 'dark' | 'light' }
    ) =>
      | {
          readonly rgba: {
            readonly r: number
            readonly g: number
            readonly b: number
            readonly a: number
          }
        }
      | undefined
  }

  export const Registry: { as: (id: string) => ColorRegistry }
}
