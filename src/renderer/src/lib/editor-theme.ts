// The code editor's colours for each app theme. The dark one is the editor's built-in dark theme
// with three colours lighter, each under the 4.5:1 that normal text needs on its background: the
// comment green and the regex pink read at 4.2:1, the red of a bracket without a partner at 3.1:1.
// That bracket gets the theme's own red for invalid code.
import type { editor } from 'monaco-editor'

export const DARK_EDITOR_THEME = 'studio-dark'

export const darkEditorTheme: editor.IStandaloneThemeData = {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '649151' },
    { token: 'regexp', foreground: 'ba719c' }
  ],
  colors: { 'editorBracketHighlight.unexpectedBracket.foreground': '#f44747' }
}

/**
The editor theme the hosts pass to the editor for the app's theme
*/
export function editorTheme(theme: 'dark' | 'light'): string {
  return theme === 'dark' ? DARK_EDITOR_THEME : 'vs'
}
