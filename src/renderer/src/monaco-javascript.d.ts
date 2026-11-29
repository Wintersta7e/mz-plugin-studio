// The editor's JavaScript highlighting definition ships without type declarations
declare module 'monaco-editor/languages/definitions/javascript/javascript' {
  import type { languages } from 'monaco-editor'

  const config: languages.LanguageConfiguration
  export const language: languages.IMonarchLanguage
  // The module's own export name
  export { config as conf }
}
